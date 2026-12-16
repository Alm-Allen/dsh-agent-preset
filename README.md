# 智能体预设（dsh-agent-preset）

在 **DeepSeek Harness（DSH）** 的插件管理页安装一次 **智能体预设**，即可分别控制三个原生预设的汉化。聊天和极简模式的预设内容保持原样。

**GPT 新会话自动使用标准模式；主代理唤起的子代理也按模型自动选择预设（dsh-tools 的顾问专用预设除外）。** 插件在发送首条消息时检查模型 ID，即使手动选择了其他模式也会切换。全局默认设置保持不变。

| 预设 | 对应原生模式 | 默认汉化 |
|---|---|---|
| 雅言 | 标准模式（standard） | 关闭 |
| 仓颉 | PTC 模式（ptc） | 关闭 |
| 马良 | 创造模式（cordis） | 关闭 |

**从 `v2026.12.15` 起，关闭汉化仍会要求智能体用中文回复和描述工具调用。** 开关控制提示词和工具说明的语言，行为引导在两种语言下都生效。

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

也可以从 GitHub 仓库直接装——仓库里放的就是发布产物，不需要构建授权：

```sh
dsh plugin --profile web add github:Alm-Allen/dsh-agent-preset
```

安装后重启 DSH，并刷新网页。插件详情页会出现三个开关；开关保存后立即生效，不需要重装插件或重启 DSH。

### 从旧插件迁移

如果装过合并前的五个独立包，先移除它们：

```sh
dsh plugin --profile web remove @alm-allen/dsh-yayan-preset
dsh plugin --profile web remove @alm-allen/dsh-cangjie-preset
dsh plugin --profile web remove @alm-allen/dsh-maliang-preset
dsh plugin --profile web remove @alm-allen/dsh-chat-preset
dsh plugin --profile web remove @alm-allen/dsh-yinyu-preset
```

再安装本插件。新旧包同时存在会重复覆盖预设或注册同名预设。

如果曾用插件管理页的条目开关手动启用过 Chat 或引玉，profile 里会留下 `preset-chat`、`preset-yinyu` 两条；本版本已删除这两个预设，升级后需自行移除这两条。

## 使用

打开 **插件 → 智能体预设**，按需切换。设置即时保存。

- 开启汉化后，系统提示词、工具说明与技能目录说明使用中文。关闭后保留英文提示词与原生角色设定，行为引导也使用英文。
- 三个预设都保留执行政策、文件写入限制、子代理等待和阶段完成后更新 Timeline 的要求。雅言和马良提供批量调用说明，仓颉在 `run_code` 工具描述中提供工作流提示。

### 模型与会话模式的选择

插件使用首条消息发送时的模型 ID，忽略大小写。发送前可以自由切换模型，首轮开始后再换模型不会触发自动切换。此规则独立于汉化开关。

主代理的规则不变：模型 ID 以 `gpt` 开头时使用标准模式（雅言），其他模型保留手动选择的模式或默认模式。

只有真实的子代理会话（`origin === 'subagent'`）且其委派后端支持独立选择预设时，才按生效模型选择，不再继承主代理的预设。普通 `subagent`、workflow 及各层级的这类子代理都适用；带 `parentSession` 的侧边对话和 rewind 不参与。

| 子代理的模型 ID | 子代理使用的模式 |
|---|---|
| 任意位置包含 `deepseek`（不区分大小写，优先级最高） | PTC 模式（仓颉） |
| 以 `gpt` 开头，或最后一段以 `gpt` 开头（如 `openai/gpt-5`，不区分大小写） | 标准模式（雅言） |
| 其他模型 | 当前全局默认预设（`agentPresets.defaultId`） |

`subagent_fork` 始终继承父代理预设，不参与自动选择；无论有没有父代理历史，都保持父代理的模式。dsh-tools 的顾问专用预设 `dsh-tools-advisor` 精确豁免：不参与自动选择，也不向它的工具描述、上下文或消息注入汉化与引导。

### 文件工具选择

新建、整体重写或局部修改 UTF-8 文本文件时，三个预设都引导智能体优先使用 `apply_patch`，即使只改一处。相关改动尽量合并到同一份补丁中。补丁不可用或不适合时，仍可用 `edit` 替换文本，或用 `write` 创建和重写文件。

这项偏好只调整提示词，保留原有的文件读取要求与写入限制。仓颉通过 `tools:sdk` 提供的工具说明也包含相同建议。

### Timeline 进度提醒

启用 Timeline 后，在 **时间线设置 → 提醒智能体更新进度** 中设置步数。达到阈值时，当前步骤会收到一条独立的进度提醒。成功更新任务或开始新回合后重新计数。无需为减少快照重发而调整步数。

提醒出现或解除时不会单独触发完整 Runtime 快照。工作目录、权限或任务树状态变化，以及压缩移除旧快照后，DSH 仍会更新快照。旧会话升级时，如果最近的快照包含进度提醒，可能会额外刷新一次以清除旧条目。

## 兼容性

当前基准是 **DSH 0.3.0-rc.2**，对应源码标签 `dsh-v0.3.0-rc.2`（`3c8592f541`）。`package.json` 不声明 `engines.dsh` 版本白名单，也没有 DSH 的 `peerDependencies`，DSH 升级后插件仍会加载；但预设覆盖与译文仍按当前基准核对，升级时请按安装包版本切到对应标签，再比较 `standard`、`ptc`、`cordis` 的原生预设。聊天和极简模式保持原样。

