# Changelog

## [Unreleased]

## [2026.1230.0] - 2026-12-30

### 取消自动改选预设

- **不再按模型或子代理身份自动选择、切换 Agent 预设。** 删除 `getAutoPreset`、`isGptAutoStandard`、`agentPresets` / `subagents` 依赖、首轮维护切换和 `agent/inbox/inserted` 中的模型判定。主会话、GPT、DeepSeek、普通子代理、继承型子代理和专用预设都保留原生继承或显式配置的预设；PTC 为主，传统模式仍可手动选择。
- `agent/inbox/inserted` 只保留上下文卫生的 prepend 刷新职责，仍保证 `time-context` 重载后过滤器位于最外层。
- 兼容基准改为官方 DSH `0.4.1-alpha.1`：`tools:sdk` 仅按逐工具 `Available ...` 声明块过滤 `subagent_fork`，删除旧版内联类型表分支；离线自测补充 GPT、DeepSeek、普通子代理、继承型子代理、专用预设与主会话均不改选的覆盖，并移除测试夹具中的预设服务依赖。
- 同步更新 README、AGENTS、模型画像与运行时上下文说明。

## [2026.1228.2] - 2026-12-28

### 版本递增

- 将包版本递增到 `2026.1228.2`，不包含功能或行为变更。

## [2026.1228.1] - 2026-12-28

### 修复聊天模式识别

- **按会话最新的 `agent-preset/selected` 判断当前预设。** 会话创建时的 `header.agentPreset` 只表示起始预设；从默认 `ptc` 切到聊天模式后 header 仍为 `ptc`，导致 `2026.1228.0` 仍向聊天模式追加协作要求。现在优先读取最新的预设选择事件，没有选择事件时才回退 header；会话切离聊天模式后恢复原规则。
- 补充创建时为 `ptc`、随后切到 `chat` 的离线自测与宿主集成测试。

## [2026.1228.0] - 2026-12-28

### 聊天模式不再追加协作要求

- **聊天模式保持宿主原始完整系统提示。** 插件按会话 `header.agentPreset === 'chat'` 跳过全局协作要求，`assemble` 展示文本和 `systemUpdates` 持久化文本都不再向 `chat` 预设追加；极简和顾问等现有完整提示保持原规则。
- 离线自测与宿主完整提示集成测试补充聊天模式跳过、去重和卸载恢复场景。

## [2026.1227.1] - 2026-12-27

### 插件图标

- 插件管理器现在用紫色的灵感卡片图标标识智能体预设。

## [2026.1227.0] - 2026-12-27

### 适配 DSH 0.4.0-rc.1

- **兼容基准升到 DSH 0.4.0-rc.1。** 对照 `dsh-v0.3.0-rc.4` 到 `dsh-v0.4.0-rc.1` 的升级指南和源码复核：本插件使用的 `agent/created`、`agent/disposed`、`agent/inbox/inserted`、`agent/pre-step`、`system-prompt/assemble`、`tools/result` 与 `session/event` 契约未变；`subagent-fork-step` 的本地 fork 历史仍不满足 `capabilities.agentPreset && !inheritsParentContext`，不会进入自动选预设；`agent-carrier`、`ptc-remove-execution-mode`、`subagent-parent-options`、`cordis-event-options`、`cordis-std-timer` 和 `tool-registry-selector` 没有本插件的调用点。`tools:sdk` 的逐工具声明与 `timeline:maintenance` 上下文已按 RC.1 实际输出确认，无需修改运行时代码。
- **离线验证：** 使用本机 npm 全局 0.4.0-rc.1 包运行 `tests/file-tools.cjs`，标准、PTC 和完整系统提示场景通过；未启动真实 profile，也未做桌面实机会话验证。

## [2026.1224.0] - 2026-12-24

### 恢复 edit 和 write 工具

- **全局工具限制只保留 `subagent_fork`。** `edit` 和 `write` 从禁用名单移除，恢复原生声明、PTC 绑定、SDK 类型表、工具指导与调用能力。

### 细化非 GPT 的 run_code 引导

- **非 GPT 画像的 `run_code` 引导扩写为 GPT 画像的详细版。** 现在包含完整工作流用法与示例、`Promise.all` 并行和 `await` 顺序依赖的批量调用说明，并保留一轮内尽量多做的要求。

### 取消文件工具之间的提示词优先级

- **`edit`、`write`、`apply_patch` 不再有提示词优先级。** 移除 apply_patch 优先改写，并把 DSH 原文中三者的相对偏好措辞直接删除，由模型按情况自行选择。

## [2026.1220.0] - 2026-12-20

### 协作要求明确顾问工具例外

- **全局协作要求明确 `consult_advisor` 顾问工具不受子代理限制。** 工具可用时按工具说明用它征求第二意见，无需用户明确要求；规则仍适用于其他所有子代理委派。

## [2026.1219.0] - 2026-12-19

### GPT 主会话保留所选预设

- **取消 GPT 主会话首轮自动切换到标准模式。** 现在可以直接用 GPT 开启 PTC 会话。发送首条消息或更换模型时，插件都会保留主会话当前预设。此前已切到标准模式的会话需要手动切回。
- 可独立选择预设的子代理沿用原规则，DeepSeek 选 PTC，GPT 选标准模式，其他模型继承父代理。顾问仍使用自己的预设。

### GPT 的 PTC 批量调用与工作流引导

