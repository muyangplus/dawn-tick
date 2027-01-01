# App and interface

[中文](../../product/app.md) · English

Describes the behavior of search, shortcuts, the floating window, widgets, appearance, data and updates.

## Search

- Search courses, teachers, locations, week numbers and agenda items from the top of the timetable or agenda page, or press `/`.
- Click a result to go to its date or week, where it is highlighted.

## Keyboard shortcuts

| Key | Action |
|---|---|
| `Alt` + `1` to `4` | Open Timetable, Agenda, Settings or Help |
| `←` `→` | Move one screen in the week view, or one day in the day view |
| `T` | Go to today |
| `/` | Search |
| `?` | Show keyboard shortcuts |
| `Esc` | Close the dialog or go back |

Except for `Esc`, shortcuts do nothing while an input box has focus, a dialog is open or an operation is in progress. `←`, `→` and `T` work only on the timetable page. The shortcuts are defined in `apps/web/src/lib/shortcuts.ts`.

### Global shortcuts on Windows

Turn them on in 「设置 → 外观与动效」 (Settings → Appearance and motion). They are off by default.

- Show DawnTick is `Ctrl` + `Alt` + `K` and quick add to-do is `Ctrl` + `Alt` + `N` by default. Both can be changed or cleared, and need at least two modifier keys.
- They work in other programs while DawnTick runs in the background. If another program already uses a shortcut, a message appears below that setting.
- The settings are stored only on this device and are not carried to others by backups or sync.

## Windows floating window

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../images/floating-window-dark.png">
  <img src="../../images/floating-window-light.png" width="268" alt="The floating window in the today's timetable style">
</picture>

- There are five styles: compact bar, today's timetable, minimal digits, combined card and exam countdown. During class, the time remaining is shown.
- When there are no classes today or they are over, it can preview tomorrow's classes.
- Hover over the tray icon to see the time and room of the next class. During class, it also shows when the class ends.

## Android widgets

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../images/phone-widgets-dark.png">
  <img src="../../images/phone-widgets-light.png" width="300" alt="Android widgets">
</picture>

| Size | Content |
|---|---|
| 2×2 | Next class, with a per-second countdown for classes today and progress during class |
| 2×2 | Exam countdown |
| 4×2 | Today's timetable, with the current class marked |
| 4×4 | Week overview, laid out by weekday and period, moving to the new week automatically after Sunday |
| 4×3 | Upcoming homework, to-dos and exams, adjustable in height |

- The style can be soft cards, gradient glass or course color blocks, and follows the interface style by default. Colors follow the theme, and the background follows 「小组件背景」 (Widget background).
- When today's timetable does not fit, finished classes are left out first. If it still does not fit, 「还有 N 节」 (N more classes) is shown.
- The week overview shows only Monday to Friday when the weekend has no classes. In small cells, the course name comes first, and the location is added if there is room.
- Items can be marked as done directly in the to-do widget, even while the app is closed. The mark is kept on the phone and written to your data the next time DawnTick opens. Until then, tap again to cancel it.
- Exams in the to-do widget show the days left, cannot be marked as done, and disappear once they are over. By default they are mixed with to-dos by date; the nearest one can be pinned to the top instead, or exams can be hidden. When the widget is too narrow, only the days left are shown.
- Between marking and writing, the item no longer reminds you, but the nightly preview may still list it.
- Marking repeating homework affects only this week. Labs are not listed here.
- The settings page can add each widget to the home screen, and distinguishes between added, cancelled, not supported by the launcher and component disabled.
- Widgets refresh immediately when data changes, and redraw when a class starts or ends, at midnight and when an exam ends. During class, progress is updated every 5 minutes. While the screen is off, redrawing waits until it turns on. The system may delay it by a few minutes, and there is also a refresh every 30 minutes.
- Widgets keep showing each day's classes for 7 days without opening the app. After that, they ask you to open DawnTick to update.

## Android quick access

