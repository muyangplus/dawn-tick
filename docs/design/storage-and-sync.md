# 存储与同步

说明数据存放位置、日志、备份恢复、导入导出，以及 WebDAV 与局域网同步。

## 数据位置

| 环境 | 默认位置 |
|---|---|
| Windows 安装版 | `%APPDATA%\com.dawntick.app` |
| Windows 便携版 | 程序所在目录 |
| Android、Web | 应用或浏览器的私有存储，不能更改 |

Windows 数据目录包含数据库、日志与 `backups/`。WebView2 的用户数据固定在 `%LOCALAPPDATA%\com.dawntick.app\EBWebView`。

默认位置不可写时，依次改用 `%LOCALAPPDATA%\com.dawntick.app` 和 `%TEMP%\DawnTick`。

### 修改 Windows 存储位置

1. 用户在设置页填写新位置，重启后生效。留空表示默认位置，相对路径以程序目录为准。
2. 新位置已有数据库时，保存前询问使用已有数据还是用当前数据替换。
3. 重启后、打开数据库前搬移数据，成功后才更新 `storage.json`。
4. 失败时留在原位置并提示原因。

被替换的数据库保留为 `dawn-tick.db.pre-restore-<时间>`。

## 数据库日志模式

| 设置 | 行为 |
|---|---|
| `auto` | 便携版关闭 WAL，安装版与 Android 开启 |
| `on` | 使用 WAL，产生 `-wal` 与 `-shm` 文件 |
| `off` | 使用 DELETE 模式，数据库保持单个文件 |

Web 没有这项设置。

## 应用日志

- Windows 写入数据目录的 `dawn-tick.log`，Android 原生层写入 `filesDir/diag/native.log`。
- 每行格式为 `YYYY-MM-DD HH:MM:SS.mmm ±HH:MM [level] scope: 消息`。
- dev 渠道默认级别为 trace，其他渠道为 info。
- 日志不含密码、令牌、配对码、Cookie 与带查询串的完整地址。
- 「复制诊断信息」由 `apps/web/src/lib/diagnostics-info.ts` 生成，包含版本、系统、存储与最近 10 条错误和警告，不含课表内容。链接只留主机，用户目录写成 `~`。