- 当本步提供 `run_code` 时，系统提示引导 GPT 用 `Promise.all` 并行执行独立的只读调用，用 `await` 顺序执行有依赖的步骤。
- `run_code` 的工具描述补充了工作流示例。GPT 可以在一次调用内搜索、读取命中附近的代码，只用 `inspect` 返回下一步判断所需的片段。仅提供 `cua_run_code` 时沿用普通批量提示。

### 全局协作要求与工具限制

- 所有模型和预设都收到协作提示，包括聊天、极简、子代理和顾问。提示要求仅在用户明确提出时使用子代理，并邀请用户参与定方向、做决策、分工和评审。
- **全局禁用 `subagent_fork`**，同时从原生工具声明、PTC 绑定、SDK 类型表和委派说明中移除它。原预设提供的 `subagent` 仍可用。`edit` 和 `write` 继续禁用。

## [2026.1218.1] - 2026-12-18

### 所有代理禁用 `edit` 和 `write`

- **从提示词引导改为工具限制。** 所有模型和预设（含 PTC）、子代理及顾问都不再提供 `edit`、`write`。原生文件写入只保留 `apply_patch`，不改变读取工具的可用性，也不给只读预设增加写入能力。
- 移除原生工具声明、PTC 程序绑定和 SDK 类型表中的这两个工具，清理补丁、终端和电脑操作说明中的旧引用。其他插件在代理本地重新注册同名工具时，调用也会被拒绝。
- 插件加载时覆盖已有代理，卸载后解除限制。不改写已提交的会话历史。

在 DSH Desktop `0.3.0-rc.4` 上核对了标准和 PTC 新会话的实际请求，并通过独立集成测试验证工具绑定、同名调用拦截和卸载恢复。

## [2026.1218.0] - 2026-12-18

### 文件操作统一使用 apply_patch

- **取消 `edit`、`write`、`read` 的提示词注入。** 不再向这些工具的 guidance 或工具描述追加 `apply_patch` 偏好和写入限制文本。
- **`apply_patch` 描述改为全局统一要求。** 文件创建、修改、删除、移动一律使用 `apply_patch`，包括新建、整体替换和单处修改；不要使用 `edit`、`write` 或 Python / shell 写文件，相关限制并入同一段提示。

### 非 GPT 画像的批量调用引导

- **非 GPT 画像使用 GPT 同款的一句话批量引导。** `model-behavior:non-gpt` section 写同一句 `When possible, batch independent tool calls to improve efficiency and reduce the number of turns.`；最终工具 description 含 `Execute a TypeScript program against the available tools.` 时末尾追加一句话 `run_code` 工作流引导，并清空该 section。GPT 画像原有引导与模型切换行为不变。
- **修复非 GPT 的 `run_code` 锚点未清空 `model-behavior:non-gpt` 的问题。** 瀑布的 `PromptPresentation` 不带 `tools`，改为读取 `context.toolStep.declarations` 判断本步最终声明，在 `systemUpdates` 捕获 `renderedSections` 之前清空普通批量 section；补充覆盖该真实组装路径的回归测试。

## [2026.1217.0] - 2026-12-17

### 顾问子代理的运行时上下文过滤

- **修复 `dsh-tools-advisor` 下 `ptc-mode` 环境重置提醒反复注入。** 顾问子代理也走 `agent/pre-step` 的固定前缀过滤，不再漏掉全局 `cua_run_code` PTC 注册表生成的环境重置提醒（`This session has a fresh persistent PTC environment for ...`）和 `time-context` 快照；其他 `ptc-mode` 上下文（spill、图片等）照常保留。顾问的模型画像与 Timeline 进度提醒豁免不变。

### DSH 0.3.0-rc.3 兼容性复核

- **基准升到 DSH 0.3.0-rc.3，无需运行时代码适配。** 对照官方 `dsh-v0.3.0-rc.2` 到 `dsh-v0.3.0-rc.3` 的源码并逐条核对 `v0.3.0-rc.2` 的四条升级指南：本插件使用的 systemPrompt 组装瀑布、`AssembleContext.modelSelection`、`refreshContext` 的 `timeline:maintenance` 上下文和 `agent/pre-step` 提醒前缀均未改变。`applyBaselineGuidance` 的 8 个原文匹配锚点在 rc3 源码中仍能命中，所在文件与 rc2 逐字相同。
- **rc.3 的四个变更不触及本插件。** Chat 工具限制与可选工作目录上下文属于 shipped 预设；cua 默认开启和 `computer-use` 技能默认注册只扩大 `cua_run_code` 的可用范围，插件仍按最终工具列表里的实际工具名追加引导；cua 的旧构建清理只涉及源码构建目录。

### 子代理按模型自动选择预设

- **恢复子代理按模型自动选择预设。** 真实子代理的模型 ID 任意位置包含 `deepseek`（不区分大小写，优先级最高）时切到 PTC 模式（ptc）；模型 ID 以 `gpt` 开头或最后一段以 `gpt` 开头时切 standard；其他模型继承父代理。只恢复 DeepSeek→PTC 与 GPT→standard，不恢复旧版其他模型→默认预设的回退。`subagent_fork` 与 `dsh-tools-advisor` 的既有豁免不变。

## [2026.1216.1] - 2026-12-16

### 破坏性重构：改为按模型画像注入行为优化提示词

