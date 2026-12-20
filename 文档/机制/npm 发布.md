# npm 发布

包名 `@alm-allen/dsh-agent-preset`，发到公开 npm。推送版本标签后，`.github/workflows/release.yml` 自动发布 npm 并创建 GitHub Release。

## 仓库里不放发布配置

`package.json` 里没有 `publishConfig`，也没有 `prepublishOnly`。registry 与 `access` 每次在命令上写：

```sh
npm publish --access public --registry https://registry.npmjs.org
```

- `--registry`：本地 `.npmrc` 常配国内镜像（华为云、npmmirror 之类），它们只读，直接 `npm publish` 会报 404 或 405，换台机器行为还可能反过来。
- `--access public`：scoped 包默认按私有处理，要么发布失败，要么需要付费组织。

镜像本身不影响安装：用户怎么装取决于他们的 npm 配置，包里不带 `.npmrc`。

工作流的「发布到 npm」步骤使用仓库 Actions secret `NPM_TOKEN`：只在该步骤的 `NODE_AUTH_TOKEN` 环境变量里引用 `${{ secrets.NPM_TOKEN }}`，由 `actions/setup-node` 的 `registry-url` 写成临时 npm 配置。令牌不写进仓库，也不写进 `package.json`。

## 版本号：日期式，但必须合法 semver

从 `v2026.1215.1` 起，Git 标签采用 `vYYYY.MMDD.N`。当天首版的修订号为 `0`，同日后续版本依次递增，次日归零。Git 标签和变更日志中的月份与日期各占两位，修订号不补零。历史标签与历史段标题保持原样。

`package.json` 的 `version` 使用 `YYYY.月日数值.N`。SemVer 要求省略数字段开头的零，所以 `v2027.0105.0` 对应 `2027.105.0`，变更日志标题写 `## [2027.0105.0] - 2027-01-05`。同日修订使用正式版本号，发布不需要额外指定预发布标签。

`release.yml` 校验真实日历日期和包版本的对应关系，运行发版前自检与离线自测；随后向官方 npm 发布，成功后才根据 Git 标签从 `CHANGELOG.md` 提取发布说明并创建 GitHub Release。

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

发布前由 workflow 自动检查，本地提交前也应自己跑：

- `npm run check` 和 `npm test` 检查插件语法、包结构、工具限制、协作提示、模型画像、预设选择与运行时上下文。
- 本机装有 DSH 时，按根目录 README 的说明运行 `tests/file-tools.cjs`，检查原生工具、PTC 绑定和内存会话中的实际提示。
- 核对 tarball 清单：`npm pack --dry-run` 必须含 `LICENSE` 与 `cordis.patch.yml`，不得含 `文档/`、`.github/`、`node_modules/`。

## 发布步骤

1. 核对 GitHub 标签和 npm 上的已发布版本，在 `CHANGELOG.md` 顶上补与标签同名的一段，更新 `package.json` 的 `version` 与相关文档。完成上述检查后提交本次变更并推送 `main`。
2. 为这个提交创建带注释的版本标签并推送。标签触发 `.github/workflows/release.yml`，工作流依次校验标签与包版本、运行自检与离线自测、发布 npm、创建 GitHub Release。
3. 在 Actions 中确认 `Release` 工作流成功，并核对 GitHub Release 指向的提交及从变更日志提取的说明。
4. 用官方 registry 复核 `latest`、`gitHead` 和包的完整性摘要：

```sh
npm view @alm-allen/dsh-agent-preset@latest version gitHead dist.integrity --registry https://registry.npmjs.org
```

工作流的「发布到 npm」步骤按版本幂等：该版本已存在且 `gitHead` 等于当前提交时跳过；`gitHead` 不一致则失败，不重复发布。

## GitHub Actions 自动发布

`.github/workflows/release.yml` 在推 `v*` 标签时执行发版前校验、离线自测、`npm publish --access public --registry https://registry.npmjs.org` 和 `gh release create`。npm 认证使用仓库 Actions secret `NPM_TOKEN`，经 `NODE_AUTH_TOKEN` 环境变量交给 `actions/setup-node` 写出的临时 npm 配置；仓库里仍没有 `publishConfig`、`prepublishOnly` 或 `.npmrc`，也不使用 trusted publishing。

发布前先查官方 registry：目标版本不存在才 `npm publish`。重跑或重推标签时版本已存在，只有记录的 `gitHead` 与当前 `GITHUB_SHA` 一致才跳过，不一致就失败，不会用同版本号覆盖其他提交的包。
