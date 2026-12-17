# 智能体预设（dsh-agent-preset）

DSH 的按模型行为优化提示词插件。它不再提供提示词汉化，也不新增或覆盖任何 Agent 预设；按模型向系统提示词和工具描述注入少量行为引导，并按模型自动选择会话预设。

## 做什么

- **GPT 画像**：在系统提示词末尾追加一句 `When possible, batch independent tool calls to improve efficiency and reduce the number of turns.` 的批量调用引导；当最终工具列表里有 `cua_run_code` 时，只在它的 description 末尾追加 `Prefer cua_run_code when you need to inspect or interact with a desktop application's user interface.`
- **通用基线**：所有模型都得到一段安全边界；`apply_patch` 优先、文件写入限制和子代理启动后停等这些通用约定保留。
- **按模型自动选择预设**：新会话发送首条消息时，主代理模型 ID 以 `gpt` 开头（忽略大小写）会切到标准模式（standard），其他模型保留手动选择的模式或默认模式；首轮开始后再换模型不会自动切换。真实子代理的模型 ID 任意位置包含 `deepseek`（不区分大小写，优先级最高）时切到 PTC 模式（ptc）；模型 ID 以 `gpt` 开头或最后一段以 `gpt` 开头时切 standard；其他模型继承父代理。`subagent_fork` 始终继承父代理；`dsh-tools-advisor` 精确豁免。
- **保留运行时上下文屏蔽**：bundle 层继续禁用 `dsh-harness-dev-context`（不注入检出目录和 Web GUI 的 section 与两条运行时上下文）；宿主 `agent/pre-step` 过滤 PTC 环境重置提醒和 `time-context` 时间快照，其他 `ptc-mode` 上下文（spill、图片等）保留，同一过滤也覆盖 `dsh-tools-advisor`，不影响其自动预设选择、模型画像与 Timeline 进度提醒的豁免。
- **Timeline 独立进度提醒**：`timeline:maintenance` 的上下文预投影清空正文，等 `refreshContext` 时再作为一条独立的 `timeline-maintenance` user notice 放进本步消息；已提交且未被替换的提醒不重复发送，`timeline_tasks` 成功后重新计。

原本三套汉化层、三套汉化开关、汉化词条和覆盖率审计已删除。迁移后不再有「开关关闭也注入英文行为提示词」的分支：插件启用即按模型画像注入。

## 提示词

所有注入文本都是英文，内容和顺序保持常量，不写工作目录、时间、时区或提示词变量，避免破坏系统提示词前缀缓存。

### 通用基线

- 在第一段 `model-behavior:common` section 写入安全边界：可逆且属于当前请求的工作直接做；不可逆或超出请求范围的操作先问用户。
- 在 `apply_patch`、`edit`、`write`、`read` 的原生 guidance 与工具描述中，补上优先使用 `apply_patch` 的提示与禁止用 Python / shell 写文件的限制。
- 将原生子代理委派句里的「and continue useful work while they run.」替换为「Once a subagent starts working, stop other work and wait for its result before continuing.」。

### GPT 画像

只在模型 ID 最后一段以 `gpt` 开头（忽略大小写，例如 `gpt-6.3-astra`、`openai/gpt-5`）时生效：

- `model-behavior:gpt` section：`When possible, batch independent tool calls to improve efficiency and reduce the number of turns.`
- 若最终工具列表中存在 `cua_run_code`，在它原 description 后追加：`Prefer cua_run_code when you need to inspect or interact with a desktop application's user interface.` 不按预设名推断工具是否存在，也不改 `run_code` 或原生 `cua`。

实现在 [plugins/model-behavior.mjs](plugins/model-behavior.mjs)。DSH 的 system-prompt 瀑布不携带最终 tools，所以除了监听 `system-prompt/assemble` 给 sections 补文本，还包装了 `ctx.systemPrompt.assemble` 对最终 tools 再做一次（幂等）。模型取本次组装的 `context.modelSelection.model`，没有才回退 `context.agent.model.current()`。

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

## 兼容性

当前基准是 DSH **0.3.0-rc.3**。本包只通过 bundle patch 插入自己的宿主插件，不复制、不替换 shipped 的 standard / ptc / cordis / minimal 预设；只在 bundle 顶层禁用 `dsh-harness-dev-context`。DSH 升级时需复核 system-prompt 的 `assemble` 覆盖顺序、`AssembleContext.modelSelection`、`refreshContext` 的 `timeline:maintenance` 上下文以及 `agent/pre-step` 的两条提醒前缀。0.3.0-rc.3 的原文匹配锚点已逐条确认仍能命中。

## 开发

要求 Node.js `^22.19.0 || >=24.0.0`。

```sh
npm test                 # node plugins/self-test.mjs
node --check plugins/agent-preset.mjs
node --check plugins/model-behavior.mjs
node --check plugins/context-hygiene.mjs
```

包结构：

```text
dsh-agent-preset/
├── package.json              插件清单、bundle patch
├── cordis.patch.yml          只插入 agent-preset 宿主插件
├── plugins/
│   ├── agent-preset.mjs      主入口：按模型自动选择预设 + 安装模型画像
│   ├── model-behavior.mjs    模型画像、文本注入与 systemPrompt.assemble 包装
│   ├── context-hygiene.mjs   上下文过滤与 Timeline 独立进度提醒
│   └── self-test.mjs         离线自测
├── locale/{zh,en}.json       插件管理页显示名与描述
├── README.md
└── CHANGELOG.md
```
