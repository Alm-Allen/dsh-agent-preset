# 智能体预设（dsh-agent-preset）

这个 DSH 插件按模型画像调整行为提示词，不自动选择或切换 Agent 预设，并为所有代理禁用 `subagent_fork`。原生的 `edit`、`write` 和 `apply_patch` 文件工具可用。它不翻译提示词，也不新增或覆盖 Agent 预设。

## 做什么

- **全局协作要求**适用于除聊天外的所有模型和预设，包括子代理及顾问；聊天模式保持原始完整系统提示，不追加协作要求。仅在用户明确要求时使用子代理；`consult_advisor` 是例外，工具可用时按工具说明用它征求第二意见，无需用户明确要求，规则仍适用于其他所有子代理委派。同时主动邀请用户共同确定方向、作出关键决策、分担实质工作、评审成果和迭代。
- **GPT 画像**在 PTC 模式下提供批量调用和 `run_code` 工作流引导，普通模式保留通用批量调用引导。`cua_run_code` 的描述单独追加界面操作引导。
- **非 GPT 画像**：普通工具上下文在 `model-behavior:non-gpt` section 写与 GPT 画像相同的批量调用引导；最终工具 description 含 `Execute a TypeScript program against the available tools.` 时，在 description 末尾追加基于 GPT 画像的 `GPT_RUN_CODE_GUIDANCE` 与 `GPT_PTC_BATCH_GUIDANCE` 扩写的 `run_code` 工作流引导，并清空该 section 避免和普通批量引导重复。
- **全局工具限制**覆盖所有模型、预设和代理（含 PTC、子代理及顾问）。只禁用 `subagent_fork`，保留原预设提供的 `edit`、`write`、`apply_patch`、`read`、`read_image` 和普通 `subagent`，不给只读预设新增工具。
- **通用基线**：保留安全边界、禁止用 Python / shell 写文件和子代理启动后停等约定。
- **预设由宿主管理**：DSH 默认使用智能体模式（`ptc`），开启高级选项后也可手选传统模式（`standard`）。普通子代理默认继承父代理预设，也可以显式指定。插件不会因首条消息、切换模型或收件改选预设，也不覆盖 `dsh-tools-advisor` 等专用预设。
- **保留运行时上下文屏蔽**：bundle 层继续禁用 `dsh-harness-dev-context`（不注入检出目录和 Web GUI 的 section 与两条运行时上下文）；宿主 `agent/pre-step` 过滤 PTC 环境重置提醒和 `time-context` 时间快照，其他 `ptc-mode` 上下文（spill、图片等）保留，同一过滤也覆盖 `dsh-tools-advisor`，不影响其模型画像与 Timeline 进度提醒的豁免。
- **收件只刷新上下文过滤**：`agent/inbox/inserted` 仍调用 `refreshContextHygiene()` 重新以 prepend 注册 `agent/pre-step`，保证过滤器始终排在 `time-context` 前面；它不改选预设。
- **Timeline 独立进度提醒**：`timeline:maintenance` 的上下文预投影清空正文，等 `refreshContext` 时再作为一条独立的 `timeline-maintenance` user notice 放进本步消息；已提交且未被替换的提醒不重复发送，`timeline_tasks` 成功后重新计。

原本三套汉化层、三套汉化开关、汉化词条和覆盖率审计已删除。迁移后不再有「开关关闭也注入英文行为提示词」的分支：插件启用即按模型画像注入。

## 提示词

所有注入文本都是英文，内容和顺序保持常量，不写工作目录、时间、时区或提示词变量，避免破坏系统提示词前缀缓存。

### 全局协作要求

> Only use subagents when explicitly requested by the user. `consult_advisor` is an exception to this rule: when the tool is available, use it to obtain a second opinion from the configured advisor as its tool guidance recommends, without requiring the user to explicitly request the consultation; the rule still applies to all other subagent delegation. Treat the user as a colleague and actively involve them throughout the work, from shaping the direction and making key decisions to sharing meaningful tasks, reviewing results, and iterating together. Users want to be genuine collaborators, not just observers.

常规预设使用独立的 `model-behavior:collaboration` 段。极简和顾问等使用完整系统提示的预设在原文末尾追加同一段英文；聊天模式保持原始完整系统提示，不追加。此要求不改变工具权限。

### 通用基线

- 在第一段 `model-behavior:common` section 写入安全边界：可逆且属于当前请求的工作直接做；不可逆或超出请求范围的操作先问用户。
- 在代理创建和插件加载时通过 `agent.ctx.tools.restrict` 移除继承的 `subagent_fork`，原生列表和 PTC 程序绑定同步生效。代理本地重新注册的同名工具由 `tools.guard` 拒绝执行，并在最终声明和 PTC SDK 提示中隐藏。卸载插件时释放限制。
- 清空 `subagent_fork` 的指导，清理共享委派说明中的旧引用。`edit`、`write` 和 `apply_patch` 没有优先级，由模型按情况自行选择；DSH 原文里三者的相对偏好措辞会被去掉，其余工具指导保持原文。限制只针对工具名称，不改变脚本和终端的文件系统权限。
- 将原生子代理委派句里的「and continue useful work while they run.」替换为「Once a subagent starts working, stop other work and wait for its result before continuing.」。

### GPT 画像

只在模型 ID 最后一段以 `gpt` 开头（忽略大小写，例如 `gpt-6.3-astra`、`openai/gpt-5`）时生效：

