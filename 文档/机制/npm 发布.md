# npm 发布

包名 `@alm-allen/dsh-agent-preset`，发到公开 npm。**npm 发布是手动步骤**：CI 只负责 GitHub Release，标签不再触发 npm。

## 仓库里不放发布配置

`package.json` 里没有 `publishConfig`，也没有 `prepublishOnly`。registry 与 `access` 每次在命令上写：

```sh
npm publish --access public --registry https://registry.npmjs.org
```

- `--registry`：本地 `.npmrc` 常配国内镜像（华为云、npmmirror 之类），它们只读，直接 `npm publish` 会报 404 或 405，换台机器行为还可能反过来。
- `--access public`：scoped 包默认按私有处理，要么发布失败，要么需要付费组织。

镜像本身不影响安装：用户怎么装取决于他们的 npm 配置，包里不带 `.npmrc`。

## 版本号：日期式，但必须合法 semver

从 `v2026.1215.1` 起，Git 标签采用 `vYYYY.MMDD.N`。当天首版的修订号为 `0`，同日后续版本依次递增，次日归零。Git 标签和变更日志中的月份与日期各占两位，修订号不补零。历史标签与历史段标题保持原样。

`package.json` 的 `version` 使用 `YYYY.月日数值.N`。SemVer 要求省略数字段开头的零，所以 `v2027.0105.0` 对应 `2027.105.0`，变更日志标题写 `## [2027.0105.0] - 2027-01-05`。同日修订使用正式版本号，手动发布不需要额外指定预发布标签。

`release.yml` 校验真实日历日期和包版本的对应关系，根据 Git 标签提取发布说明。GitHub 工作流不会自动向 npm 发布。

## 包里放什么

`files` 是白名单，只有五类东西进包：

| 路径 | 为什么 |
|---|---|
| `plugins/*.mjs` | 宿主插件、模型画像、上下文处理和离线自测 |
| `cordis.patch.yml` | `dsh.bundle.patch` 指向的 bundle 覆盖 |
| `locale/` | 插件管理页的中英文显示名 |
| `README.md`、`CHANGELOG.md` | npm 页面正文与版本说明 |
| `LICENSE` | MIT 正文 |

`package.json` 由 npm 自动带上。`文档/` 和 `tests/` 随 Git 提交，npm 包中不包含这两个目录、开发环境配置或备份文件。

零构建：`plugins/` 就是源码也是产物，所以没有 `build`、没有 `dist`，发布流程里也没有构建步骤。`npm pack --dry-run` 得到的就是发布后的全部内容。

## 发布前会跑什么

没有发布钩子，发布前自己跑：

- `npm run check` 和 `npm test` 检查插件语法、包结构、工具限制、协作提示、模型画像、预设选择与运行时上下文。
- 本机装有 DSH 时，按根目录 README 的说明运行 `tests/file-tools.cjs`，检查原生工具、PTC 绑定和内存会话中的实际提示。
- 核对 tarball 清单：`npm pack --dry-run` 必须含 `LICENSE` 与 `cordis.patch.yml`，不得含 `文档/`、`.github/`、`node_modules/`。

## 发布步骤（手动）

1. 核对 GitHub 标签和 npm 上的已发布版本，更新 `package.json`、`CHANGELOG.md` 和相关文档。完成上述检查后提交本次变更。
2. 为这个提交创建带注释的版本标签，推送 `main` 和该标签。核对 GitHub Release 指向的提交以及从变更日志提取的说明。
3. 保持工作区的发布文件与标签一致。使用本机已登录的 npm 账号或在用户级 npm 配置中引用环境变量 `${NPM_TOKEN}`。不要将令牌写入仓库。
4. 用官方 registry 确认账号、发布并复核 `latest`、`gitHead` 和包的完整性摘要。

```sh
npm whoami --registry https://registry.npmjs.org
npm publish --access public --registry https://registry.npmjs.org
npm view @alm-allen/dsh-agent-preset@latest version gitHead dist.integrity --registry https://registry.npmjs.org
```

## CI 只建 GitHub Release

`.github/workflows/release.yml` 在推 `v*` 标签时跑自测并创建 GitHub Release，不碰 npm。仓库里没有 npm 令牌、没有 trusted publishing 配置，也没有 `publishConfig` 与 `prepublishOnly`；发布工作流与这些元数据都已删除。

不再用 CI 发 npm 的原因：标签触发的 npm 发布依赖 trusted publishing 的一次性配置与 GitHub 托管 runner，排队异常时整个发版节奏会被卡住。改成手动后，标签只负责 Release，npm 什么时候发由人决定。