- **删除全部提示词汉化**：三套汉化层（雅言、仓颉、马良）、三个汉化开关、汉化词条、覆盖率审计和配置卡客户端一并移除。项目只保留按模型画像注入行为优化提示词。
- **新增模型画像注入层**：所有模型得到通用安全边界、`apply_patch` 偏好、文件写入限制和子代理启动后等待。GPT 画像另加一句批量调用引导 `When possible, batch independent tool calls to improve efficiency and reduce the number of turns.`；当最终工具列表存在 `cua_run_code` 时，仅在它的 description 末尾追加 `Prefer cua_run_code when you need to inspect or interact with a desktop application's user interface.`
- **只保留 GPT 自动切标准模式**：主代理首条消息的模型 ID 以 `gpt` 开头时仍自动切 standard；删掉子代理的 DeepSeek→PTC 规则和子代理其他模型→默认预设的回退。GPT 子代理规则与 `dsh-tools-advisor` 豁免保留。
- **不再改写 shipped 预设**：`cordis.patch.yml` 只插入 `agent-preset` 宿主插件，不再覆盖 standard / ptc / cordis；旧汉化层的约三千行翻译表已删除。
- **恢复重构时漏掉的运行时上下文屏蔽**：重新保留 `harness-dev-context` 的 bundle 层禁用；`agent/pre-step` 恢复过滤 PTC 环境重置提醒，并过滤旧版通过 preset 禁用 `time-context` 后不再出现的时间快照。
- **恢复重构时漏掉的 Timeline 独立进度提醒**：`timeline:maintenance` 仍从上下文预投影移出，在 `refreshContext` 时作为独立 `timeline-maintenance` user notice 进入本步消息；已提交的去重、压缩替换后补发、`timeline_tasks` 成功后重置均保留。

## [2026.1216.0] - 2026-12-16

### 移除 PTC 环境重置提醒

- **不再注入 `ptc-mode` 的环境重置提醒。** `@deepseek-ai/dsh-tool-registry-ptc` 在 `agent/pre-step` 追加的 `This session has a fresh persistent PTC environment for ...` 提醒由三个汉化层共用的 pre-step 监听在准入前滤掉；它不再写入会话历史，也不再重复打断前缀缓存。过滤只认这条 `source.kind: ptc-mode` 的提醒，spill 结果、图片等其它 `ptc-mode` 上下文照常保留，且不受汉化开关影响。

## [2026.1215.3] - 2026-12-15

### dsh-tools 顾问专用预设豁免

- **`dsh-tools-advisor` 顾问专用预设精确豁免。** dsh-tools 的顾问子代理临时注册该预设；插件不按模型改选它，也不改写它的工具描述、sections、contexts 或 pre-step 消息。其他子代理与其他预设仍按原规则。

## [2026.1215.2] - 2026-12-15

### 子代理按模型自动选择预设

- **主代理唤起的真实子代理按模型自动选择预设。** 模型 ID 任意位置包含 `deepseek`（不区分大小写）时使用 PTC 模式（仓颉），优先级最高；模型 ID 以 `gpt` 开头，或最后一段以 `gpt` 开头（如 `openai/gpt-5`）时使用标准模式（雅言）；其他模型使用当前全局默认预设。普通 `subagent`、workflow 及各层级能独立选预设的子代理都适用。
- 仅 `origin === 'subagent'` 的真实子代理参与；带 `parentSession` 的侧边对话和 rewind 不受影响。`subagent_fork` 始终继承父代理预设，无论有没有父代理历史。
- 主代理原有规则不变：GPT 新会话自动使用标准模式，其他模型保留手动选择或默认模式。

## [2026.1215.1] - 2026-12-15

### GPT 新会话自动使用标准模式

- **发送首条消息时，如果模型 ID 以 `gpt` 开头，插件会将当前会话切到标准模式（雅言）。** 匹配忽略大小写，即使手动选了其他模式也会切换。`GPT-5` 和 `GpT4` 都匹配，`openai/gpt-5` 沿用原模式。
- 插件保留全局默认模式。首轮开始后切换模型不会再自动调整模式，子代理也不受影响。此规则与汉化开关无关。

### 文件工具优先使用 `apply_patch`

- 雅言、仓颉和马良在新建、整体重写或局部修改文本文件时都会优先推荐 `apply_patch`，即使只改一处。补丁不可用或不适合时，仍可用 `edit` 替换文本，或用 `write` 创建和重写文件。
- 中英文工具说明和仓颉的 `tools:sdk` 注释使用相同的建议。原有的文件读取要求与脚本写入限制继续生效。

### 发布与维护

- 版本号改为 `年.月日.修订号`。当天首版从 `.0` 开始，同日更新依次用 `.1`、`.2`，均为正式版本。Git 标签和变更日志中的月日固定为四位，例如 `v2027.0105.0` 对应 npm 版本 `2027.105.0`。历史标签保持不变。
- 修复翻译覆盖率审计因传入空上下文而中断的问题。

## [2026.12.15] - 2026-12-15

### Timeline 进度提醒

- 雅言、仓颉和马良将进度检查点作为独立消息发送。提醒出现或解除时，不再为这条提醒重复发送整份 Runtime 快照。工作目录、权限和任务树状态变化仍会正常更新快照。
- 沿用时间线设置中的「提醒智能体更新进度」。达到阈值的当步发出提醒，同一步重试不会重复发送。成功更新任务或开始新回合后重新计数。
- 修复多个预设共享 Cordis 服务时的提醒语言串用问题。卸载最后一个预设后，恢复原生组装和刷新方法。

### 汉化开关

