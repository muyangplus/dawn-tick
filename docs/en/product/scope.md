# Scope and decisions

[中文](../../product/scope.md) · English

Records the product's boundaries, counting rules, settled decisions and terminology. Items awaiting verification or scheduling are in [TODO](../../../TODO.md) (in Chinese).

## Positioning

DawnTick is a local-first timetable and reminder app. Data is stored on the user's devices, with no accounts and no server that stores user data. Web, Windows and Android share the same interface and business code.

## Not planned, or not for now

| Direction | Reason |
|---|---|
| Server, account sign-in, real-time push | No server is planned. The website only offers downloads and accepts school adaptation data that users choose to upload |
| Incremental sync, field-level conflict resolution | Conflicts with syncing whole packages |
| iOS | Return on effort not established |
| Windows 11 widgets board | Requires WinRT and MSIX |
| Keeping LAN sync running in the background | To be decided after the existing features are verified on real devices |
| Class-wide shared timetables, grade management, paid features | Outside the product's positioning. [Comparing free time](timetable.md#comparing-free-time) and [overlaying](timetable.md#overlaying-another-timetable) through share files are exceptions |
| PWA and Service Worker | Not currently scheduled |
| Fetching timetables from academic systems online | Requires storing sign-in credentials. Users can sign in themselves in the academic system window and import from there; see [Import](import.md#sources) |
| Browser extension | Web page content can be pasted to import |
| Share links | Requires deploying a separate public web page. Share files are used instead |
| Location reminders | Requires background location permission and uses a lot of battery |
| Backup passphrase recovery | The passphrase is not stored, and offering recovery would weaken the encryption |
| Global undo and action history | Replaced by confirmation and snapshot restore; only courses, schedules and items that were just deleted can be undone from the message |
| Full keyboard equivalent of drag-to-reschedule | 「调课」 (Reschedule) in the course details does the same thing |
| Separate signing of installers | Installers are verified against the SHA-256 in the update manifest, and a manifest fetched through a mirror also has its signature checked; see [Distribution and updates](../../release/distribution.md) (in Chinese) |

## Counting rules

- The app never records, estimates, shows or exports any attendance information.
- Cancelled sessions count toward the hours already held. They are not listed separately and do not count as upcoming.
- Statistics, reports, share files and widgets all use the same rules.

## Settled decisions

### Data and sync

- Data always moves between devices as a whole package and is merged by each row's modification time.
- Deleting requires confirmation. Deleting a course, schedule or item can be undone for 8 seconds; after that, restore a snapshot.
- Log mode, launch at startup and start hidden are settings of the device and do not travel with backups or sync. Subscribed calendars also stay on the device. LAN sync additionally leaves out the WebDAV account and AI settings.
- If the current semester differs between the two sides of an import, the user chooses which to keep.
- While storage has fallen back, the app is read-only.
- Comparing free time only reads share files sent by others and is computed on the device. It never fetches other people's timetables online.

### AI

- Every write from recognition, generation and the assistant is previewed before it is carried out.
- The assistant can call external services. Each call is confirmed first, and individual tools can be set not to ask again.
- Other AI apps can read and write data through [access from other AI apps](assistant.md#access-from-other-ai-apps), which is off by default. New content is written directly; edits and deletions are confirmed first.
- External services and access from other AI apps are available only in the dev and beta channels. Whether to offer them in the release channel will be decided after verification on real devices.
- Passwords and keys, clearing the database, installing updates and pairing new devices are not available to the assistant or other AI apps.

### Interface

- The main navigation has only three entries: Timetable, Agenda and Settings. New "add" actions go in the 「＋」 menu.
- Dialogs open on the current page, and closing them returns to that page.
- On mobile, only short, frequently used forms use a bottom sheet; everything else uses a dialog.
- Animation is used only for feedback and transitions and does not affect layout.

### Releases

- Beta versions use plain version number tags by default and are published as pre-releases.
- Only an arm64 package is published for Android, with no 32-bit or universal package.

## Terminology

| Term | Chinese | Meaning |
|---|---|---|
| Semester | 学期 | Has a start date, a total number of weeks and a time zone. Each user has exactly one current semester |
| Period | 节次 | The number of a class slot within a day, starting from 1. Start and end times come from the semester's period times |
| Period times | 作息 | The start and end times of a semester's periods |
| Week number | 周次 | Week 1 is the week containing the semester's start date. Weeks start on Monday, up to 30 weeks |
| Schedule | 排课 | The weekday, periods and weeks in which a course is held |
| Session | 课次 | One actual class of a schedule on a given day |
| Item | 条目 | A record outside the timetable: an event, homework, exam or lab (together called 「待办」, to-dos, in the interface), or a rescheduling, holiday, make-up day or class day |
| Timetable window | 课表窗口 | The consecutive dates currently shown in the week view |
| Preset | 预设 | School period times, academic system settings and page parsers, maintained in a separate repository |
| Snapshot | 快照 | A backup of the database at one moment. The distributed preset file is called a "preset snapshot" |

A make-up day (调休) is a weekend day that becomes a working day to make up for a public holiday. Schools usually hold the classes of another weekday on it.
