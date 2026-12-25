# 分发与更新

说明发布产物、更新清单、下载源，以及应用如何检查和安装更新。

## 产物

文件名前缀为 `DawnTick-<version>-<channel>`，由 `tools/release/plan.mjs` 的 `artifactPrefix` 计算。

| 文件 | 内容 |
|---|---|
| `…-windows-x64-setup.exe` | Windows 安装包 |
| `…-windows-x64-portable.zip` | Windows 便携版 |
| `…-android-arm64.apk` | 64 位 ARM 安装包 |
| `…-web.zip` | Web 静态文件 |
| `version.json` | 更新清单 |
| `version.signed.json` | 更新清单加签名，经镜像取清单时使用 |
| `SHA256SUMS.txt` | 全部产物的 SHA-256 |

- 文件名只用 ASCII，因为 GitHub 会去掉 Release 文件名中的中文。
- 标签为 `vX.Y.Z-beta.<n>` 时，`<channel>` 写作 `beta.<n>`。
- Android 没有通用包。0.15.0 是最后一个带 32 位安装包（`…-android-arm32.apk`）的版本，之后只发 arm64。

## 更新清单

`version.json`（v2）包含渠道、版本、标签、提交、发布时间、发布说明，以及每个产物的文件名、大小与 SHA-256。`files.android` 是 arm64 包。0.15.0 及以前的清单还有 `files.android32`，是 arm32 包；已发布的清单不改。

GitHub Release 与产物仓库使用同一份清单，由 `tools/release/version-json.mjs` 生成。

