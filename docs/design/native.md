# 原生层

说明 Windows 与 Android 工程的职责、启动顺序与模块划分。两者都只提供系统能力，业务规则写在界面层与 core。

## 与界面层的约定

| 平台 | 调用入口 | 名称清单 | 核对方式 |
|---|---|---|---|
| Windows | `apps/web/src/lib/native.ts` | `NATIVE_COMMANDS` | `apps/web/test/native-commands.test.ts` 与 `generate_handler!` 比对 |
| Android | `apps/web/src/lib/plugins.ts` | `PLUGIN_NAMES`、`PLUGIN_METHODS` | `apps/web/test/plugins.test.ts` 与 `@PluginMethod`、契约文档比对 |

参数与返回字段没有编译检查。Android 的字段见 [Android 插件契约](../../apps/mobile/docs/plugins.contract.md)，局域网协议见[局域网同步契约](../../apps/mobile/docs/lan-sync.contract.md)。

## Windows

代码在 `apps/desktop/src-tauri/src`。

### 启动顺序

打开数据库之后不能再替换或搬移文件，所以以下步骤必须按顺序执行：

1. 取得数据目录的实例锁。已有实例时唤回它的窗口并退出。
2. 套用等待中的快照恢复。
3. 清理空快照，检查数据库，损坏时用快照修复。
4. 套用等待中的数据位置变更。
5. 检查数据库与 WebView2 目录能否写入。被拒绝访问时申请管理员权限并重启。
6. 启动 Tauri，执行数据库迁移。
7. 恢复窗口位置，按设置显示或隐藏主窗口，创建托盘。

关闭主窗口只是隐藏到托盘，退出要从托盘菜单操作。

### 模块

| 模块 | 职责 |
|---|---|
| `lib.rs` | 启动顺序、命令注册与迁移列表 |
| `instance.rs`、`instance_lock.rs` | 单实例与交接 |
| `startup.rs`、`elevation.rs`、`autostart.rs` | 启动偏好与自检、管理员权限、开机自启 |
| `storage.rs`、`backup.rs`、`recover.rs` | 数据位置、快照与恢复 |
| `logging.rs`、`copy.rs` | 日志、原生界面的文案 |
| `tray.rs`、`reminder_actions.rs` | 托盘菜单、图标提示与「提醒」子菜单 |
| `window_geometry.rs`、`widget_window.rs`、`import_window.rs` | 主窗口位置、悬浮窗、教务窗口 |
| `global_shortcut.rs`、`shell.rs` | 全局快捷键、打开外部链接与目录 |
| `fs_commands.rs`、`paths.rs` | 写文件与路径校验 |
| `install_kind.rs`、`updater.rs`、`portable_update.rs` | 判断安装版与便携版、安装更新 |
| `secret_store.rs` | 用 DPAPI 加解密密码与密钥 |
| `adapt_upload.rs` | 提交学校适配信息 |
| `mcp_stdio.rs` | 启动外部服务的本机程序 |
| `mcp_access.rs` | 外部 AI 访问的监听与 `--mcp-relay` 转发 |
| `lan_*.rs` | 局域网同步的服务端、客户端、发现与网卡枚举 |

### 安全边界

- 写文件与打开路径的命令只接受允许范围内的路径，由 `fs_commands.rs` 与 `paths.rs` 校验。
- 内容安全策略（CSP）在 `apps/desktop/src-tauri/tauri.conf.json`。界面要直接访问新的域名时，在 `connect-src` 中加入。
- 窗口权限在 `apps/desktop/src-tauri/capabilities/default.json`，只授予主窗口与悬浮窗。教务窗口显示外部网页，没有这些权限。

## Android

代码在 `apps/mobile/android/app/src/main/java/com/dawntick/app`，插件在 `MainActivity.java` 注册。

| 包 | 职责 |
|---|---|
| `reminder/` | 提醒的闹钟、通知、动作与重启后恢复 |
| `session/` | 上课静音与进度通知 |
| `widget/` | 主屏小组件的读取、绘制与刷新 |
| `school/` | 教务窗口 |
| `quick/` | 图标快捷方式与快捷设置 |
| `share/`、`files/` | 分享与接收文件、路径校验 |
| `calendar/` | 写入系统日历 |
| `lan/` | 局域网同步的服务端与发现 |
| `ai/` | 流式网络请求 |
| `adapt/` | 提交学校适配信息 |
| `install/` | 校验与安装更新 |
| `secret/` | 用 Android Keystore 加解密密码与密钥 |
| `system/`、`diag/` | 系统设置跳转、原生日志 |

- 小组件与提醒在界面未运行时也会执行。它们只读取界面层事先写好的数据，不直接修改课表数据库。
- 小组件里的勾选和通知动作先存在原生侧，界面启动后取回并写入。
- 文案放在 `strings.xml`，日志经 `NativeLog` 写入。
