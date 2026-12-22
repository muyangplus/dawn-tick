# 分发与更新

说明发布产物、更新清单、下载源，以及应用如何检查和安装更新。

## 产物

文件名前缀为 `DawnTick-<version>-<channel>`，由 `tools/release/plan.mjs` 的 `artifactPrefix` 计算。

| 文件 | 内容 |
|---|---|
| `…-windows-x64-setup.exe` | Windows 安装包 |
| `…-windows-x64-portable.zip` | Windows 便携版 |
| `…-android-arm64.apk` | 64 位 ARM 安装包 |
| `…-android-arm32.apk` | 32 位 ARM 安装包 |
| `…-web.zip` | Web 静态文件 |
| `version.json` | 更新清单 |
| `SHA256SUMS.txt` | 全部产物的 SHA-256 |

- 文件名只用 ASCII，因为 GitHub 会去掉 Release 文件名中的中文。
- 标签为 `vX.Y.Z-beta.<n>` 时，`<channel>` 写作 `beta.<n>`。
- 安卓没有通用包。应用从 0.6.12 起按设备选择安装包，更早版本的 32 位设备需要手动安装一次 arm32 包。

## 更新清单

`version.json`（v2）包含渠道、版本、标签、提交、发布时间、发布说明，以及每个产物的文件名、大小与 SHA-256。`files.android` 是 arm64 包，`files.android32` 是 arm32 包。

GitHub Release 与产物仓库使用同一份清单，由 `tools/release/version-json.mjs` 生成。

## 产物仓库

`muyangplus/dawn-tick-assets` 为每个渠道保留一条分支（`dev`、`beta`、`release`），每条分支只有一个提交，内容是该渠道的最新产物。

- `tools/release/publish-assets.mjs` 核对清单与文件后重建分支并强制推送，仓库里的 `README.md` 也由它生成。**不要直接修改这个仓库。**
- Gitee 同名仓库从 GitHub 镜像，有分钟到小时的延迟。需要立即同步时，在能同时访问两边的电脑上设置 `GITEE_TOKEN`，再运行 `pnpm sync:gitee-assets`。
- `tools/release/publish-gitee.mjs` 直接上传到 Gitee Release，只作手动备用。

预演同步，不推送：

```bash
node tools/release/publish-assets.mjs --dry-run
```

## 历史保留

| 渠道 | GitHub Release | 产物仓库 |
|---|---|---|
| dev | 只有 `dev-latest` | 最新一次 |
| beta | 全部 | 最新一次 |
| release | 全部 | 最新一次 |

## 应用更新

1. 应用按当前渠道读取产物仓库对应分支的 `version.json`。
2. 可选 GitHub 或 Gitee 作为下载源。应用会测速；Gitee 不可用或未同步时改用 GitHub。
3. GitHub 的产物仓库不可用时，改从 GitHub Release 读取。
4. 有新版本时显示版本、渠道与发布说明。
5. 下载完成并通过 SHA-256 校验后才安装。

| 平台 | 安装方式 |
|---|---|
| Windows 安装版 | 运行新的安装包 |
| Windows 便携版 | 退出后替换程序；失败时自动打开原版本 |
| Android | 按设备 ABI 选择安装包，交给系统安装器 |

两个构建的基础版本相同且都带构建时间时，按时间比较先后。没有构建时间的本地构建只比较基础版本。

## 预设更新

预设由 `dawn-tick-presets` 仓库独立发布，不跟随应用版本。

- 应用从 `raw.githubusercontent.com` 读取，失败时改用 GitHub API。
- 校验哈希后保存到本机，下次启动生效。校验失败时继续使用当前预设。
- 应用内置一份预设供离线使用，更新方法见[预设同步](../../tools/presets/README.md)。