级别与范围的使用规则见[写作规范](../development/writing.md#日志)。

## 备份与恢复

### 快照

| 平台 | 方式 |
|---|---|
| Windows | 用 `VACUUM INTO` 把整个数据库写到 `backups/` |
| Android、Web | 把 JSON 写进 `app_meta`，键为 `backup:<毫秒时间戳>` |

- 可设为启动时和每天自动执行，也可手动执行。启动备份在同一分钟内不重复。
- 默认保留 10 份，可设 1–100 份，超出时删除最旧的。
- 快照不加密。

### 恢复

- 恢复快照、WebDAV 下载和「清空后导入」之前，先备份当前数据。备份失败时中止操作。
- Windows 把恢复请求写入 `pending-restore.json`，下次启动时在打开数据库之前替换。
- Android 与 Web 当场恢复，不需要重启。

### 损坏处理

Windows 每次启动时在打开数据库之前运行 `quick_check`。发现损坏时：

1. 把损坏的文件保留为 `dawn-tick.db.corrupt-<时间>`。
2. 用最近一份通过检查的快照恢复。
3. 没有可用快照时新建空库。
4. 把结果写入日志并在界面提示。

Android 与 Web 不做启动自检，打开数据库报损坏时提示用户导入备份。

Windows 应用无法启动时，可以离线检查或恢复：

```bash
node tools/repair/repair-db.mjs --dir=<数据目录> --dry-run         # 只检查
node tools/repair/repair-db.mjs --dir=<数据目录>                   # 立即恢复
node tools/repair/repair-db.mjs --dir=<数据目录> --stage=<快照名>  # 下次启动时恢复
```

## 导出与导入

### 格式

| 格式 | 内容 |
|---|---|
| JSON | 备份对象，`format` 为 `dawn-tick-backup`，`version` 见 `packages/core/src/backup.ts` 的 `BACKUP_VERSION` |
| Base64 文本 | 同一份 JSON 的编码，可直接粘贴 |
| ZIP 整包 | `backup.json`，可附带预设与日志 |

三种格式都可用口令加密，采用 AES-GCM 256 与 PBKDF2-SHA256（200000 次）。导入时自动识别加密文件并询问口令。

可选模块有学期与节次、课程与排课、日程与待办、提醒、设置。以下内容不导出：

- WebDAV 密码与 AI 密钥；
- 外部服务（MCP）的配置、访问令牌与环境变量；
- 外部 AI 访问的开关、端口与令牌；
- AI 助手的对话；
- 局域网配对信息；
- 设备标识、同步游标与 `schema_version`；
- 日志模式、开机自启、启动时隐藏与全局快捷键；
- 写入系统日历的开关、订阅的日历及其条目；
- 课表背景图、叠加课表的选择与对比空闲时间用的同学课表；
- 已下载的更新。

### 冲突处理

| 方式 | 行为 |
|---|---|
| `skip` | 保留本机已有数据 |
| `overwrite` | 用导入的数据覆盖 |
| `clear` | 清空所选模块后导入 |
| `merge` | 按 `updated_at` 保留较新的一方 |

- 逐行校验字段与外键，包括日期、时刻与时区是否有效。无效行跳过并给出警告，不中断整体导入。学期的时区或开学日期无效时改正后导入，避免连带丢掉其下课程。
- 设置值只接受字符串，其他类型忽略。
- `merge` 与 `skip` 保留来源的 `updated_at`，`overwrite` 与 `clear` 写入导入时刻。
- 清空学期时必须同时清空课程。清空课程但保留条目时，相关的调课与停课记录一并删除。
- 来源与本机的当前学期不同时，由用户选择保留哪个；局域网同步保留本机的，快照恢复以快照为准。
- 备份版本高于应用支持的版本时拒绝导入。

所有跨设备数据都经 `importBackup` 写入，包括文件导入、WebDAV、局域网与快照恢复。

### 分享文件

分享文件只含当前学期的学期信息、节次、课程与排课，`format` 为 `dawn-tick-share`，`version` 为 1。结构定义见 `packages/core/src/share.ts`。

- 不含用户、日程、停课调课、提醒与设置，课程备注清空。
- 导入时所有 `id` 换新，生成一个非当前学期。与已有学期重名时加「（分享）」后缀。
- 重复导入得到多个学期，不覆盖已有数据。
- 引用不到的课程或学期被跳过并给出警告。

## WebDAV 同步

把数据库快照、设置与预设打包成一个 zip 上传。

- 固定文件名为 `DawnTick-backup.zip`。开启「远端保留历史多份」时另存带时间戳的文件，固定文件照常更新。
- 自动同步可设为启动时与每天执行，只上传，不自动下载。
- 上传前比较远端的 `Last-Modified` 与上次记录。远端更新时提示用户下载，否则上传。
- 远端返回 404 以外的错误时不上传。
- 下载时可选合并、恢复全部，或只应用设置与预设。
- 合并用 `merge` 处理学期、课程、条目与提醒，同一条取修改时间较晚的一份，保留本机的当前学期。设置没有逐项修改时间，不参与合并。
- 删除也按修改时间比较：另一台设备删除后，本机随之删除；本机在删除之后又改过的保留，随它一起删除的排课、步骤与提醒也保留。
- 合并后本机已含远端的内容，下次自动同步把合并结果上传。

Windows 通过 Tauri HTTP 插件、Android 通过 Capacitor 原生 HTTP 发请求。Web 使用浏览器 `fetch`，需要服务端允许跨域。

## 凭据

WebDAV 密码、AI 密钥，以及外部服务的令牌与环境变量由 `apps/web/src/lib/credentials.ts` 统一保存。

| 平台 | 加密方式 |
|---|---|
| Windows | DPAPI，绑定当前 Windows 用户 |
| Android | Android Keystore 中的 AES-256-GCM 密钥 |
| Web | 无法加密，界面会提示 |

已保存的密码与令牌不回显，12 位及以上的只显示末 4 位供辨认；外部服务的环境变量只显示名称。

密文以 `enc:v1:` 开头，换设备或重装后无法解密，需要重新填写。

## 局域网同步

一台设备开启配对，另一台扫码或粘贴配对信息后连接，按课表、待办与设置三个范围拉取或推送。Web 版不支持。

已配对的设备可以改名。新名称只在本机显示，识别设备仍用对方原来的名称与设备标识。

协议、安全边界与错误码见[局域网同步契约](../../apps/mobile/docs/lan-sync.contract.md)。