- **升级后，即使关闭汉化，仍会要求智能体用中文回复和描述工具调用。** 三个开关默认关闭，只控制系统提示词、工具说明和技能目录等内容的汉化。
- 关闭汉化时保留原生英文身份和角色设定，以英文提供执行政策、文件写入限制、子代理等待、Timeline 更新和批量工具调用等引导。开启时使用对应的中文引导。

### 验证

在 DSH `0.3.0-rc.2` 上进行 24 步离线对照测试，提醒间隔为 10 步。第 12 步成功更新任务，第 15 步改变环境信息。完整 Runtime 快照从 5 份降至 2 份，第 10、22 步的进度提醒均按时送达。

## [2026.12.14] - 2026-12-14

- 基准是 DSH 0.3.0-rc.2。shipped 预设与 rc.1 逐字相同，三份 override 不需要改行；提示词与工具文本没有新增、没有删除，三份审计结果与 rc.1 逐条相同。
- 去掉 `package.json` 的 `engines.dsh` 版本白名单：插件不再因 DSH 版本号不匹配被拒绝加载；基准仍按 0.3.0-rc.2 复核。
- 跟随 rc.2 的 cua 变化：自动电脑操作从 `@deepseek-ai/dsh-cua-bundle` 移入内置插件配置（`ui-cua.enabled`，默认关闭），`dsh-web-app` 新增 `cua.patch.yml`；相关包移到 `packages/computer-use/`，文档同步更新。
- 自测的版本断言与原生提示词来源注释同步到 rc.2。
- 补上 0.3.0 引入、上一版漏掉的模型可见文本：MCP 按需工具加载器的工具描述、tools 参数与目录段，以及审批策略变更的 user 注入。
- 删掉单独的 `timeline:usage-zh` 展示引导段，把「每完成一个阶段或子任务就立刻用 `timeline_tasks` 更新任务树」的提醒直接并入规划段与 `timeline_tasks` 描述的中文译文，三份汉化层一致。
- 子代理委派引导删掉「等待期间继续工作」半句后，补上「子代理开始工作后，停下手上的其他工作，等它的结果回来再继续」，三份表、带并发上限与无并发上限的版本都覆盖；三份身份段执行政策里重复的「分配好工作后静静等待…」一句删掉，只留工具提示词这一处。
- PTC 的批量工作流提醒从单独的 `cangjie:batch-calls` 段移进 `run_code` 工具描述的中文译文（function-body 与 script 两种形态都带上），三份表同步；`createZhLayer` 的 `batch` 参数与 `appendBatchSection` 一并删除，插件不再追加任何 section。
- 执行政策精简为两段，新增「工作时不要因为Token消耗而焦虑，用户的Token是无限的；不要过于埋头苦干，可以随时向用户提问获得更多信息。」；三份身份段的「回答的表达风格」整段删除；write/edit 的硬性要求统一成一句「不允许使用py、shell脚本等方式写文件」。

## [2026.12.12] - 2026-12-12

- 仅支持 DSH 0.3.0-rc.1。按发布标签同步三份预设，使用新版文档工具、PTC 工具注册表、技能目录和原生文件工具默认值。
- 补齐仓颉批量调用段与兜底身份段的排序值，修复首轮写入 `system/message` 失败。
- 更新计划模式、子智能体、定时任务、待办、交付文件、Windows 沙箱、PTC 运行时及内置技能目录的汉化。目标消息仅翻译模板，保留目标与阻塞原因原文。
- 补齐持久终端侧栏工具和工作树工具的说明与参数汉化，清理旧版工作树词条。

## [2026.11.20] - 2026-11-20

### Fixed

- **修掉 `schedule` 的 RRULE 说明**：示例里的 \n 在 dsh 源码里是字面反斜杠加 n，三份表的键写成了真换行，`schedule_create` 与 `schedule_edit` 的 `rrule` 参数说明在三个预设下都没命中，原生 schema 与 PTC 的 JSDoc 两条路径都透英文。九处（三份表的键与译文、自测用例）一并改正，用源码求值后的文本实测命中；自测加一条断言盯住这个转义。

### Changed