- Press and hold the app icon to go straight to 「今日课表」 (Today's timetable), 「添加待办」 (Add to-do) or 「扫一扫」 (Scan). This needs Android 7.1 or later.
- All three can be added to the system's Quick Settings panel. On the lock screen, tapping them asks you to unlock first.

## Appearance

- Four color schemes, 「清爽学院」 (Fresh, blue) by default, with light, dark and follow-system modes.
- Widget backgrounds can be light, dark or transparent. The setting applies to both the floating window and Android widgets.
- The interface style can be soft cards (default) or gradient glass, combined with any color scheme and mode. It affects the main window and Android widgets whose style is set to follow it, not the floating window or exported images.
- Text size can be standard, larger or extra large. It enlarges only text in the main window, and timetable rows grow with it. The floating window and Android widgets stay the same.
- Motion can follow the system, always play or be turned off.
- The default display time zone is Shanghai. On first launch, it is matched to the system time zone once.

## Data

For file formats, conflict rules and recovery steps, see [Storage and sync](../../design/storage-and-sync.md) (in Chinese).

- Backups can be exported as JSON, Base64 text or a ZIP package, with a choice of modules to include.
- Exports can be encrypted with a passphrase. It is not stored, and the file cannot be restored if you forget it. Automatic snapshots are not encrypted.
- Automatic backups can run at startup and daily. View, restore and delete snapshots in 「设置 → 备份与恢复」 (Settings → Backup and restore).
- Devices can sync over WebDAV or the local network. When downloading from WebDAV, 「合并」 (Merge) keeps the newer content from either side by modification time. Deletions are synced too, and settings are unchanged. A snapshot is taken before merging.
- 「分享课表」 (Share timetable) exports the current semester as a read-only file. When someone imports it, it becomes a new semester and does not affect their current one.
- The timetable can be exported as an image or PDF, either the current week or the whole semester's schedules and week numbers on one page. The whole-semester version leaves out individual rescheduling, cancellations and holidays.
- If the database cannot be opened, the app temporarily uses browser storage in read-only mode and guides you to retry, view logs or restore a snapshot.

## Updates

- 「自动检查版本更新」 (Check for updates automatically) is on by default. For check times and retries, see [App updates](../../release/distribution.md#应用更新) (in Chinese).
- 「自动下载更新」 (Download updates automatically) is on by default. The installed Windows version downloads a new version in the background once it is found. Android downloads only over Wi-Fi or Ethernet, and the switch is labeled 「Wi-Fi 下自动下载更新」 (Download updates automatically on Wi-Fi). When off, the download starts only when you click to update. The portable version is always updated by hand.
- A downloaded installer is kept after a restart and must pass verification again before it can be installed. Installation is always started by the user.
- After you click 「重启并更新」 (Restart and update) in the installed Windows version, only a progress bar is shown. The app then reopens on the page you were on.
- When an automatic check finds a new version, no dialog opens. A dot appears on Settings and its Updates section, and a message is shown once in the window. If the window is in the background, a system notification is sent instead, except during Do Not Disturb hours. The Windows tray menu also shows 「更新到 x.y.z」 (Update to x.y.z). Ignoring the version removes the dot.
- The update dialog lists the changes in every version you are skipping over, counted by added, changed and fixed. The latest version is expanded and the rest are collapsed.
- The first time you open the app after an upgrade, it shows the changes in each version since you last used it. Each version is shown only once, and this can be turned off. It is not shown on a first installation.
- The dev and beta versions each show a one-time notice on first use.
- School period times, academic system settings and public holiday arrangements are updated with presets, without waiting for an app upgrade. Automatic checks download and verify them as well. You can also click 「检查预设更新」 (Check for preset updates); updates take effect at the next launch.
- Beta and release versions can be downloaded from the website or GitHub. The faster route is chosen by default, or you can fix one in 「设置 → 更新」 (Settings → Updates). The dev version uses only GitHub.

For how update sources, mirrors and packages are chosen, see [Distribution and updates](../../release/distribution.md) (in Chinese).
