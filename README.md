<p align="center">
  <img src="assets/brand/app-icon.svg" width="112" height="112" alt="晓刻图标">
</p>

<h1 align="center">晓刻 DawnTick</h1>

<p align="center">中文 · <a href="README.en.md">English</a> · <a href="https://www.muyangplus.top/projects/dawn-tick/">项目主页</a></p>

<p align="center">课表与日程提醒工具。课表导入一次，多端同步，课前准时提醒，桌面与主屏小组件随时看。</p>

<p align="center">
  <a href="https://github.com/muyangplus/dawn-tick/releases/latest"><img alt="正式版" src="https://img.shields.io/github/v/release/muyangplus/dawn-tick?label=%E6%AD%A3%E5%BC%8F%E7%89%88&color=FF6B4A"></a>
  <a href="https://github.com/muyangplus/dawn-tick/releases"><img alt="下载量" src="https://img.shields.io/github/downloads/muyangplus/dawn-tick/total?label=%E4%B8%8B%E8%BD%BD%E9%87%8F"></a>
  <img alt="平台" src="https://img.shields.io/badge/%E5%B9%B3%E5%8F%B0-Windows%20%7C%20Android%20%7C%20Web-6C5CE7">
  <a href="https://github.com/muyangplus/dawn-tick/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/muyangplus/dawn-tick/ci.yml?branch=dev&label=CI"></a>
  <a href="LICENSE"><img alt="许可证" src="https://img.shields.io/github/license/muyangplus/dawn-tick?label=%E8%AE%B8%E5%8F%AF%E8%AF%81"></a>
</p>

本地优先，没有账号和服务端，数据保存在自己的设备上。

## 功能

- **课表**：周视图与日视图、拖拽调课、停课与假期、叠加另一张课表
- **导入**：ICS、CSV、Excel、教务页面与截图识别
- **日程**：作业、考试、实验与日程，一句话添加、月历、订阅日历
- **提醒**：课前与多次提醒、每晚预告、勿扰时段，Android 可在上课时自动静音
- **AI**：识别课表与考试、生成日程，用对话查询和修改课表，需自备服务与密钥
- **桌面组件**：Windows 悬浮窗与五个 Android 小组件
- **数据**：自动备份、导出导入、WebDAV 与局域网同步

## 截图

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/week-dark.png">
    <img src="docs/images/week-light.png" width="820" alt="电脑周课表">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-week-dark.png">
    <img src="docs/images/phone-week-light.png" width="240" alt="手机周课表">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-agenda-dark.png">
    <img src="docs/images/phone-agenda-light.png" width="240" alt="手机当天日程">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/beta-phone-widgets-dark.png">
    <img src="docs/images/beta-phone-widgets-light.png" width="210" alt="Android 小组件">
  </picture>
</p>

依次为电脑周课表、手机周课表、手机日程和 Android 小组件，小组件取自 0.15.0 测试版。图中均为模拟数据。

## 安装

1. 打开[最新正式版](https://github.com/muyangplus/dawn-tick/releases/latest)。
2. 按下表下载对应的文件，文件名以表中内容结尾。
3. 按「安装方式」操作。

| 平台 | 系统要求 | 文件 | 安装方式 |
|---|---|---|---|
| Windows，安装版 | x64 | `windows-x64-setup.exe` | 运行安装程序 |
| Windows，便携版 | x64 | `windows-x64-portable.zip` | 解压到单独的文件夹，运行 `DawnTick.exe` |
| Android，多数手机 | 7.0 及以上，64 位 | `android-arm64.apk` | 在手机上打开文件并安装 |
| Android，旧设备 | 7.0 及以上，32 位 | `android-arm32.apk` | 在手机上打开文件并安装 |
| Web | 浏览器 | `web.zip` | 解压后部署为静态站点 |

测试版与开发版在[全部发布](https://github.com/muyangplus/dawn-tick/releases)中，安装方法相同，更新更频繁，可能不稳定。后续更新见[应用与界面](docs/product/app.md#更新)。

## 文档

| 目的 | 文档 |
|---|---|
| 了解功能的详细行为 | [功能行为](docs/product/features.md) |
| 反馈问题或提建议 | [反馈问题](CONTRIBUTING.md#反馈问题) |
| 搭建环境、启动与构建 | [开发环境](docs/development/setup.md) |
| 提交代码 | [贡献指南](CONTRIBUTING.md) |
| 报告安全问题 | [安全策略](SECURITY.md) |
| 查看版本变化 | [变更日志](CHANGELOG.md) |
| 查找其他文档 | [文档索引](docs/README.md) |

## 相关仓库

| 仓库 | 职责 |
|---|---|
| `dawn-tick`（本仓库） | 应用代码、文档与发布，接收应用的问题与建议 |
| [`dawn-tick-presets`](https://github.com/muyangplus/dawn-tick-presets) | 学校作息、教务系统、放假安排与页面解析器，接收学校适配 |
| [`dawn-tick-assets`](https://github.com/muyangplus/dawn-tick-assets) | 供应用内更新下载的安装包，由发布脚本生成，不接收改动 |

## 许可证

[Apache-2.0](LICENSE)。依赖的许可证见[第三方许可证](THIRD-PARTY-LICENSES.md)。

用着顺手的话，欢迎点个 Star。
