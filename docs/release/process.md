# 发布流程

说明渠道、版本号、发版步骤、签名与仓库设置。产物与客户端更新见[分发与更新](distribution.md)。

## 渠道

| 渠道 | 来源分支 | 标签 | GitHub Release |
|---|---|---|---|
| dev | `dev` | `dev-latest` | 预发布，每次覆盖 |
| beta | `main` | `vX.Y.Z`、`vX.Y.Z-beta` 或 `vX.Y.Z-beta.<n>` | 预发布，保留历史 |
| release | `main` | `vX.Y.Z` | 正式发布，保留历史 |

日常改动提交到 `dev`，再通过 PR 合入 `main`。没有单独的 `beta` 分支。

## 触发

| 事件 | 结果 |
|---|---|
| 推送到 `dev` | 更新 `dev-latest` |
| 每天 UTC 01:00 | 更新 `dev-latest`，没有新提交时跳过 |
| 标签 `vX.Y.Z` | 正式版 |
| 标签 `vX.Y.Z`，说明含 `[prerelease]` | 测试版 |
| 标签 `vX.Y.Z-beta` 或 `vX.Y.Z-beta.<n>` | 测试版 |
| 手动运行 `publish.yml` | 所选渠道；测试版默认用纯版本号，可填写后缀 |

推送到 `main` 只运行 CI，不发布。

定时任务读取默认分支 `main` 上的工作流文件，因此工作流的改动合入 `main` 后才对定时任务生效。

## 版本号

根目录 `package.json` 的 `version` 是唯一来源，脚本把它写入各端工程文件：

```bash
pnpm version:set <X.Y.Z>   # 修改并同步
pnpm version:check         # 检查是否一致
```

| 改动 | 升级 |
|---|---|
| 新功能，或用户可见的行为、界面、数据语义变化 | 次版本 |
| 只有修复与优化 | 修订号 |
| 旧版本无法读取新数据库，或需要手动迁移 | 主版本 |

- dev 构建在版本后加构建时间 `yyyyMMddHHmm`，更新检查据此判断新旧。
- 发布时 Android `versionCode` 取自 2024-01-01 起的分钟数，各渠道之间可以覆盖安装。

## 变更日志

- 开发时把用户能感知的变化写进 `CHANGELOG.md` 的「未发布」，按新增、变更、修复、移除分类。
- 只写用户看得到、用得到的变化；重构、测试、构建与文档改动不写。
- 同一版里对新功能的后续修复并入那条功能，不单独列在「修复」。
- 每条先用加粗短语说明是什么，再用两三句写清楚变化和入口。例：`- **自动下载更新**：Windows 安装版在后台下载并校验。可在「设置 → 更新」关闭。`
- 版本标题里的日期是发布当天的北京时间，不用 UTC。
- 发布时，对应版本的段落成为 Release 正文，也会显示在应用内。
- `node tools/release/changelog.mjs --check` 检查结构，`--extract=<版本>` 输出某个版本的内容。

## 发版步骤

1. 把 `main` 用合并提交合回 `dev`。`main` 要求分支为最新，落后时发版 PR 不能合入。
2. 在 `dev` 上运行 `pnpm version:set <X.Y.Z>`。
3. 把 `CHANGELOG.md` 的「未发布」改为 `## [X.Y.Z] - YYYY-MM-DD`，补上比较链接，并在上方保留空的「未发布」。
4. 推送 `dev`，通过 PR 合入 `main`。
5. 发布测试版：

   ```bash
   git fetch origin main
   git tag -a vX.Y.Z -m "[prerelease] X.Y.Z 测试版" origin/main
   git push origin vX.Y.Z
   ```

6. 真机验收后，在 `main` 上手动运行 `publish.yml` 并选择 release，把同版本的测试版转为正式版。转正前 `main` 不要合入新改动。

不需要测试版时，跳过第 5 步，直接推送不带 `[prerelease]` 说明的标签。

标签中的版本必须与 `package.json` 一致，否则发布中止。发布前可以预览结果：

```bash
node tools/release/plan.mjs --ref=refs/heads/main --event=workflow_dispatch --channel=beta
```

## 工作流

`publish.yml` 依次执行：

1. **确定版本**：把来源解析为一个提交号，后续步骤都使用这个提交。
2. **等待 CI**：该提交的 CI 成功后才继续；失败、取消或等待超过 40 分钟时中止。
3. **构建**：并行构建 Windows、Android 与 Web。
4. **发布**：给更新清单签名，再创建或更新 GitHub Release。只有这一步有写权限，同一渠道排队执行。
5. **同步产物仓库**：推送到 `dawn-tick-assets`，失败不影响 Release。
6. **推到官网**：测试版与正式版推送到官网下载目录，失败不影响 Release。用「补推官网」重来，见[分发与更新](distribution.md#官网下载)。

更新 `dev-latest` 时先上传新产物，再删除旧产物并移动标签。中途失败时，用户仍能下载上一版。

## Android 签名

签名材料可以来自以下任一处：

- 环境变量 `ANDROID_KEYSTORE_PATH`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`；
- `keys/keystore.properties`；
- `apps/mobile/android/keystore.properties`。

所有渠道都使用同一个密钥，才能互相覆盖安装。没有签名材料时，CI 构建 debug 包。

首次配置：

```bash
powershell -File tools/setup/make-android-keystore.ps1        # 在 keys/ 生成密钥
gh auth login
powershell -File tools/release/set-github-secrets.ps1         # 写入仓库 Secrets
```

`keys/` 不提交到仓库。密钥遗失后，已安装的用户无法覆盖升级，请另行备份。

## 清单签名

经第三方镜像取得的更新清单靠签名防篡改，规则见[分发与更新](distribution.md#github-镜像)。

首次配置：

```bash
node tools/release/sign-manifest.mjs --generate
gh secret set UPDATE_SIGNING_KEY -R muyangplus/dawn-tick < keys/update-signing.pem
```

第一条命令把私钥写入 `keys/update-signing.pem`，把公钥追加到 `apps/web/src/config/update-public-keys.json`。先写入 Secret，再提交公钥。

- 没有内置公钥时跳过签名。
- 有公钥而缺少 `UPDATE_SIGNING_KEY`，或两者不配套时，所有渠道的发布都会中止。
- 私钥不提交到仓库，请另行备份。遗失后，已安装的版本不再接受经镜像取得的新清单，改为直连更新。
- 官网也用这把公钥验签。更换密钥之前先在官网更新公钥，否则官网停在旧版。
- 更换密钥时，把旧私钥移走后重新生成。旧公钥留在列表中，直到不再需要验证旧密钥签名的清单。已安装的旧版本不认识新密钥，会改为直连。

## 仓库设置

| 设置 | 值 |
|---|---|
| Actions 默认权限 | 读写 |
| `main` 分支保护 | 必须通过 PR，分支需为最新 |
| 必需检查 | 测试与类型检查、数据模型跨引擎校验、Rust 壳与 DDL 校验 |

| Secret | 用途 |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | 密钥库文件的 Base64 |
| `ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD` | Android 签名 |
| `UPDATE_SIGNING_KEY` | 更新清单签名私钥（PEM） |
| `ASSETS_TOKEN` | 推送 `dawn-tick-assets`，需要该仓库的内容写权限；未配置时跳过同步 |
| `GIVE_KEY` | 学校适配信息的来源验证，只给测试版与正式版打包前的一步。未配置时跳过，安装包照常可用 |
| `DOWNLOADS_URL` | 官网后台接口的网址。不公开，不要写进代码、文档或 PR |
| `DOWNLOADS_TOKEN` | 推送到官网的凭据，未配置时跳过 |