`version.signed.json` 的 `payload` 是 `version.json` 原始字节的 Base64，`signature` 是对这些字节的 ECDSA P-256 签名，由 `tools/release/sign-manifest.mjs` 生成。公钥内置在 `apps/web/src/config/update-public-keys.json`，密钥配置见[发布流程](process.md#清单签名)。

`history` 是往期已发布版本的说明，取自 `CHANGELOG.md`，最多 8 个，新的在前，不含本次版本。客户端用它列出跨过的各个版本；旧客户端忽略这个字段，条目不合格时只丢弃该条。它与其他字段一起签名。

## 产物仓库

`muyangplus/dawn-tick-assets` 为每个渠道保留一条分支（`dev`、`beta`、`release`），每条分支只有一个提交，内容是该渠道的最新产物。

- `tools/release/publish-assets.mjs` 核对清单与文件后重建分支并强制推送，仓库里的 `README.md` 也由它生成。**不要直接修改这个仓库。**
- Gitee 同名仓库从 GitHub 镜像，有分钟到小时的延迟。需要立即同步时，在能同时访问两边的电脑上设置 `GITEE_TOKEN`，再运行 `pnpm sync:gitee-assets`。
- `tools/release/publish-gitee.mjs` 直接上传到 Gitee Release，只作手动备用。

预演同步，不推送：

```bash
node tools/release/publish-assets.mjs --dry-run
```

## 官网下载

官网 `www.muyangplus.top` 提供测试版与正式版，开发版只在 GitHub。地址是 `/dl/dawn-tick/<release 或 beta>/`，其中的 `version.json`、`version.signed.json` 与安装包和 GitHub 相同，`SHA256SUMS.txt` 由官网另行生成。

- 发布流程最后一步运行 `tools/release/push-site.py`。官网验过签名与每个文件的 SHA-256 后才公开新版本。
- 没推成时，在 Actions 手动运行「补推官网」（`push-site.yml`），填写已发布的标签。中断后再运行会接着传；官网上已是这一版时直接结束。
- 官网不接受比现有版本旧的版本，也不接受同一版本号的不同内容。
- `version.signed.json` 不能超过 60 KB。

`push-site.py` 来自官网下载插件，不在这里修改。

## 历史保留

| 渠道 | GitHub Release | 产物仓库 | 官网 |
|---|---|---|---|
| dev | 只有 `dev-latest` | 最新一次 | 无 |
| beta | 全部 | 最新一次 | 最近两次 |
| release | 全部 | 最新一次 | 最近两次 |

## 应用更新

1. 下载源可选自动检测、官网或 GitHub。自动检测时官网可用就用官网，否则用 GitHub；开发版只用 GitHub。
2. 应用按当前渠道读取更新清单：官网读 `version.signed.json` 并验签，GitHub 读产物仓库对应分支的 `version.json`。选中的源失败时换另一个；官网没有更新的版本时，再向 GitHub 确认一次。
3. GitHub 的产物仓库不可用，或清单没有读取完整时，改从 GitHub Release 读取。
4. 自动检查发现新版本时在入口显示圆点；手动检查或点开后显示版本、渠道与更新内容。
5. 下载完成并通过 SHA-256 校验后才安装。

检查时间为启动 1 分钟后，之后每天一次；检查或下载失败、Android 等待 Wi-Fi 时 6 小时后重试。同一版本每次运行只提示一次。

失败后重新联网或回到应用时提前补查：距上次失败至少 1 分钟，连续失败时依次延长为 4、16、64 分钟，最长 6 小时。

开启「自动下载更新」时，Windows 安装版直接在后台下载；Android 先确认默认网络是 Wi-Fi 或有线，读不到网络状态时不下载。便携版与 Web 版只提示。

下载好的安装包记在 `app_meta` 的 `staged_update_v1`，重启后按 SHA-256 复核。以下情况删除安装包与记录：

- 当前版本已不低于它；
- 复核不通过；
- 用户忽略了这个版本，或关闭了接收测试版；
- 下载它的那个源直连查询时给出了更低的版本。镜像和另一个源可能停在旧清单，不作数。

| 平台 | 安装方式 |
|---|---|
| Windows 安装版 | 以 `/P /UPDATE /R` 运行 NSIS 安装包并退出：只显示进度条，装完重新打开 |
| Windows 便携版 | 退出后替换程序；失败时自动打开原版本 |
| Android | 按设备 ABI 选择安装包，交给系统安装器 |

32 位 Android 设备遇到没有 32 位包的版本时不下载，更新弹窗说明不再支持，不显示「立即更新」。0.15.0 及更早的应用没有这项判断，会下载 arm64 包，由系统安装器拒绝安装。

两个构建的基础版本相同且都带构建时间时，按时间比较先后。没有构建时间的本地构建只比较基础版本。

## 从官网更新

- 官网按连接限速，安装包分 4 片同时下载。选源时只读 32 KB 确认能下载，不与 GitHub 比快慢。
- 官网返回 429、中途断开或 SHA-256 不符时不重试，改从 GitHub Release 下载整个文件；设置了镜像时先走镜像。
- 清单验签不过时不采用，改用 GitHub。
- 官网的访问日志记录 IP 地址。

## GitHub 镜像加速

「设置 → 更新」可选择一个常用的国内镜像，或填写自定义地址。只作用于 GitHub 源，默认直连。Web 版不提供此项。

内置列表是 `packages/core/src/github-mirror.ts` 的 `GITHUB_MIRRORS`。收录前在国内网络直连实测，以下几项都要通过：

- 能取到产物仓库的 `version.signed.json`，内容与原文一致。
- 能下载产物仓库与 GitHub Release 的安装包，SHA-256 一致。
- 支持分片下载，或在不支持时返回完整文件。

设置里保存的是地址，移除内置项后，已选它的用户按自定义地址继续使用。

- 镜像需要支持 `<镜像地址>/https://raw.githubusercontent.com/…` 这种写法。
- 自定义地址只接受 `https`，不能带用户名、密码、查询串或片段。
- 更新清单与安装包经过镜像。GitHub API、`SHA256SUMS.txt` 与预设始终直连。

镜像由第三方运营，应用不信任它返回的内容：

| 内容 | 检查 | 不通过时 |
|---|---|---|
| 清单 | 用内置公钥验签，渠道与查询一致 | 直连读取 `version.json` |
| 清单版本 | 高于当前版本才采用，避免镜像返回旧清单 | 直连再查一次；直连失败时查官网，仍没有更新的版本则按无更新处理 |
| 安装包 | SHA-256 与已验签或直连取得的清单一致 | 从 GitHub 重新下载整个文件 |

没有内置公钥时，清单直连，只有安装包经过镜像。

## 预设更新

预设由 `dawn-tick-presets` 仓库独立发布，不跟随应用版本。

- 预设包含学校作息、教务系统配置与年度放假安排。放假安排按年份替换内置数据，没有收录的年份沿用内置数据。
- 开启「自动检查版本更新」时，启动 1 分钟后检查预设，之后每天一次，失败时按[应用更新](#应用更新)的规则重试；有新版直接下载，不弹提示。也可以手动点「检查预设更新」。
- 应用从官网读取，官网没有更新的版本时向 `raw.githubusercontent.com` 确认；官网失败时改用 GitHub，再失败时用 GitHub API。下载源选 GitHub 时不访问官网。
- 校验哈希后保存到本机，下次启动生效。校验失败时继续使用当前预设。
- 应用内置一份预设供离线使用，更新方法见[预设同步](../../tools/presets/README.md)。