- 普通模式的 `model-behavior:gpt` 保留 `When possible, batch independent tool calls to improve efficiency and reduce the number of turns.`
- 本步声明了 `run_code` 时，`model-behavior:gpt` 改用以下 PTC 批量引导。

> Within one `run_code` call, batch independent read-only tool calls with `Promise.all` and use `await` to sequence dependent steps.

`run_code` 的工具描述同时追加以下工作流引导。

> Use `run_code` to complete a workflow in one call when the next steps can be determined in code. Pass intermediate results directly between tools. For example, search for matches, read the surrounding lines, and `inspect` only the excerpts needed for the next decision.

`cua_run_code` 单独追加 `Prefer cua_run_code when you need to inspect or interact with a desktop application's user interface.` 仅提供该工具时不会触发 PTC 引导。

### 非 GPT 画像

只在不是 GPT 画像时生效：

- 没有 `run_code` 锚点的普通工具上下文：`model-behavior:non-gpt` section 写入与 GPT 画像相同的 `When possible, batch independent tool calls to improve efficiency and reduce the number of turns.`。
- 最终工具 description 含 `Execute a TypeScript program against the available tools.` 时：末尾追加基于 GPT 画像详细版扩写的 `run_code` 工作流引导（`GPT_RUN_CODE_GUIDANCE` + `GPT_PTC_BATCH_GUIDANCE` 的完整内容），并把 `model-behavior:non-gpt` section 置空，普通模式专属的末尾提示不混入。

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

安装后重启 DSH，插件启用即生效。已有会话保留原预设，无需为了更换模型重建会话。

本地测试可直接 Link 仓库根目录，无需编译。分别新建以下会话并发送一条消息，检查本次请求，不要用旧会话历史判断是否生效：

| 模式 | 在会话日志中检查 | 预期结果 |
| --- | --- | --- |
| 传统 | `request/header` 的 `header.tools` | 有 `apply_patch`、`edit`、`read`、`subagent`、`write`，无 `subagent_fork` |
| PTC（GPT 和非 GPT） | 请求头只列出 `run_code`，查看 `system/message` 中 `tools:sdk` 的逐工具声明段 | 逐工具段含 `apply_patch`、`edit`、`read`、`subagent`、`write`，无 `subagent_fork` |
| PTC（GPT） | 首条消息后的预设、`model-behavior:gpt` 和 `request/header` 的 `run_code` 描述 | 保持原预设 PTC，不因 GPT 模型改选为传统；系统段包含一次 PTC 批量引导，工具描述包含一次 GPT 工作流引导 |
| GPT、DeepSeek、普通子代理、继承型子代理、专用预设与主会话 | 首条消息后的预设和 `agent-preset/selected` 事件 | 保持原预设或原生继承结果，插件不写入预设选择事件 |
| 传统、PTC、极简 | `system/message` 中的协作要求 | 传统和 PTC 有独立的 `model-behavior:collaboration` 段，极简在完整系统提示末尾追加同一段文字，均只出现一次 |
| 聊天 | `system/message` 中的协作要求 | 保持原始完整系统提示，不追加协作要求 |

检查的是完整工具名。`schedule_edit` 是日程工具，`workspace-write` 是权限模式名，其他工具的 `action: "edit"` 参数也不是 `edit` 文件工具。插件不改写已提交的会话历史。

## 兼容性

当前适配官方 DSH **0.4.1-alpha.1**（标签 `dsh-v0.4.1-alpha.1`）。本包通过 bundle patch 插入宿主插件，并在 bundle 顶层禁用 `dsh-harness-dev-context`，不复制或替换原生预设。

DSH 升级时，复核代理工具的继承限制、调用守卫、PTC 的逐工具 `tools:sdk` 声明块（标题、可选描述行与 `tools.<name>` 签名）和工具说明原文。另需检查 `systemPrompt.assemble` 的覆盖顺序、`AssembleContext.modelSelection` 和 `context.toolStep.declarations`、`refreshContext` 的 `timeline:maintenance` 上下文以及 `agent/pre-step` 的提醒前缀。缺少目标 α 安装时不能用桌面旧 RC 的结果代替集成验证。

## 开发

要求 Node.js `^22.19.0 || >=24.0.0`。

```sh
npm test                 # node plugins/self-test.mjs
node --check plugins/agent-preset.mjs
node --check plugins/model-behavior.mjs
node --check plugins/context-hygiene.mjs
```

仓库内的 `tests/file-tools.cjs` 使用 `DSH_INSTALL_DIR` 指向的安装包，在独立 Cordis 实例中验证原生声明、PTC 绑定、同名工具拦截和卸载恢复。测试把组装结果写入内存会话，检查请求头、SDK 逐工具声明、全局协作提示和 GPT 的 PTC 引导。测试不加载用户 profile，不请求模型，也不启动子代理。Desktop 需用 `DSH_NODE_EXECUTABLE` 并设置 `ELECTRON_RUN_AS_NODE=1` 才能读取安装包内的模块。

包结构：

```text
dsh-agent-preset/
├── package.json              插件清单、bundle patch
├── cordis.patch.yml          只插入 agent-preset 宿主插件
├── plugins/
│   ├── agent-preset.mjs      主入口：全局工具限制、收件刷新、安装模型画像
│   ├── model-behavior.mjs    模型画像、文本注入与 systemPrompt.assemble 包装
│   ├── context-hygiene.mjs   上下文过滤与 Timeline 独立进度提醒
│   └── self-test.mjs         离线自测
├── locale/{zh,en}.json       插件管理页显示名与描述
├── README.md
└── CHANGELOG.md
```
