<p align="center">
  <img src="assets/brand/app-icon.svg" width="112" height="112" alt="晓刻图标">
</p>

<h1 align="center">晓刻 DawnTick</h1>

<p align="center">中文 · <a href="README.en.md">English</a></p>

<p align="center">课表与日程提醒工具。课表导入一次，多端同步，课前准时提醒，桌面与主屏小组件随时看。</p>

<p align="center">
  <a href="https://github.com/muyangplus/dawn-tick/releases/latest"><img alt="正式版" src="https://img.shields.io/github/v/release/muyangplus/dawn-tick?label=%E6%AD%A3%E5%BC%8F%E7%89%88&color=FF6B4A"></a>
  <a href="https://github.com/muyangplus/dawn-tick/releases"><img alt="测试版" src="https://img.shields.io/github/v/release/muyangplus/dawn-tick?include_prereleases&label=%E6%B5%8B%E8%AF%95%E7%89%88&color=6C5CE7"></a>
  <a href="https://github.com/muyangplus/dawn-tick/releases/tag/dev-latest"><img alt="开发版" src="https://img.shields.io/badge/%E5%BC%80%E5%8F%91%E7%89%88-dev--latest-8B7CF0"></a>
  <a href="https://github.com/muyangplus/dawn-tick/releases"><img alt="下载量" src="https://img.shields.io/github/downloads/muyangplus/dawn-tick/total?label=%E4%B8%8B%E8%BD%BD"></a>
</p>
<p align="center">
  <a href="https://github.com/muyangplus/dawn-tick/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/muyangplus/dawn-tick/ci.yml?branch=dev&label=CI"></a>
  <a href="https://github.com/muyangplus/dawn-tick/actions/workflows/publish.yml"><img alt="发布" src="https://img.shields.io/github/actions/workflow/status/muyangplus/dawn-tick/publish.yml?label=%E5%8F%91%E5%B8%83"></a>
  <a href="LICENSE"><img alt="许可证" src="https://img.shields.io/github/license/muyangplus/dawn-tick?label=%E8%AE%B8%E5%8F%AF%E8%AF%81"></a>
  <a href="https://github.com/muyangplus/dawn-tick/commits/dev"><img alt="最近提交" src="https://img.shields.io/github/last-commit/muyangplus/dawn-tick/dev?label=%E6%9C%80%E8%BF%91%E6%8F%90%E4%BA%A4"></a>
</p>
<p align="center">
  <img alt="Windows" src="https://img.shields.io/badge/Windows-x64-0078D4?logo=windows&logoColor=white">
  <img alt="Android" src="https://img.shields.io/badge/Android-7.0%2B-3DDC84?logo=android&logoColor=white">
  <img alt="Web" src="https://img.shields.io/badge/Web-%E6%B5%8F%E8%A7%88%E5%99%A8-FF6B4A?logo=googlechrome&logoColor=white">
</p>
<p align="center">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white">
  <img alt="React" src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black">
  <img alt="Vite" src="https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white">
  <img alt="Tailwind CSS" src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white">
  <img alt="Tauri" src="https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white">
  <img alt="Rust" src="https://img.shields.io/badge/Rust-stable-000000?logo=rust&logoColor=white">
  <img alt="Capacitor" src="https://img.shields.io/badge/Capacitor-8-119EFF?logo=capacitor&logoColor=white">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-%E6%9C%AC%E5%9C%B0%E4%BC%98%E5%85%88-003B57?logo=sqlite&logoColor=white">
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-%E2%89%A524-5FA04E?logo=nodedotjs&logoColor=white">
  <img alt="pnpm" src="https://img.shields.io/badge/pnpm-12-F69220?logo=pnpm&logoColor=white">
</p>

本地优先，没有账号和服务端，数据保存在自己的设备上。

## 下载

| 平台 | 获取方式 |
|---|---|
| Windows x64 | [最新正式版](https://github.com/muyangplus/dawn-tick/releases/latest)：`setup.exe` 为安装版，`portable.zip` 为便携版 |
| Android 7.0 及以上 | [最新正式版](https://github.com/muyangplus/dawn-tick/releases/latest)：多数手机选 `arm64`，32 位旧设备选 `arm32` |
| Web | 下载 `web.zip` 后自行部署为静态站点 |

测试版与开发版在[全部发布](https://github.com/muyangplus/dawn-tick/releases)中，更新更频繁，可能不稳定。

## 功能

- **课表**：周视图与日视图、拖拽调课、停课与假期、叠加另一张课表
- **导入**：ICS、CSV、Excel、教务页面与截图识别
- **日程**：作业、考试、实验与日程，一句话添加、月历、订阅日历
- **提醒**：课前与多次提醒、每晚预告、勿扰时段，Android 可在上课时自动静音
- **AI**：识别课表与考试、生成日程，用对话查询和修改课表，需自备服务与密钥
- **桌面组件**：Windows 悬浮窗与五个 Android 小组件
- **数据**：自动备份、导出导入、WebDAV 与局域网同步

详细行为见[功能行为](docs/product/features.md)。

## 开发

需要 Node 24 及以上和 pnpm。

```bash
pnpm install
pnpm -C apps/web dev --host 127.0.0.1
```

Windows 与 Android 的构建方法见[开发环境](docs/development/setup.md)。

## 文档

| 目的 | 文档 |
|---|---|
| 查找全部文档 | [文档索引](docs/README.md) |
| 反馈问题或提建议 | [反馈问题](CONTRIBUTING.md#反馈问题) |
| 参与开发 | [贡献指南](CONTRIBUTING.md) |
| 报告安全问题 | [安全策略](SECURITY.md) |
| 查看版本变化 | [变更日志](CHANGELOG.md) |

学校作息、教务系统与页面解析器在独立仓库 [`dawn-tick-presets`](https://github.com/muyangplus/dawn-tick-presets) 维护。想让学校得到支持，请到那里提交。

## 许可证

[Apache-2.0](LICENSE)。依赖的许可证见[第三方许可证](THIRD-PARTY-LICENSES.md)。
