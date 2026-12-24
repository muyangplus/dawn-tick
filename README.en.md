<p align="center">
  <img src="assets/brand/app-icon.svg" width="112" height="112" alt="DawnTick icon">
</p>

<h1 align="center">DawnTick 晓刻</h1>

<p align="center"><a href="README.md">中文</a> · English</p>

<p align="center">A timetable and reminder app. Import your timetable once, sync it across devices, get reminded before class, and check it at a glance from desktop and home screen widgets.</p>

<p align="center">
  <a href="https://github.com/muyangplus/dawn-tick/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/muyangplus/dawn-tick?label=release&color=FF6B4A"></a>
  <a href="https://github.com/muyangplus/dawn-tick/releases"><img alt="Beta" src="https://img.shields.io/github/v/release/muyangplus/dawn-tick?include_prereleases&label=beta&color=6C5CE7"></a>
  <a href="https://github.com/muyangplus/dawn-tick/releases/tag/dev-latest"><img alt="Dev" src="https://img.shields.io/badge/dev-dev--latest-8B7CF0"></a>
  <a href="https://github.com/muyangplus/dawn-tick/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/muyangplus/dawn-tick/total?label=downloads"></a>
</p>
<p align="center">
  <a href="https://github.com/muyangplus/dawn-tick/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/muyangplus/dawn-tick/ci.yml?branch=dev&label=CI"></a>
  <a href="https://github.com/muyangplus/dawn-tick/actions/workflows/publish.yml"><img alt="Publish" src="https://img.shields.io/github/actions/workflow/status/muyangplus/dawn-tick/publish.yml?label=publish"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/muyangplus/dawn-tick?label=license"></a>
  <a href="https://github.com/muyangplus/dawn-tick/commits/dev"><img alt="Last commit" src="https://img.shields.io/github/last-commit/muyangplus/dawn-tick/dev?label=last%20commit"></a>
</p>
<p align="center">
  <img alt="Windows" src="https://img.shields.io/badge/Windows-x64-0078D4?logo=windows&logoColor=white">
  <img alt="Android" src="https://img.shields.io/badge/Android-7.0%2B-3DDC84?logo=android&logoColor=white">
  <img alt="Web" src="https://img.shields.io/badge/Web-browser-FF6B4A?logo=googlechrome&logoColor=white">
</p>
<p align="center">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white">
  <img alt="React" src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black">
  <img alt="Vite" src="https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white">
  <img alt="Tailwind CSS" src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white">
  <img alt="Tauri" src="https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white">
  <img alt="Rust" src="https://img.shields.io/badge/Rust-stable-000000?logo=rust&logoColor=white">
  <img alt="Capacitor" src="https://img.shields.io/badge/Capacitor-8-119EFF?logo=capacitor&logoColor=white">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-local--first-003B57?logo=sqlite&logoColor=white">
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-%E2%89%A524-5FA04E?logo=nodedotjs&logoColor=white">
  <img alt="pnpm" src="https://img.shields.io/badge/pnpm-12-F69220?logo=pnpm&logoColor=white">
</p>

Local-first: there is no account and no server, and your data stays on your own devices.

The app interface is currently in Chinese only. The English pages quote interface labels in Chinese with a translation next to them.

## Download

| Platform | How to get it |
|---|---|
| Windows x64 | [Latest release](https://github.com/muyangplus/dawn-tick/releases/latest): `setup.exe` is the installer, `portable.zip` is the portable version |
| Android 7.0 or later | [Latest release](https://github.com/muyangplus/dawn-tick/releases/latest): choose `arm64` for most phones, or `arm32` for older 32-bit devices |
| Web | Download `web.zip` and host it yourself as a static site |

Beta and dev builds are listed under [all releases](https://github.com/muyangplus/dawn-tick/releases). They are updated more often and may be unstable.

## Features

- **Timetable**: week and day views, drag to reschedule, cancellations and holidays, overlaying another timetable
- **Import**: ICS, CSV, Excel, academic system pages, and recognition from screenshots
- **Agenda**: homework, exams, labs and events, adding items by typing a sentence, month view, subscribed calendars
- **Reminders**: reminders before class, several reminders per item, a nightly preview, Do Not Disturb hours, and automatic silencing during class on Android
- **AI**: recognize timetables and exams, create agenda items, and query or change your timetable in a chat. You supply your own service and key
- **Widgets**: a floating window on Windows and five home screen widgets on Android
- **Data**: automatic backups, export and import, sync over WebDAV or the local network

See [Features](docs/en/product/features.md) for the detailed behavior.

## Development

You need Node 24 or later and pnpm.

```bash
pnpm install
pnpm -C apps/web dev --host 127.0.0.1
```

For Windows and Android builds, see [Development setup](docs/development/setup.md) (in Chinese).

## Documentation

| Goal | Document |
|---|---|
| Find any document | [Documentation index](docs/en/README.md) |
| Report a problem or suggest a feature | [Reporting a problem](CONTRIBUTING.en.md#reporting-a-problem) |
| Contribute | [Contributing](CONTRIBUTING.en.md) |
| Report a security issue | [Security policy](SECURITY.en.md) |
| See what changed in each version | [Changelog](CHANGELOG.md) (in Chinese) |

School period times, academic system settings and page parsers are maintained in a separate repository, [`dawn-tick-presets`](https://github.com/muyangplus/dawn-tick-presets). To get your school supported, contribute there.

## License

[Apache-2.0](LICENSE). For the licenses of dependencies, see [third-party licenses](THIRD-PARTY-LICENSES.md).
