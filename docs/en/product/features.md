# Features

[中文](../../product/features.md) · English

Lists the feature documents and the differences between platforms and channels. For boundaries and terminology see [Scope and decisions](scope.md); for step-by-step instructions see the Help page in the app.

## Topics

| Document | Content |
|---|---|
| [Timetable](timetable.md) | Semesters and periods, week and day views, rescheduling and cancellations, holidays, overlaid timetables, free time |
| [Agenda](schedule.md) | Homework, exams, labs and events, batch actions, month view, subscribed calendars, system calendar |
| [Import](import.md) | Sources and recognition rules for timetables and exam schedules, sharing from other apps |
| [AI](assistant.md) | Recognizing timetables and exams, creating agenda items, the assistant, external services (MCP), access from other AI apps |
| [Reminders](reminders.md) | Advance reminders, nightly preview, silencing and progress during class, Do Not Disturb, system permissions |
| [App and interface](app.md) | Search, shortcuts, floating window, widgets, appearance, data, updates |

## Platform differences

Features not listed here are available on all three platforms. In code, the checks are kept in `apps/web/src/lib/capabilities.ts`.

| Feature | Windows | Android | Web |
|---|---|---|---|
| Reminders when the app is not in the foreground | While running in the background | Delivered even after the app is closed | While the page is open |
| Nightly preview | Yes | Yes | — |
| Automatic silencing and progress notification during class | — | Yes | — |
| Academic system window | Yes | Yes | — |
| Uploading school adaptation data | Yes | Yes | Save as a file only |
| Sharing from other apps to DawnTick | — | Yes | — |
| Subscribed calendars | Yes | Yes | — |
| Writing to the system calendar | — | Yes | — |
| Desktop display | Floating window, tray | Widgets | — |
| Global shortcuts, launch at startup | Yes | — | — |
| App icon shortcuts and Quick Settings | — | Yes | — |
| LAN sync | Yes | Yes | — |
| Scanning codes with the camera | — | Yes | — |
| Custom storage location | Yes | — | — |
| Encrypted storage of passwords and keys | Yes | Yes | — |
| In-app updates | Yes | Yes | Notification only |
| Local MCP programs | Yes | — | — |
| Access from other AI apps | Yes | Yes, in the foreground | — |

## Channel differences

| Feature | Visible in |
|---|---|
| Log export | dev, beta |
| AI | dev, beta, release |
| External services (MCP) | dev, beta |
| Access from other AI apps | dev, beta |

- External services (MCP) and access from other AI apps are not shown in the release version; their settings and entry points are hidden.
- The differences are registered in `FEATURES` in `apps/web/src/channel.ts`.
- In the dev channel, the log entry appears only after 「开发者特性」 (Developer features) is turned on.
- The release channel hides the log entry, but logs are still written to the device. 「复制诊断信息」 (Copy diagnostics) is shown in every channel.
