# 局域网同步契约

规定局域网同步在界面层（TypeScript）、Windows（Rust）与 Android（Kotlin）之间的协议。三端手写同一份约定，改动协议时先改这里。

- 一台设备开启配对，另一台扫码、粘贴配对信息或手动填写后连接，再按课表、待办、设置三个范围拉取或推送。
- 协议版本 `schemaVersion` 为 **1**。
- 不支持 mDNS、云端中转、后台常驻服务、多设备同时导入与账号登录。

## 1. 角色与平台

| 平台 | 开启配对（服务端） | 连接对方（客户端） | 自动发现 | 相机扫码 |
|---|---|---|---|---|
| Windows | 支持 | 支持 | 支持 | — |
| Android | 支持 | 支持 | 支持 | 支持 |
| Web | — | — | — | — |

- 原生层只负责传输：监听、解析 HTTP、检查来源、限制大小、排队、超时、广播与扫描。
- 配对码与令牌的校验、数据导入导出、预览、自动同步与持久化都在界面层，原生层不读数据库，也不解释业务数据。
- 服务端拒绝带 `Origin` 的请求，所以浏览器不能作为客户端。

原生实现：

| 平台 | 位置 |
|---|---|
| Windows | `apps/desktop/src-tauri/src/lan_sync.rs`、`lan_discovery.rs`、`lan_network.rs`、`lan_http.rs` |
| Android | `apps/mobile/android/app/src/main/java/com/dawntick/app/lan/` |

## 2. 地址与端口

