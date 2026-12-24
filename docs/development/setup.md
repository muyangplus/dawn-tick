# 开发环境

说明如何准备环境、启动应用，以及构建各平台产物。

## 环境要求

| 组件 | 版本 | 用途 |
|---|---|---|
| Node | 24 及以上 | 运行脚本与测试 |
| pnpm | 见 `package.json` 的 `packageManager` | 依赖管理 |
| Python | 3.13 及以上，需要 `pyyaml` | 数据模型与工作流校验 |
| Rust | stable，Windows 需要 MSVC 工具链 | Windows 应用 |
| JDK | 21 | Android |
| Android SDK | `platforms;android-36`、`build-tools;35.0.0`、`platform-tools` | Android |

只开发界面或业务逻辑时，Node 与 pnpm 就够了。

`tools/setup/` 提供 Windows 上的安装脚本，包括 Rust、JDK、Android SDK 与镜像配置。Android 构建需要设置 `JAVA_HOME` 和 `ANDROID_HOME`。

## 启动

```bash
pnpm install
pnpm -C apps/web dev --host 127.0.0.1
```

大部分功能可以在浏览器中开发。悬浮窗、系统通知、局域网同步等原生功能需要在对应平台运行。

## 构建

### Web

```bash
pnpm -C apps/web build
```

产物在 `apps/web/dist`。

### Windows

```bash
powershell -File tools/build-local.ps1
```

默认构建 dev 渠道的便携包，产物在 `out-local/`。

| 参数 | 取值 |
|---|---|
| `-Channel` | `dev`、`beta`、`release` |
| `-Artefact` | `zip`、`nsis` |

不要把 `cargo build` 的产物当作交付件。它会加载开发服务器地址，运行后显示「localhost 拒绝连接」。打包脚本会检查可执行文件是否包含前端资源。

只检查 Rust 代码：

```bash
cargo check --all-targets --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

在 Linux 上检查 Windows 专用代码，需要先安装 `gcc-mingw-w64-x86-64`：

```bash
rustup target add x86_64-pc-windows-gnu
cargo check --target x86_64-pc-windows-gnu --all-targets --manifest-path apps/desktop/src-tauri/Cargo.toml
```

### Android

```bash
pnpm -C apps/web build
pnpm -C apps/mobile exec cap sync android
cd apps/mobile/android
sh ./gradlew assembleDebug        # Windows 使用 gradlew.bat
```

只编译 Kotlin 可运行 `gradlew :app:compileDebugKotlin`。构建签名包使用 `pnpm android:dev` 或 `pnpm android:release`，签名材料见[发布流程](../release/process.md#android-签名)。

## 构建变量

| 变量 | 作用 |
|---|---|
| `DT_CHANNEL` | 渠道，默认 `dev` |
| `DT_VERSION` | 覆盖构建版本号 |
| `DT_VERSION_CODE` | 覆盖 Android `versionCode` |
| `ANDROID_KEYSTORE_PATH`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD` | Android 签名 |

## 目录

| 路径 | 内容 |
|---|---|
| `apps/`、`packages/` | 应用与业务代码，见[架构](../design/architecture.md) |
| `assets/brand` | 图标源文件，用 `node tools/design/render-icons.mjs` 生成各平台位图 |
| `tools/setup` | 环境安装脚本 |
| `tools/verify`、`tools/schema-check`、`tools/design` | 检查脚本 |
| `tools/release` | 版本、发布与分发脚本 |
| `tools/presets`、`tools/schools` | 内置预设与学校目录的生成脚本 |
| `tools/repair`、`tools/backup` | 数据库修复与离线导出 |
| `keys/`、`out-local/` | 本地签名材料与打包产物，不提交 |