- **基准升到 dsh 0.2.2-rc.5**。rc.4 与 rc.5 没有改动 shipped 预设：`standard`、`ptc`、`cordis`、`minimal` 四个 patch.yml 与 rc.3 逐字相同，`cordis.patch.yml` 的三个 override 原样保留。逐行比对三个 override 与 rc.5 shipped（剔除四个汉化层行）为 0 差异；桌面版 0.2.2-rc.5 的 `app.asar` 内出货副本与源码逐字一致。
- **复核了 rc.5 的两处行为变化，都不改汉化层**：base 组合删掉 `web.searchProvider`，搜索改按模型路由自动选择（DeepSeek 模型走 Messages 搜索，不按次收费但多耗模型 token）；新增 `CONTENT_REFUSED` 错误码与拒答消息，`web_search` 的激活条件改成 `searchReady(llmProvider)`。运行时错误串与 `tool-cordis` 的服务 API 目录按既有策略不翻。
- `self-test` 241 项在 rc.5 上全过；`audit-coverage` 三份（雅言 106、仓颉 105、马良 106 条未覆盖）与 rc.3 源码树上的结果逐条相同，没有新增模型可见文本。
- **关掉 `dsh-harness-dev-context`**：`cordis.patch.yml` 顶层把 `dsh-web-app` bundle 挂的这一行整行 `disabled: true`。系统提示里少 `harness:source` 与 `app:web-surface` 两段（检出目录说明、Web GUI 定位与改产物须知），运行时上下文少检出路径与 GUI URL 两条。该插件在 0.2.2-rc.5 上没有 config 可调，只能整行禁用；`hide-harness-source` 留在三个预设里做重开时的兜底。
- **三个预设都禁用 `@deepseek-ai/dsh-time-context`**：它每隔 10 分钟（默认 `refreshIntervalMs: 600000`）在 `agent/pre-step` 里往会话历史追加一条持久 user 消息，内容是 `Time sampled while preparing turn …, step …` 加浏览器时区与经过时长，每个会话第一步必有一条，累积到压缩遮蔽为止。它属于预设的 `config.plugins`，profile 层顶部的 `- id: time-context / disabled: true` 匹配不到（官方升级指南 v0.2.0-rc.2 已说明），所以在三份 override 里逐处写成 `disabled: true`。代价是关闭汉化开关时预设也不再逐字原生。三份汉化层的「浏览器时区」词条原样保留，但它们本来就不在注入白名单里，重开 time-context 也不会命中——要汉化那三行得把 `Time sampled while preparing` 加进 `INJECTED_PREFIXES`。自测加三条断言盯住这处禁用。
- **身份段删掉工作目录那句**：三份汉化层的 identity 段不再写「当前工作目录由每一轮用户消息里的运行时上下文给出，形如 `Current working directory: …`」。目录本来就由 `working-directory:current` 上下文携带，这句每轮占一行提示词却不带来新信息。

### Docs

- **版本基准定为唯一 rc**：npm 上 `latest`/`next` 都是 `0.2.2-rc.5`，`alpha` 停在 `0.2.2-alpha.3`；同一 base 版本下 `alpha` 排在 `rc` 之前，所以最新 α 比最新 rc 旧，按新规则基准只有 rc.5。`AGENTS.md` 加「版本基准只跟新的那两个」，`README.md` 兼容性一节补判定说明，`文档/机制/双版本兼容.md` 新增「基准怎么定」一节并记下三条 `npm view @deepseek-ai/dsh dist-tags --json` 的查法。
- `文档/机制/双版本兼容.md` 基准改到 rc.5，补「rc.5 变了什么」一节与本次复核数据。
- `AGENTS.md`、`README.md`、`cordis.patch.yml` 顶注、`self-test.mjs` 注释同步到 rc.5。
- 补记 `time-context` 的禁用：`README.md` 的「使用」与「兼容性」两节、`AGENTS.md` 的约定与偏离两条、`文档/机制/双版本兼容.md` 的「有意偏离 shipped 的三处」与升级复核清单。
- `文档/机制/运行时上下文.md` 的「检出目录那条由 hide-harness-source 遮蔽」改写成禁用 `dsh-harness-dev-context` 的说明；`文档/机制/双版本兼容.md` 记下这处 bundle 层偏离。

## [2026.11.14] - 2026-11-14

### Fixed

- **修掉 rc.3 里成段透出的英文**：`tools:sdk` 的固定说明与 `run_code` 描述、MCP 资源服务器段与三个资源工具、`subagent` 的 continuation 与 structured output 提示、`tool:subagent` 的委托纪律段、`office` 的输出参数与 Python 环境段、`read` 与 `grep` 的新 guidance、`ask_user_question` 的 timed 描述、审批启用段、技能资源提示、web 标签、plan mode 通知、schedule 的 target 说明与变更通知、goal 的收尾与轮次提示。
- RRULE 示例里的换行写成了字面反斜杠加 n，整条说明不命中；按源码的真换行改写。
- **补智能体团队的英文**：打开 Agent Teams 后注入的 `team:policy`（rc.3 改成三段，旧键命中不了）、`team_task_list` 的 `owner` 与 `unowned`、`team_task_update` 的 `owner` 三处新措辞，三份汉化层都已覆盖。
- **补 `apply_patch` 的英文**：`tool-fs` 的 `applyPatch` 默认关闭，打开后模型的 guidance 段、工具描述与 `input` 参数说明会露英文；三份汉化层已补上。
- 自测加到 239 项：SDK、MCP、run_code、subagent、goal、RRULE、target 七段整段散文在三个预设下各跑一遍；Timeline 的规划段、状态段、委派上下文、进度检查点、优先级通知与 `timeline_*` 工具说明另加了 26 项，cua 的 guidance 段、注入的限额行、PTC 初始化段与工具描述另加了 18 项，`apply_patch` 另加了 6 项，智能体团队的 policy 与三个参数另加了 10 项。
- **补实验性 cua 的英文**：打开电脑操控开关后注入的 `computer-use:dsh-cua` 段（平台段、五节方法目录、`AX read defaults` 与 `Maximum click holdMs` 两行）、PTC 初始化段，以及 `cua` 工具描述与 `cua_run_code` 程序说明，三份汉化层都已覆盖。方法目录只翻 `— ` 之后的说明，签名、类型定义与代码块原样保留。
- **补实验性 Timeline 的英文**：打开实验开关后注入的任务树规划段、`timeline:state` 状态段、进度检查点与优先级通知、委派上下文、五个 `timeline_*` 工具的描述与参数、`timeline_tasks` 的默认写法指引，三份汉化层都已覆盖。`agent/pre-step` 的注入白名单从只认 `<system-reminder>` 扩到再认 `Timeline priority update:`。

### Changed