- HTTP 服务绑定通配地址，端口由系统分配。对外展示与广播的是选中网卡的局域网 IPv4，这样切换网卡时不会因绑定失败而无法开启。
- 安全不依赖绑定地址：每个请求都检查来源，只接受局域网地址，否则返回 403。Windows 的发布构建也拒绝本机回环来源。
- 客户端只接受局域网 IPv4，拒绝公网地址与域名。可接受的写法见 [4.1](#41-配对信息的格式)。

### 选择网卡

`lan_network_list()` 与 `LanSync.networks()` 返回候选 `{name, address, isLan, kind, preferred}`。`kind` 按网卡名推断，取 `wifi`、`ethernet`、`vpn` 或 `other`。三端按同一规则排序：

1. 局域网地址在前。
2. 有线与无线在前，其他网卡次之，VPN 在最后。
3. 网段依次为 `192.168.*`、`10.*`、`172.16–31.*`、`100.64/10`、`169.254/16`。
4. 地址数值从小到大。

选中的地址存入 `localStorage` 的 `dt.lan.host`，下次优先使用。监听期间切换网络会用新地址自动重启服务。

### 网络状态

Android 的 `networks()` 另外返回 `status`，Windows 没有，界面层按 `null` 处理：

| 字段 | 含义 |
|---|---|
| `wifi`、`ethernet`、`mobile`、`vpn` | 当前存在的网络类型。遍历全部网络，不只看默认网络 |
| `ipv4Count` | 候选数量 |
| `interfaceSummary` | 一行网卡摘要：名称、是否启用、是否虚拟、地址数量 |

- 只需要 `ACCESS_NETWORK_STATE`，没有运行时权限。
- 读取失败时四个布尔值都为 `false`，原因写入 `native.log` 的 `sync` 范围。
- 没有候选时，把全部网卡（含 IPv6 与回环）写入日志，界面按 `status` 说明原因并提供「复制诊断信息」。读取失败与没有网络分开提示。

### 开启服务

- `host` 只决定展示与广播的地址。未传或已不在本机网卡上时，使用排序第一的候选。
- `deviceId` 是本机的稳定标识，见 [3.3](#33-设备标识)。
- Android 原生层与界面层各有 10 秒超时。失败时返回原始原因，界面提供「重试」。

## 3. 自动发现

使用 UDP 端口 **8766**。

### 3.1 广播

开启配对后，原生层每 800 毫秒广播一次，停止配对时停止。内容是 UTF-8 JSON：

```json
{
  "kind": "dawn-tick-lan-discover",
  "schemaVersion": 1,
  "name": "书房电脑",
  "host": "192.168.1.5",
  "port": 8765,
  "deviceId": "123e4567-e89b-42d3-a456-426614174000"
}
```

| 字段 | 规则 |
|---|---|
| `kind`、`schemaVersion` | 必须完全匹配，否则丢弃整包 |
| `name` | 设备名，1–48 个字符。Windows 取计算机名，Android 取机型 |
| `host`、`port` | HTTP 服务的地址与端口 |
| `deviceId` | 可选，1–64 位 `[A-Za-z0-9._:-]`。不合法时只丢弃这个字段 |

- 目标是选中地址所在网段的广播地址，并同时发往 `255.255.255.255` 与 `127.0.0.1`。
- **广播不含配对码、令牌、范围或业务数据。** 发现只用来填写地址，仍需输入对方显示的配对码。

### 3.2 扫描

- 点「扫描局域网」后收集 1.5 秒，最多返回 32 台，按设备名排序。
- 优先按 `deviceId` 去重，没有时按 `host:port`。过滤本机地址。
- 10 秒内没有再次广播的设备视为过期。
- Windows 把选中地址传给 `lan_discovery_scan`，只保留同一网段的结果。

### 3.3 设备标识

- 首次需要时用 `crypto.randomUUID()` 生成，存入 `localStorage` 的 `dt.lan.deviceId`。存储不可用时只在本次运行中有效。
- 更换地址、网络或重启应用都不改变，重装或清除数据后重新生成。
- 对方的标识取自二维码或广播。都没有时先用临时的 `peer-*`，之后发现真实标识再替换。

## 4. 配对与令牌

### 流程

1. 服务端生成 6 位配对码，5 分钟内有效，配对成功后立即作废。
2. 客户端先请求 `/ping`（3 秒超时），不可达时提示检查网络，不再继续。
3. 客户端向 `/pair` 提交配对码（8 秒超时），取得 180 天有效的令牌。
4. 之后的请求用 `Authorization: Bearer <令牌>`。

服务端可以保存多台设备的令牌。添加新设备时重新生成配对码。

### 更换与吊销

- `/pair/refresh` 换取新令牌，并把有效期重新计为 180 天。
- 旧令牌保留到新令牌第一次使用为止。响应丢失时，客户端用旧令牌再换一次即可，未送达的新令牌随之作废。
- `/pair/revoke` 删除这台设备的整条记录，新旧令牌都立即失效。

### 存储

| 位置 | 键 | 内容 |
|---|---|---|
| 服务端 | `app_meta` 的 `lan_trusted_tokens_v1` | `{ tokenHash, previousHash?, name, createdAt, lastUsedAt, expiresAt }[]` |
| 客户端 | `app_meta` 的 `lan_pairings_v1` | `{ id, deviceId, name, discoveryName, host, port, token, pairedAt, lastSeen, lastSyncAt }[]` |

- **服务端只保存令牌的 SHA-256 哈希。** 明文只在 `/pair` 与 `/pair/refresh` 的响应中出现一次。
- `previousHash` 是上文保留的旧令牌哈希，没有时省略。
- 客户端的 `host` 与 `port` 是最近一次已知地址，变化时原地更新。同一 `deviceId` 只保留一条。

### 4.1 配对信息的格式

二维码与「复制配对信息」使用同一个链接：

```
dawn-tick://pair?schema=1&host=192.168.1.23&port=8765&code=123456&name=PC&deviceId=123e4567-e89b-42d3-a456-426614174000
```

`name` 只用于显示，最多 48 个字符。`name` 与 `deviceId` 都可以省略。

`parsePairPayload` 接受以下写法：

- 上面的链接，以及 `dawn-tick:pair?…` 与 `http(s)://<地址>:<端口>/pair?…`；
- `192.168.1.23:8765 123456`；
- `192.168.1.23:8765#123456`；
- 以上内容整段经过 URL 编码的文本。

地址必须是局域网 IPv4，端口为 1–65535，配对码为 6 位数字。

### 4.2 二维码与扫码

- 二维码在本机生成（`apps/web/src/lan-sync-qr.ts`）：字节模式，纠错级别 M，版本 1–10，最多 213 字节。超出时提示改用复制。
- 二维码下方同时显示地址与配对码，供手动输入。
- Android 扫码使用第三方插件，依赖与权限见[插件契约](plugins.contract.md#71-相机扫码依赖与权限)。扫到第一条后立即停止，取消时返回空。
- 主界面的「扫一扫」识别到配对链接时，打开「设置 → 局域网同步」并自动配对；其他内容显示在结果面板中。

## 5. HTTP 接口

请求与响应都是 UTF-8 JSON。

| 方法 | 路径 | 鉴权 | 作用 |
|---|---|---|---|
| `GET` | `/ping` | 无 | 确认对方是晓刻 |
| `POST` | `/pair` | 配对码 | 换取令牌 |
| `POST` | `/pair/refresh` | 令牌 | 更换令牌，也用于检查是否在线 |
| `POST` | `/pair/revoke` | 令牌 | 吊销令牌 |
| `GET` | `/export?scope=…` | 令牌 | 导出所选范围，预览也用它 |
| `POST` | `/import?scope=…&mode=merge\|overwrite` | 令牌 | 导入 |

- `scope` 取 `timetable`、`todos`、`settings`，用逗号分隔。忽略未知值，没有有效范围时返回 400。
- **范围由发起方决定。** 导入时与信封中的 `scope` 取交集。
- `mode` 默认为 `merge`，按 `updated_at` 保留较新的一方；`overwrite` 直接覆盖。规则与 `importBackup` 相同。

### 限制

| 项目 | 上限 | 超出时 |
|---|---|---|
| 请求体 | 5 MB | 413 |
| 响应体 | 20 MB | 500 |
| 同时连接 | 16 | 503 |
| 等待处理的请求 | 32 | 503 |
| 单次读取 | 5 秒 | 408 |
| 读完整个请求 | 15 秒 | 408 |
| 等待界面层处理 | 10 秒 | 504 |
| 同一来源 10 分钟内配对失败 | 10 次 | 429 |

### 检查

- 来源必须是局域网地址，否则返回 403。
- 带 `Origin` 的请求返回 403，包括浏览器的 `OPTIONS` 预检。响应不带 CORS 头。
- `Host` 必须是 IPv4 字面量加本服务的端口，否则返回 403，用于防止 DNS 重绑定。
- 路径不在上表时返回 404，方法不符时返回 405，请求头过大时返回 431，请求不合法时返回 400。
- 响应带 `Cache-Control: no-store` 与 `Connection: close`。

### 错误

```json
{ "error": { "code": "unauthorized", "message": "…" } }
```

`code` 取 `bad_request`、`unauthorized`、`forbidden`、`not_found`、`method_not_allowed`、`payload_too_large`、`too_many_attempts`、`busy`、`timeout` 或 `internal`。

### 5.1 `GET /ping`

返回 `{"ok":true,"app":"dawn-tick","schemaVersion":1}`，不含设备名或业务数据。

### 5.2 `POST /pair`

- 请求：`{"code":"123456","name":"手机","schemaVersion":1}`。`name` 可选，默认为「未知设备」。
- 成功：`{"token":"<32 位十六进制>","expiresAt":1759900000000,"schemaVersion":1}`
- 失败：JSON 不合法时返回 400，配对码格式不对、不匹配或已过期时返回 401。

### 5.3 `POST /pair/refresh`

- 请求：空，或 `{"schemaVersion":1}`。
- 成功：与 `/pair` 相同，令牌为新值。
- 失败：令牌缺失、无效或过期时返回 401。

### 5.4 `POST /pair/revoke`

- 请求：空，或 `{"schemaVersion":1}`。
- 成功：`{"revoked":true,"schemaVersion":1}`
- 失败：401。客户端仍删除本机记录。

### 5.5 `GET /export`

- 成功：[同步信封](#6-同步信封)。
- 失败：缺少范围时返回 400，令牌无效时返回 401。

### 5.6 `POST /import`

- 请求：[同步信封](#6-同步信封)。
- 成功：`{"imported":N,"skipped":N,"removed":N,"warnings":[]}`
- 失败：信封或范围不合法时返回 400，令牌无效时返回 401，体积超限时返回 413。

### 5.7 客户端的请求方式

系统代理会让局域网请求失败，所以客户端不使用 `@tauri-apps/plugin-http`：

| 平台 | 方式 |
|---|---|
| Windows | `lan_http_request`，由 `lan_http.rs` 用 TCP 直连，不读取系统代理 |
| Android | CapacitorHttp |

- 目标只能是 `http://` 加局域网 IPv4，默认超时 15 秒。
- Windows 只接受 `GET`、`POST` 与 `OPTIONS`，超时上限 30 秒，不跟随重定向，不带 Cookie。
- 原生请求失败时，只有 `GET` 改用 `fetch` 再试。`POST` 可能已经送达，直接报错，不重发。

## 6. 同步信封

```json
{
  "kind": "dawn-tick-lan-sync",
  "schemaVersion": 1,
  "generatedAt": 1759900000000,
  "scope": ["timetable", "todos"],
  "backup": {}
}
```

`kind` 与 `schemaVersion` 必须完全匹配，否则返回 400。`backup` 是 `exportBackup` 生成的备份对象，格式见[存储与同步](../../../docs/design/storage-and-sync.md#导出与导入)。

| 范围 | 备份模块 | 数据 |
|---|---|---|
| `timetable` | `semesters`、`courses` | 使用者、学期、节次、课程、排课 |
| `todos` | `events` | 条目 |
| `settings` | `settings` | `BACKUP_META_KEYS` 减去 `LAN_EXCLUDED_KEYS` |

日志、快照、预设、密码与密钥都不进信封，WebDAV 与 AI 的服务配置也不带。

## 7. 拉取与预览

1. 请求 `/export` 取得一份信封，不写入本机。
2. 统计对方将带来的变更数，按课表、待办、设置分别显示。
3. 用户点「合并这些变更」后，把**同一份信封**按 `merge` 写入，避免数量与实际内容不一致。取消则丢弃。

统计规则在 `apps/web/src/lan-sync-preview.ts`：

- 数据行：本机没有这个 `id`，或对方的 `updated_at` 较新时计 1。
- 设置：对方有值且与本机不同的键计 1。
- 预览不检查外键，实际写入数以合并后返回的结果为准。

## 8. 自动同步与重连

### 8.1 自动同步

| 模式 | 触发 |
|---|---|
| `off` | 关闭 |
| `startup` | 每次启动后执行一次 |
| `interval30` | 距上次满 30 分钟时执行 |

- 需要已有可用的配对，并至少勾选一个范围。
- 只拉取并合并，不推送，避免两端反复互传。
- 失败后重试一次，仍失败只记日志，不弹提示。
- 配置存入 `localStorage` 的 `dt.lan.auto.v1`，只含模式、范围与上次运行时间。

### 8.2 重连

客户端对每条配对记录请求 `/pair/refresh`，以此判断是否在线：

| 结果 | 处理 |
|---|---|
| 成功 | 保存新令牌，每 30 秒再检查一次 |
| 无法连接 | 保留记录并标为离线，按 30、60、120、240、300 秒的间隔重试，之后每 5 分钟一次 |
| 401 | 标为已失效并停止自动重试，不自动删除记录 |

- 打开设置页、配对列表变化与网络恢复时立即检查。
- 离线后顺带扫描一次局域网，按 `deviceId` 找到新地址后更新记录。
- 同一条配对同时只发一次检查，新令牌在检查结束前写入。检查期间被移除的记录不再写回。
- 移除设备时先请求 `/pair/revoke`。对方没有响应也删除本机记录，并提示对方可能仍保留授权。

## 9. 原生接口

原生层把通过检查的请求编号排队，界面层每 400 毫秒取一次，处理后写回。

| 动作 | Windows 命令 | Android 插件 `LanSync` |
|---|---|---|
| 列出网卡 | `lan_network_list()` | `networks()` |
| 开启服务 | `lan_sync_start({host?, deviceId?})` | `start({host?, deviceId?})` |
| 停止服务 | `lan_sync_stop()` | `stop()` |
| 取请求 | `lan_sync_poll()` | `poll()` |
| 写回响应 | `lan_sync_respond(id, status, body)` | `respond({id, status, body})` |
| 扫描设备 | `lan_discovery_scan({timeoutMs, host?})` | `scanDiscovery({timeoutMs})` |
| 发出请求 | `lan_http_request({method, url, headers, body, timeoutMs})` | CapacitorHttp |

- 开启服务返回 `{host, port, listening}`。确认已监听后才返回，此时 `listening` 为 `true`。
- 取到的请求为 `{id, method, path, query, authorization, body, receivedAt}`。没有请求时，Windows 返回 `null`，Android 返回空对象。
- 扫描结果为 `{name, host, port, deviceId?}` 的列表，Android 放在 `peers` 中。
- 停止服务可以重复调用。停止或离开页面时同时停止广播与取请求。
- 原生层不校验配对码与令牌，`Authorization` 原样交给界面层。
- 字段统一用 camelCase。Android 的字段类型见[插件契约](plugins.contract.md#7-lansync)。

## 10. 界面层模块

都在 `apps/web/src/`：

| 文件 | 职责 |
|---|---|
| `lan-sync-protocol.ts` | 范围、地址、配对码与令牌的纯函数 |
| `lan-pair-payload.ts`、`lan-sync-qr.ts` | 配对信息的生成、解析与二维码 |
| `lan-sync.ts`、`lan-sync-payload.ts` | 服务端的开启、轮询与请求处理，信封编解码 |
| `lan-trust-store.ts` | 服务端的可信令牌 |
| `lan-sync-client.ts`、`lan-sync-http.ts` | 客户端的配对、拉取与推送，各平台的请求方式 |
| `lan-pairings.ts`、`lan-sync-pairing-store.ts` | 客户端的配对记录 |
| `lan-sync-probe.ts`、`lan-sync-reconnect.ts` | 在线检查与重试间隔 |
| `lan-sync-network.ts`、`lan-sync-discovery.ts` | 网卡选择与设备发现 |
| `lan-sync-preview.ts`、`lan-sync-auto.ts` | 预览统计与自动同步 |

界面在 `apps/web/src/screens/settings/` 的 `lan-sync-*.tsx`，测试为 `apps/web/test/` 的 `lan-*.test.ts`。原生部分由 `cargo test` 覆盖。

## 11. 安全规则

- 传输是明文 HTTP 与 UDP，**只能在可信的局域网中使用**，不要在公共 Wi-Fi 中开启配对。
- 配对码 5 分钟失效，只能使用一次。令牌由 `crypto.getRandomValues` 生成。
- 服务端只保存令牌哈希。客户端的令牌不进备份、日志与界面文字。
- 广播与 `/ping` 不含配对码、令牌与业务数据。
- 二维码与配对链接包含配对码，只在开启配对期间显示。
- 已配对的设备在 180 天内可以访问本机的同步接口，用户可随时在「已配对设备」中移除。
- 每个请求都检查来源、`Host` 与 `Origin`，客户端也只连接局域网地址。

需要真机确认的项目见 [TODO](../../../TODO.md#待验收)。
