<p align="center">
  <img src="assets/brand/app-icon.svg" width="112" height="112" alt="DawnTick icon">
</p>

<h1 align="center">DawnTick 晓刻</h1>

<p align="center"><a href="README.md">中文</a> · English · <a href="https://www.muyangplus.top/projects/dawn-tick/">Project page (Chinese)</a></p>

<p align="center">A timetable and reminder app. Import your timetable once, sync it across devices, get reminded before class, and check it at a glance from desktop and home screen widgets.</p>

<p align="center">
  <a href="https://github.com/muyangplus/dawn-tick/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/muyangplus/dawn-tick?label=release&color=FF6B4A"></a>
  <a href="https://github.com/muyangplus/dawn-tick/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/muyangplus/dawn-tick/total?label=downloads"></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platforms-Windows%20%7C%20Android%20%7C%20Web-6C5CE7">
  <a href="https://github.com/muyangplus/dawn-tick/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/muyangplus/dawn-tick/ci.yml?branch=dev&label=CI"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/muyangplus/dawn-tick?label=license"></a>
</p>

Local-first: there is no account, and your data stays on your own devices.

The app interface is currently in Chinese only. The English pages quote interface labels in Chinese with a translation next to them.

## Features

- **Timetable**: week and day views, drag to reschedule, cancellations and holidays, overlaying another timetable
- **Import**: ICS, CSV, Excel, academic system pages, and recognition from screenshots
- **Agenda**: homework, exams, labs and events, adding items by typing a sentence, planning revision before exams, month view, subscribed calendars
- **Reminders**: reminders before class, several reminders per item, a nightly preview, Do Not Disturb hours, and automatic silencing during class on Android
- **AI**: recognize timetable screenshots and images of notices and turn them into courses and agenda items, saved after you check them. You can also query or change your timetable in a chat. You supply your own service and key, and images need a model that supports them
- **Widgets**: a floating window on Windows and five home screen widgets on Android
- **Data**: automatic backups, export and import, sync over WebDAV or the local network

## Screenshots

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/week-dark.png">
    <img src="docs/images/week-light.png" width="820" alt="Week view on a computer">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-week-dark.png">
    <img src="docs/images/phone-week-light.png" width="240" alt="Week view on a phone">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-agenda-dark.png">
    <img src="docs/images/phone-agenda-light.png" width="240" alt="The day's agenda on a phone">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-widgets-dark.png">
    <img src="docs/images/phone-widgets-light.png" width="210" alt="Android widgets">
  </picture>
</p>

The week view on a computer and on a phone, the phone agenda, and the Android widgets. All data shown is made up.

## Installation

1. Open the [latest release](https://github.com/muyangplus/dawn-tick/releases/latest).
2. Download the file for your platform. File names end with the text in the table.
3. Follow the "How to install" column.

| Platform | Requirements | File | How to install |
|---|---|---|---|
| Windows, installer | x64 | `windows-x64-setup.exe` | Run the installer |
| Windows, portable | x64 | `windows-x64-portable.zip` | Extract to its own folder and run `DawnTick.exe` |
| Android | 7.0 or later, 64-bit | `android-arm64.apk` | Open the file on your phone and install it |
| Web | A browser | `web.zip` | Extract and host as a static site |

Beta and dev builds are listed under [all releases](https://github.com/muyangplus/dawn-tick/releases) and install the same way. They are updated more often and may be unstable.

Once installed, the Windows and Android apps can update themselves. Beta and release versions can be downloaded from the website or GitHub, and the faster route is chosen by default; see [App and interface](docs/en/product/app.md#updates).

## Documentation

| Goal | Document |
|---|---|
| Learn how features behave in detail | [Features](docs/en/product/features.md) |
| Report a problem or suggest a feature | [Reporting a problem](CONTRIBUTING.en.md#reporting-a-problem) |
| Set up, run and build | [Development setup](docs/development/setup.md) (in Chinese) |
| Contribute code | [Contributing](CONTRIBUTING.en.md) |
| Report a security issue | [Security policy](SECURITY.en.md) |
| See what changed in each version | [Changelog](CHANGELOG.md) (in Chinese) |
| Find any other document | [Documentation index](docs/en/README.md) |

## Related repositories

| Repository | Responsibility |
|---|---|
| `dawn-tick` (this repository) | App code, documentation and releases. Takes problems and suggestions about the app |
| [`dawn-tick-presets`](https://github.com/muyangplus/dawn-tick-presets) | School period times, academic systems, holidays and page parsers. Takes school support requests |
| [`dawn-tick-assets`](https://github.com/muyangplus/dawn-tick-assets) | Packages downloaded by in-app updates. Generated by the release scripts and takes no changes |

## License

[Apache-2.0](LICENSE). For the licenses of dependencies, see [third-party licenses](THIRD-PARTY-LICENSES.md).

If DawnTick helps you, a star is welcome.