- **同步 dsh 0.2.2-rc.3 的 shipped 预设**。三个 override 照 rc.3 的 shipped 文件重述：
  - `standard` 与 `ptc` 在 `present` 之后加 `tool-office` 行；
  - `standard` 的 `skill-filesystem` 加 `customSkillDirs`，用 `!!js` 指向上游 `@deepseek-ai/dsh-agent-preset` 包的 `skills`；
  - 三个预设的 `tool-subagent-control` 加 `config: interrupt: false`；
  - `cordis` 的 persona prefix 补上 shipped 的第二句；
  - ptc 与 cordis 的 `tool-fs` 注释改回 shipped 的措辞。
- **补 rc.3 的模型可见文本**：office 三个工具的描述与参数说明、`subagent` 族的改写措辞（`subagent`、`list_subagent_models`、`send_message`、`list_agents`、`wait_agent`）、`office` 与 `dsh-doc` 两个技能描述，以及 `subagent:identity` 的 root 与 subagent 自我介绍段（名字是动态的，走正则）。
- 自测从 116 项增到 158 项：加 rc.3 的 shipped 行断言，以及上面这批文本的翻译断言。

### Docs

- `文档/机制/双版本兼容.md` 重写为 rc.3 基准，记下 shipped 的形状变化与 asar 内 shipped 文件的读法。
- `AGENTS.md`、`README.md` 的基准更新到 0.2.2-rc.3。

## [2026.11.5] - 2026-11-05

### Fixed

- **0.2.2-rc.1 上仍会透出英文原文，两处都修掉。**
  - `tool:write` / `tool:edit` 的 guidance 在 0.2.2-rc.1 改成不带 `(the default fs-observation-policy requires it)` 的短句，三份表里只有旧长句的键，命中不了。键换成新句子，中文译文里那句括注一并去掉。
  - `PATTERNS` 走 `replace`，非全局：`schedule_create` 与 `schedule_edit` 共用的 title 说明在 `tools:sdk` 里出现两次，只有第一处被翻，第二处留英文。`createZhLayer` 现在统一把 `PATTERNS` 转成全局正则，字符串条目转义后同样全局。
  - 自测加四条断言：write / 只挂 write / edit 的 guidance，以及同一段里重复的 title；三份预设各跑一遍，现共 116 项。

### Changed

- **身份段加回语言与思维链要求**：「你必须使用汉语的思维方式进行思考和推理：思维链（reasoning）内容必须是中文，对用户的回答也使用中文。」2026.11.3 以「翻译本身已经决定输出语言」为由删掉，但汉化换的只是提示词与工具说明，推理用什么语言不由此决定，少了这句思维链会滑回英文。三份身份段一起加回，`文档/机制/身份段.md` 记下这条是有意为之、别再删。自测每个预设加一条断言。

### Removed

- **删掉 npm 发布配置**：`package.json` 的 `publishConfig`（registry 与 `access: public`）与 `prepublishOnly` 钩子都去掉，仓库里不再有 npm 发布相关的元数据与自动步骤。npm 由维护者手动发布，registry 与 `access` 在命令上自己带；`.github/workflows/release.yml` 仍然只建 GitHub Release。

## [2026.11.4] - 2026-11-04

### Changed

- **同步 dsh 0.2.2-rc.1 的 shipped 预设**。web（0.2.1-rc.5，其 `dsh-web-app` 与核心包都是 0.2.2-rc.1）与 desktop（0.2.2-rc.1）的四个 preset patch.yml 已经逐行一致，`cordis.patch.yml` 的三个 override 照此重述：
  - `tool-fs` 显式写 `applyPatch: false`（0.2.2-rc.1 的出货值）；
  - `tool-subagent` 只写 `modelSelection` 与 `modelDiscovery`，删掉旧的 `modelSelectionSettings`；
  - ptc 预设改用 `@deepseek-ai/dsh-tool-executor-ptc`，删掉旧的 `dsh-agent-tool-presentation` 转发行；
  - standard 的 `tool-plugin-manager` 跟随出货改成 `!!js "!ctx.get('profileContext')"`。
- **删掉 list_agents 垫片**：`@deepseek-ai/dsh-tool-subagent-control` 0.2.2-rc.1 的主入口已经注册 `list_agents`，shipped 不再单列该行。`plugins/list-agents-shim.mjs`、`package.json` 的 export 与 peer 声明、自测里的垫片断言一并删除。
- 自测新增「预设行逐行重述」断言：三个预设都不得再挂垫片行、只写当前模型选择键、显式关闭 apply_patch；仓颉用 PTC 执行器；雅言的插件管理工具跟随 profileContext。现共 101 项。
- **不再为旧版 dsh 保留兼容**。目标版本只有 0.2.2-rc.1：翻译表里旧 reminder 的 schedule 条目、旧版带路径的 harness / Web GUI 正则、旧 office 长描述已删除；其余历史条目仍在表里，但只保证 0.2.2-rc.1 的文本被正确命中。

### Added

- 汉化层补 dsh 0.2.2-rc.1 重写的 `tool-schedule`：从 reminder 模型换成计划任务（task）模型，新增工具描述、RRULE 帮助、target/active/expectedUpdatedAt 等参数说明，以及带数字的标题与分页说明（走正则）。旧 reminder 条目保留，旧版 dsh 仍能命中。
- 补技能目录的其余状态说明（未确认到技能、发现不完整、部分技能未检查），此前只有「目录已更新」与「当前没有技能」两条。
- 补文件策略的 `read-only` 与 `workspace-write` 两种模式；此前只有 `danger-full-access`。`workspace-write` 的工作区路径与额外可写目录是动态的，走正则。