新版 DSH 会保存每个系统提示词段的排序值。插件补写身份段时沿用原生顺序，PTC 的批量工作流提醒直接附在 `run_code` 工具描述的译文里。`plugins/native-text.mjs` 收录这一版新增的通用和 PTC 词条。汉化范围是 DSH 原生提示词、工具说明和内置技能目录。

插件还会在 bundle 层把 `dsh-web-app` 挂的 `@deepseek-ai/dsh-harness-dev-context` 整行禁用（`cordis.patch.yml` 顶层的 `- id: harness-dev-context` 两行）：它注册的检出目录说明、Web GUI 定位与改产物须知两段 section，以及检出路径与 GUI URL 两条运行时上下文，都与汉化无关。要恢复，删掉那两行。

三个原生预设里的 `@deepseek-ai/dsh-time-context` 也一律禁用（三处 `disabled: true`）。它每隔 10 分钟（默认 `refreshIntervalMs: 600000`）往会话历史追加一条 `Time sampled while preparing turn …, step …` 读数，每个会话第一步必有一条，累积到压缩为止，与汉化无关。要恢复时间读数，删掉三处 `disabled: true`。

插件还在三个汉化层共用的 `agent/pre-step` 监听里滤掉 `@deepseek-ai/dsh-tool-registry-ptc` 的 PTC 环境重置提醒。它是 `source.kind` 为 `ptc-mode` 的 user 消息，内容以 `This session has a fresh persistent PTC environment for` 开头；DSH 没有关闭它的配置，而且消息不提交就每个 step 重新提出，会反复打断前缀缓存。过滤只认这一条提醒，spill 结果、图片等其它 `ptc-mode` 上下文照常保留，也不受三个汉化开关影响。

包内没有构建步骤：`plugins/` 与 `cordis.patch.yml` 就是发布产物。

## 开发

要求 Node.js `^22.19.0 || >=24.0.0`。

```sh
npm install
npm test        # 等价于 node plugins/self-test.mjs
```

将环境变量 `DSH_CHECKOUT` 指向已检出对应标签的源码目录时，自测会逐行比较三份原生预设。常规自测覆盖包清单、预设配置、GPT 首轮模式选择、汉化开关、中英文文件工具说明与仓颉 SDK 注释、Timeline 独立提醒和去重、检出目录遮蔽，以及浏览器客户端注册协议。

机制说明与踩坑记录在 `文档/`（本目录不进 git 追踪）；代码注释只留结论并指回对应那篇。

单独检查语法：

```sh
node --check plugins/agent-preset.mjs
node --check plugins/client.js
```

### 包结构

```text
dsh-agent-preset/
├── package.json              插件清单、bundle patch、web 客户端入口
├── cordis.patch.yml          主插件 + 三个原生预设覆盖 + 禁用 harness-dev-context 与 time-context
├── plugins/
│   ├── agent-preset.mjs      首轮模式选择和三个汉化开关的同步
│   ├── preset-state.mjs      三个开关的进程内镜像
│   ├── client.js             插件管理页配置卡
│   ├── zh-common.mjs         共用翻译、行为引导和 Timeline 独立提醒
│   ├── native-text.mjs       原生通用与 PTC 词条
│   ├── yayan-zh.mjs          雅言汉化层
│   ├── cangjie-zh.mjs        仓颉汉化层
│   ├── maliang-zh.mjs        马良汉化层
│   ├── hide-harness-source.mjs  遮蔽运行时上下文里的检出目录一条
│   ├── self-test.mjs         离线契约测试
│   └── audit-coverage.mjs    翻译覆盖率审计
├── locale/{zh,en}.json       插件管理页显示名与描述
├── .github/workflows/
│   └── release.yml           推标签建 GitHub Release
├── LICENSE                   MIT
├── README.md
└── CHANGELOG.md
```

### 同日多次发布

从 `v2026.1215.1` 起，Git 标签使用 `vYYYY.MMDD.N`。月、日各占两位，当天首版的修订号为 `0`，同日每次发布加一，次日重新从 `0` 开始。历史标签保持原样。

| 发布时间 | Git 标签 | `package.json` 版本 |
|---|---|---|
| 12 月 15 日第二版 | `v2026.1215.1` | `2026.1215.1` |
| 12 月 15 日第三版 | `v2026.1215.2` | `2026.1215.2` |
| 12 月 15 日第四版 | `v2026.1215.3` | `2026.1215.3` |
| 12 月 16 日首版 | `v2026.1216.0` | `2026.1216.0` |
| 次年 1 月 5 日首版 | `v2027.0105.0` | `2027.105.0` |
| 次年 2 月 3 日第二版 | `v2027.0203.1` | `2027.203.1` |

`CHANGELOG.md` 的版本标题沿用标签中的四位月日，例如 `## [2027.0105.0] - 2027-01-05`。SemVer 禁止数字段带前导零，因此 1 至 9 月的 npm 包版本省略月日开头的零。修订号始终是整数，所有修订版都可以作为 npm 正式版发布。

推送标签后，`.github/workflows/release.yml` 校验日期和包版本，运行自测，从 `CHANGELOG.md` 提取发布说明并创建最新的 GitHub Release。npm 由维护者另行发布。

```sh
npm publish --access public --registry https://registry.npmjs.org
```

仓库里不放 `.npmrc`，也没有发布钩子与 `publishConfig`；registry 与 `access` 每次在命令上写。细节见 `文档/机制/npm 发布.md`（该目录不进 git）。

## 许可证

MIT
