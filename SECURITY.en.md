# Security policy

[中文](SECURITY.md) · English

How to report a vulnerability, which versions receive fixes, and how the app handles data.

## Reporting a vulnerability

Please do not open a public issue. Use one of these instead:

- Choose "Report a vulnerability" on the repository's Security page.
- Email muyangplus@163.com.

Include the affected version, steps to reproduce, and the expected and actual results. Before attaching logs, check that they contain no personal information.

| Stage | Time limit |
|---|---|
| Acknowledgement | 3 business days |
| Initial assessment | 7 business days |
| Fix released | Depends on the impact |

## Supported versions

| Channel | Security fixes |
|---|---|
| Release | The latest minor version |
| Beta | Followed up until the corresponding release is published |
| Dev | Not guaranteed |

## Scope

| In scope | Out of scope |
|---|---|
| Data storage, import parsing, reminders and use of permissions | Vulnerabilities in a school's own academic system |
| LAN sync and the WebDAV client | WebDAV servers run by users |
| The Windows and Android native layers | Attacks that need physical access or existing administrator rights |
| Release process, signing and artifact integrity | Published vulnerabilities in dependencies; open an issue with the CVE number |

## Data handling

- **Local storage**: Timetables and agenda items are stored on the user's device and are not uploaded by default.
- **Academic system sign-in**: Users sign in themselves on the embedded academic system page. The app only reads the content of the timetable page and does not store the password.
- **WebDAV**: When enabled, data is uploaded to the server the user entered.
- **LAN sync**: Data travels only between paired devices, over plaintext HTTP. Use it on a trusted network.
- **AI**: When AI features are used, the text the user enters, pasted timetables, chosen images, and the timetable and agenda data the assistant looks up are sent to the service address the user entered. Location and other metadata are removed from images before sending, and the app does not keep the images.
- **External services (MCP)**: When the assistant calls a service the user added, it sends the arguments to that service. What the tool returns is sent to the AI service the user entered. By default the content is shown and the user is asked before every call; this can be turned off for individual tools. Local programs run with the current user's permissions, so only add programs you trust.
- **Update checks**: Checking for app and preset updates contacts the official website (`www.muyangplus.top`) or GitHub, and also the chosen mirror if mirror acceleration is selected. Requests contain no user data; the website's access log records IP addresses. Automatic checks can be turned off in settings.
- **School adaptation data**: Sent to the website only after the user has seen the full content and tapped 「上传」 (upload). It contains the school name, the address of the academic system, the timetable structure with placeholders and the app version, without names or student numbers. It can be withdrawn after uploading. Once it is marked as done, the uploaded content is deleted immediately, and only the school name, the status and a note on the outcome are kept. Data that is never processed is deleted automatically 180 days after the day it was submitted. The server's daily cloud backups include submitted data, and each backup is kept for 365 days. After data is withdrawn, marked as done or deleted on expiry, existing cloud backups may still hold a copy until that backup expires. Files submitted to GitHub are public.
- **Subscribed calendars**: The calendar addresses the user entered are requested periodically.
- **System calendar**: When enabled on Android, classes, labs and exams are written to the system calendar, where other apps with calendar permission can read them.
- **Passwords and keys**: The WebDAV password, AI key and external service tokens are never exported. Windows and Android store them encrypted using system facilities. The Web version cannot encrypt them and says so in the interface.
- **Shared timetables**: Contain only the semester, periods, courses and their schedules, without agenda items, reminders, settings or course notes.
- **Backups**: Exported files and automatic snapshots are not encrypted by default. A passphrase can be set when exporting.
- **Logs**: Do not record passwords, tokens, pairing codes or cookies.

The signing keys and tokens used for releases are kept only in GitHub Secrets and on the maintainer's machine, and are never committed to the repository.