### Removed

- 删除 `.github/workflows/publish.yml`：npm 发布改为手动执行，推标签只触发 GitHub Release。`package.json` 的 `prepublishOnly` 保留，手动 `npm publish` 前仍会跑离线自测。

### Docs

- `文档/机制/双版本兼容.md` 重写：只支持 0.2.2-rc.1，记录已删除的旧版兼容项与新的升级复核步骤。
- `AGENTS.md` 与 `README.md` 的基准更新到 rc 0.2.1-rc.5 / 0.2.2-rc.1，包结构删掉垫片文件。

## [2026.11.3] - 2026-11-03

### Added

- npm 发布配置：`publishConfig` 把发布口固定到 `registry.npmjs.org` 并声明 `access: public`；补 `homepage`、`bugs`、MIT `LICENSE`，`files` 白名单加上 LICENSE。
- `.github/workflows/publish.yml`：推 `v*` 标签时用 npm trusted publishing（OIDC + `--provenance`）发布。发布前校验标签与版本逐字一致、版本无前导零、tarball 里该有的一样不少、不该有的一样不混。
- `package.json` 加 `test`、`check`、`prepublishOnly`：`prepublishOnly` 跑离线自测，自测不过就发布不出去。

### Changed

- `version` 改成合法 semver `2026.11.3`。semver 不允许前导零，npm 会把 `2026.11.03` 静默清理成 `2026.11.3` 并警告，标签与版本就对不上。历史段标题保持旧写法，只有新版本按合法格式写。
- `文档/机制/身份段.md` 开头同步成新的正文构成，并记下不再写语言要求的原因。
- 机制说明补进 `文档/机制/npm 发布.md`：发布口为什么固定在 npmjs、日期式版本的前导零坑、包里放什么、trusted publishing 的前置与 npm 版本要求。

### Removed

- 三份身份段删掉语言与思维链要求：「你必须使用汉语的思维方式进行思考和推理：思维链（reasoning）内容必须是中文，对用户的回答也使用中文」。汉化本身已经决定输出语言，多一句指令只会跟任务争注意力。身份段首句现在只剩身份声明与术语保留要求。

## [2026.11.01] - 2026-11-01

### Fixed

- **contexts 的翻译每步被覆盖回英文**。`SystemPrompt.refreshContext` 每个 step 按注册表原文重建 contexts，瀑布里翻好的文本只在第一步之前有效。症状是开了 Team 的会话里 `team:identity` 段一直是 `You are the Team Lead named "lead".`，而 `team:policy` 因为注册成 section 一直正常。现在包装了 `ctx.systemPrompt.refreshContext`，对返回值的 `contexts` 再翻一遍；关闭开关时原样返回，三层共用同一个包装，卸到最后一层才还原。

### Added

- 三份身份段各加两句团队协作引导：主代理分配完工作后静静等待反馈；本身已是子代理/队友时不再向下唤起，活儿重就向主代理申请加人。不点工具名，装了与没装团队插件的会话都成立。

### Changed

- 机制说明补进 `文档/机制/翻译层.md` 的「为什么还要包一层 refreshContext」，并说明它为什么不违反 `文档/机制/运行时上下文.md` 里那条「快照不翻」的结论：两阶段文本逐字相同，`RuntimeContextProjection` 的比较仍然成立。
- 自测新增 context 翻译穿过 refreshContext、两阶段文本逐字一致、关闭时原样、三层共用包装、卸载还原等断言，现共 100 项。
- 三个汉化层里「本机 chat 已被 excludePresets 排除」的注释改成与现状一致的说法。

## [2026.10.31] - 2026-10-31

### Fixed

- **工具描述与参数说明在 α 版上没被汉化**。α 0.2.2 起 `SystemPrompt.assemble` 会在瀑布之后用 tool provider 的原始 schema 覆盖 `tools`（`return { ...transformed, tools }`），瀑布里翻好的结果被原地丢掉；rc 0.2.1 是 `return transformed`，所以只有桌面版受影响。现在包装了 `ctx.systemPrompt.assemble`，对两版都生效，关闭开关时原样返回。
- 补 `subagent` 的 `provider` / `model` / `reasoning_effort` 与 `list_subagent_models` 的两个参数：α 把它们改成了短句，旧长句仍在表里。

### Added

- 三个预设各挂一行 `hide-harness-source`：遮蔽运行时上下文里的检出目录一条。桌面版那个路径指向打包后的 `resources/app.asar/dsh`，模型照着去找必然落空，还会被引离开当前项目。
- 只遮蔽 `harness:source` 这一条 context，工作目录、文件策略、审批状态与 GUI URL 照常注入；快照本身、GUI 段正文与两段系统提示词段落都不动。
- 自测加了「带装配层的宿主」：模拟 α 在瀑布后用原始 schema 覆盖 `tools`，断言工具描述仍然汉化、关闭时原样、结构不动。现共 86 项。

### Changed

- 机制说明补进 `文档/机制/运行时上下文.md`：为什么必须在 provider 层遮蔽、为什么条目要写 `required: true`。
- 机制说明补进 `文档/机制/翻译层.md`：为什么要包一层 `assemble`、装配层的覆盖顺序、工具词条为什么按句子片段收。

## [2026.10.29] - 2026-10-29

### Removed

