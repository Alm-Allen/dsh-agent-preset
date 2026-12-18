# 智能体预设（dsh-agent-preset）

这个 DSH 插件按模型调整行为提示词和会话预设，并为所有代理禁用 `edit` 和 `write`，原生文件写入只保留 `apply_patch`。它不翻译提示词，也不新增或覆盖 Agent 预设。

## 做什么

- **GPT 画像**：在系统提示词末尾追加一句 `When possible, batch independent tool calls to improve efficiency and reduce the number of turns.` 的批量调用引导；当最终工具列表里有 `cua_run_code` 时，只在它的 description 末尾追加 `Prefer cua_run_code when you need to inspect or interact with a desktop application's user interface.`
- **非 GPT 画像**：普通工具上下文在 `model-behavior:non-gpt` section 写与 GPT 画像相同的批量调用引导；最终工具 description 含 `Execute a TypeScript program against the available tools.` 时，在 description 末尾追加一句精简的 `run_code` 工作流引导（`run_code is not just for batching calls — it can be a micro-workflow; do as much as possible in one round to reduce agent steps.`），并清空该 section 避免和普通批量引导重复。
- **全局文件工具限制**：所有模型、预设和代理（含 PTC、子代理及顾问）都禁用 `edit`、`write`。原生文件写入只保留 `apply_patch`，不改变 `read`、`read_image` 等其他工具的可用性，也不给只读预设新增工具。
- **通用基线**：保留安全边界、禁止用 Python / shell 写文件和子代理启动后停等约定。
- **按模型自动选择预设**：新会话发送首条消息时，主代理模型 ID 以 `gpt` 开头（忽略大小写）会切到标准模式（standard），其他模型保留手动选择的模式或默认模式；首轮开始后再换模型不会自动切换。真实子代理的模型 ID 任意位置包含 `deepseek`（不区分大小写，优先级最高）时切到 PTC 模式（ptc）；模型 ID 以 `gpt` 开头或最后一段以 `gpt` 开头时切 standard；其他模型继承父代理。`subagent_fork` 始终继承父代理；`dsh-tools-advisor` 精确豁免。
- **保留运行时上下文屏蔽**：bundle 层继续禁用 `dsh-harness-dev-context`（不注入检出目录和 Web GUI 的 section 与两条运行时上下文）；宿主 `agent/pre-step` 过滤 PTC 环境重置提醒和 `time-context` 时间快照，其他 `ptc-mode` 上下文（spill、图片等）保留，同一过滤也覆盖 `dsh-tools-advisor`，不影响其自动预设选择、模型画像与 Timeline 进度提醒的豁免。
- **Timeline 独立进度提醒**：`timeline:maintenance` 的上下文预投影清空正文，等 `refreshContext` 时再作为一条独立的 `timeline-maintenance` user notice 放进本步消息；已提交且未被替换的提醒不重复发送，`timeline_tasks` 成功后重新计。

原本三套汉化层、三套汉化开关、汉化词条和覆盖率审计已删除。迁移后不再有「开关关闭也注入英文行为提示词」的分支：插件启用即按模型画像注入。

## 提示词

所有注入文本都是英文，内容和顺序保持常量，不写工作目录、时间、时区或提示词变量，避免破坏系统提示词前缀缓存。

### 通用基线

- 在第一段 `model-behavior:common` section 写入安全边界：可逆且属于当前请求的工作直接做；不可逆或超出请求范围的操作先问用户。
- 在代理创建和插件加载时通过 `agent.ctx.tools.restrict` 移除继承的 `edit`、`write`，原生列表和 PTC 程序绑定同步生效。代理本地重新注册的同名工具由 `tools.guard` 拒绝执行，并在最终声明和 PTC SDK 提示中隐藏。卸载插件时释放限制。
- 清空两项工具的指导，清理补丁和终端说明中的旧引用。文件创建、修改、删除、移动统一使用 `apply_patch`，包括整体替换和单处修改。限制针对工具名称，不是对脚本和终端的文件系统沙箱。
- 将原生子代理委派句里的「and continue useful work while they run.」替换为「Once a subagent starts working, stop other work and wait for its result before continuing.」。

### GPT 画像

只在模型 ID 最后一段以 `gpt` 开头（忽略大小写，例如 `gpt-6.3-astra`、`openai/gpt-5`）时生效：

- `model-behavior:gpt` section：`When possible, batch independent tool calls to improve efficiency and reduce the number of turns.`
- 若最终工具列表中存在 `cua_run_code`，在它原 description 后追加：`Prefer cua_run_code when you need to inspect or interact with a desktop application's user interface.` 不按预设名推断工具是否存在，也不改 `run_code` 或原生 `cua`。

