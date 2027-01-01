# Import

[中文](../../product/import.md) · English

Describes the import sources and recognition rules for timetables and exam schedules.

## Sources

| Source | Notes |
|---|---|
| ICS | Can be imported and exported, and week numbers survive the round trip. Individually moved sessions are imported at their new time; cancelled ones are not imported |
| CSV, Excel | Parses a two-dimensional timetable. One cell can hold several courses |
| Academic system page | Opens the academic system in a separate window on Windows or an in-app page on Android. Users sign in themselves |
| Web page content | Recognizes ordinary timetable pages. The field mapping can be corrected by hand |
| AI recognition | Sends the pasted content to the AI service the user entered in settings |
| Screenshot recognition | Sends a timetable screenshot or photo to the same AI service. The model must support images |
| Manual entry | Add courses and schedules one by one |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../images/import-dark.png">
  <img src="../../images/import-light.png" width="820" alt="Import preview of a timetable">
</picture>

- The import opens on the current page, and closing it returns to that page.
- Every source except manual entry goes to a preview first, and nothing is written until you confirm.
- Odd and even weeks are recognized separately for each segment, for example `1-8周,9-15周(单)` (weeks 1–8, and odd weeks from 9 to 15). Week numbers that cannot be recognized are imported as all weeks and flagged in the preview.
- Rooms in CSV and Excel files that cannot be recognized are not imported, and the preview asks you to check them.
- Before sending, images are scaled to at most 2048 pixels on the long side and re-encoded, without location or other metadata. Images are not kept.
- On Android, the academic system window can open plaintext http pages. External links open in the system browser.
- If you mapped a table by hand, the rows and columns are remembered for that address after a successful import and tried first next time. Clear them in 「手动指定表格」 (Map the table by hand).

## Help add your school

After importing a timetable from a web page, DawnTick asks whether you want to upload adaptation data if your school has no preset yet, or if the page was only recognized through manual mapping or AI. It asks once per school, and you can turn it off with 「不再询问」 (don't ask again).

- Nothing is uploaded by default. The full content is shown first, and the login entry and period times are only added if you tick them.
- It contains the school name, the address of the academic system, the system type, how the page was recognized, the timetable structure and the app version. No personal name or student number is included, and courses, teachers and rooms are replaced with numbered placeholders.
- For a page that was not recognized, you can upload it from the recognition diagnostics.
- Windows and Android can upload. The Web version cannot because of cross-origin restrictions, and does not ask after an import.
- If uploading is unavailable, save a file and submit it to GitHub yourself. Content there is public.
- After uploading, check progress or withdraw it on the first step of the import dialog. After withdrawal or deletion, the website's cloud backups may still hold a copy; each backup is kept for 365 days.
- Samples in copied or exported diagnostics are also replaced with placeholders, and the page title is left out.

For the content and rules, see the [school adaptation data contract](../../design/adapt.contract.md) (in Chinese).

## Exam schedules

「添加考试 → 导入考试安排」 (Add exam → Import exam schedule) recognizes exams. Select them in the preview to save their time, room and seat number.

| Source | Notes |
|---|---|
| Paste | From the academic system's exam page, a table copied from Excel, or page content copied by the bookmarklet |
| File | Excel (xlsx), CSV, text and saved web pages |
| Academic system window | On Windows and Android, open the academic system and click 「导入到晓刻」 (Import to DawnTick) on the exam page |
| AI | Sends the pasted text or a screenshot to the AI service the user configured |

- The table must have columns for the course and the exam time. Columns are recognized by their headers.
- Times given only as "week N, weekday X, period Y" are converted using the semester and its period times. Dates without a year are inferred from the current semester.
- An exam is linked automatically when its course name matches the timetable. New exams have the countdown on and a reminder 30 minutes before.
- Exams for the same course on the same day are treated as the same exam. Importing again only updates the time, room and seat number, and fields the school has not published keep their existing values.
- Courses without an exam time yet are skipped and listed in the preview.

## Sharing from other apps (Android)

In another app, share a file or text to DawnTick, or choose to open the file with it. One file at a time, up to 20 MB.

| Shared content | Goes to |
|---|---|
| ICS, CSV, Excel (xlsx) and text files | Import preview |
| Image | Screenshot recognition; it is sent only after you tap 「识别并预览」 (Recognize and preview) |
| HTML of a timetable page | The paste box in the import |
| A DawnTick backup | Choose the modules, then restore |
| A timetable share file | Imported as a new semester after confirmation |
| Other text | A new event with the first line as the title and the full text as the note. AI can be used to generate it |

While an event or course is being edited, a new share is not processed, and a message asks you to save or close first.