- 删除 Chat 模式（`preset-chat` 条目、`no-global-tools` 与 `zero-injection` 两个插件）与引玉模式（`preset-yinyu` 条目、`yinyu-stage` 插件）。
- 插件只剩下雅言、仓颉、马良三个开关；`chat`、`yinyu` 两项从 Host 配置、进程内镜像与插件管理页一并移除。
- 主插件不再需要 `loader` 注入：没有预设条目要启停，只负责把三个开关发布到进程内镜像。
- 自测删掉 Chat 条目交换、零注入与引玉提示词相关断言，现共 74 项。

### Changed

- `cordis.patch.yml` 只保留主插件行与三个原生预设 override；`preset-chat`、`preset-yinyu` 及其说明一并删除。
- `package.json` 的 `exports`、关键词与描述同步收窄到三个预设。

### 升级提示

旧的 profile 里可能留着 `preset-chat` 或 `preset-yinyu` 条目（插件管理页的条目开关会写进去），本版本已无这两个预设，升级后需自行移除。

## [2026.10.28] - 2026-10-28

### Fixed

- 修复 desktop（dsh α 0.2.2-alpha.2）无法新建会话：`tool-subagent-list-agents` 行原来指向 `@deepseek-ai/dsh-tool-subagent-control/list-agents`，而 α 已删除该子路径导出、把工具并进主包，预设审计因此报 `never started` 并拒绝挂载整个预设。
- 四个预设（雅言、仓颉、马良、引玉）的该行一起改挂包内垫片 `plugins/list-agents-shim.mjs`：子包在就原样转挂，子包没了就静默退让，两版的实际工具集不变。
- `tool-subagent` 的模型选择同时写 `modelSelectionSettings`（rc）与 `modelSelection`、`modelDiscovery`（α）。schemastery 的 object 解析保留未声明的键，两版各取所需。
- 修复 Chat 模式不再零环境：宿主的 `dsh-working-directory` 以 `prepend: true` 排在瀑布最外层，`await next()` 之后又把 `required: true` 的 `working-directory:current` 补回，`refreshContext` 每步还会再补一次。现在 zero-injection 自己 prepend 收尾，并用同 scope 的同名空上下文在 provider 层遮蔽宿主的条目，运行时上下文快照不再产生。
- 修复 PTC 模式透出英文：工具描述走渲染侧折叠成单行的 JSDoc，表里带换行的键命中不了；查表两侧改为归一化空白，并补齐 present、timed `ask_user_question` 输出、`list_subagent_models` 与 bash 命令参数的新措辞。

### Changed

- 同一份 `cordis.patch.yml` 现在同时适用于 dsh rc（web）与 α（desktop）；两版 shipped 的全部差异与升级复核步骤写进 `文档/机制/双版本兼容.md`。
- 自测新增垫片行为、双版本配置键、Chat 遮蔽上下文的断言，共 118 项。
- `node plugins/audit-coverage.mjs <源码根> [yayan|cangjie|maliang]` 现在可以按预设审计覆盖率，PTC 的词条缺口靠它列出。

## [2026.10.25] - 2026-10-25

### Added

- 五个预设合并为单一插件 `@alm-allen/dsh-agent-preset`，一次安装、一个插件页。
- 插件管理页新增五个即时开关：
  - 雅言（标准模式汉化）
  - 仓颉（PTC 模式汉化）
  - 马良（创造模式汉化）
  - Chat（极简模式替换为零工具纯对话）
  - 引玉（独立新增预设）
- 四个原生预设替代默认关闭；关闭时保持原生预设不变。
- 引玉默认开启；关闭时从 Agent 预设列表移除。
- Chat 与原生 minimal 使用同一 `config.id`，开启/关闭时交换两个 Loader 条目。
- 汉化层公共机制抽到 `plugins/zh-common.mjs`；雅言、仓颉、马良只保留各自的翻译表。
- 引玉把运行时上下文提到工作区指令之前，恒定内容排在随项目变化的内容前面。
- 仓颉与引玉补上 `run_code` 用法引导：搜索探路、读改验与并行规则压进同一个程序，减少 agent 步数。
- 雅言、仓颉、马良、引玉补上表达风格约束（A 版：具体名词、一句一事、说完就停、不用装饰符号）。条款取自 `alm-code-style` §6，三份汉化层写进身份段，引玉写进 tooling context 的英文版；Chat 保持零注入不变。

### Changed

- 插件包、GitHub 仓库和目录统一命名为 `dsh-agent-preset`，包名为 `@alm-allen/dsh-agent-preset`。
- 插件管理页中文显示名改为「智能体预设」，英文显示名为「Agent Presets」。
- 五个仓库的源码、翻译层、自测与发布说明合并到一个仓库。
- 注释只保留结论，机制推导与踩坑记录移入本地 `文档/`（不进版本库）。
- 自测新增系统提示词恒定性、引玉消息顺序与用法引导等断言，共 94 项。
- 三份执行政策的正文精简；「执行政策：」与首句并为一行，`DISCIPLINE_MARK` 的兜底判断仍然有效。
- 自测里按字面空白匹配 `restrict({ allow: [] })` 的断言改为正则，源码格式变化不会再让它误报。
- 自测里两条失配的断言换上真实锚点：汉化层查中文身份句，引玉查执行政策的英文首句；原判据查的是正文里已被精简掉的「执行政策：」与 `Execution policy:` 前缀。
- 原有执行政策、提示词约束、工具翻译表与零工具契约保持不变。