### 非 GPT 画像

只在不是 GPT 画像时生效：

- 没有 `run_code` 锚点的普通工具上下文：`model-behavior:non-gpt` section 写入与 GPT 画像相同的 `When possible, batch independent tool calls to improve efficiency and reduce the number of turns.`。
- 最终工具 description 含 `Execute a TypeScript program against the available tools.` 时：末尾追加一句 `run_code is not just for batching calls — it can be a micro-workflow; do as much as possible in one round to reduce agent steps.`，并把 `model-behavior:non-gpt` section 置空，普通模式专属的末尾提示不混入。

实现在 [plugins/model-behavior.mjs](plugins/model-behavior.mjs)。DSH 的 `system-prompt/assemble` 瀑布的 `PromptPresentation` 不携带最终 tools，但 `context.toolStep.declarations` 是本步最终工具声明，用来在渲染前判断非 GPT 的 `run_code` 锚点并清空 `model-behavior:non-gpt`；另包装 `ctx.systemPrompt.assemble` 对最终 tools 做描述改写（幂等）。模型取本次组装的 `context.modelSelection.model`，没有才回退 `context.agent.model.current()`。

运行时上下文卫生和 Timeline 进度提醒在 [plugins/context-hygiene.mjs](plugins/context-hygiene.mjs)：前者只按 `source.kind` 和固定前缀滤掉 PTC 环境重置提醒与 `time-context` 快照；后者包装 `ctx.systemPrompt.refreshContext`，把 `timeline:maintenance` 上下文改成本步的独立通知。

## 安装

### 插件管理页

打开 **插件 → 添加插件**，输入包名：

```text
@alm-allen/dsh-agent-preset
```

### 命令行

把 `web` 换成实际使用的 profile 名：

```sh
dsh plugin --profile web add @alm-allen/dsh-agent-preset
```

安装后重启 DSH。没有配置卡：插件启用即生效。

本地测试可直接 Link 仓库根目录，无需编译。分别新建以下会话并发送一条消息，检查本次请求，不要用旧会话历史判断是否生效：

| 模式 | 在会话日志中检查 | 预期结果 |
| --- | --- | --- |
| 标准 | `request/header` 的 `header.tools` | 有 `apply_patch`，无 `edit`、`write` |
| PTC（用非 GPT 模型，避免自动切到标准模式） | 请求头只列出 `run_code`；查看 `system/message` 中 `tools:sdk` 的 `ToolArgsMap` 和 `ToolOutputMap` | 两张表均有 `apply_patch`，无 `edit`、`write` |

检查的是完整工具名。`schedule_edit`、`workspace-write` 或其他工具的 `action: "edit"` 参数不代表文件工具仍然存在。插件不改写已提交的会话历史。

## 兼容性

文件工具限制已在 DSH Desktop **0.3.0-rc.4** 的标准和 PTC 会话中验证。本包通过 bundle patch 插入宿主插件，并在 bundle 顶层禁用 `dsh-harness-dev-context`，不复制或替换原生预设。

DSH 升级时，复核代理工具的继承限制、调用守卫、PTC SDK 类型表格式和工具说明原文。另需检查 `systemPrompt.assemble` 的覆盖顺序、`AssembleContext.modelSelection`、`refreshContext` 的 `timeline:maintenance` 上下文以及 `agent/pre-step` 的两条提醒前缀。

## 开发

要求 Node.js `^22.19.0 || >=24.0.0`。

```sh
npm test                 # node plugins/self-test.mjs
node --check plugins/agent-preset.mjs
node --check plugins/model-behavior.mjs
node --check plugins/context-hygiene.mjs
```

仓库内的 `tests/file-tools.cjs` 使用 `DSH_INSTALL_DIR` 指向的安装包，在独立 Cordis 实例中验证原生声明、PTC 绑定、同名工具拦截和卸载恢复，不加载用户 profile。Desktop 需用 `DSH_NODE_EXECUTABLE` 并设置 `ELECTRON_RUN_AS_NODE=1` 才能读取安装包内的模块。

包结构：

```text
dsh-agent-preset/
├── package.json              插件清单、bundle patch
├── cordis.patch.yml          只插入 agent-preset 宿主插件
├── plugins/
│   ├── agent-preset.mjs      主入口：限制文件工具、自动选择预设、安装模型画像
│   ├── model-behavior.mjs    模型画像、文本注入与 systemPrompt.assemble 包装
│   ├── context-hygiene.mjs   上下文过滤与 Timeline 独立进度提醒
│   └── self-test.mjs         离线自测
├── locale/{zh,en}.json       插件管理页显示名与描述
├── README.md
└── CHANGELOG.md
```
