# Agenda

[中文](../../product/schedule.md) · English

Describes the rules for homework, exams, labs and events, as well as subscribed calendars and the system calendar.

## Items

「添加待办」 (Add to-do) lets you choose an event, homework, exam or lab.

| Type | Defaults |
|---|---|
| Homework | Countdown on; must be marked as done by hand |
| Exam | Countdown on |
| Lab | Shown on the timetable |

- Countdown, manual completion, custom times and whether to show on the timetable can be set for each item.
- Homework, exams, labs and events can all be linked to a course and given high, medium or low priority. Priority is shown in the agenda list and countdowns.
- Locations for exams and labs can be picked from ones used before or typed in. Lab periods are picked from the semester's period times.
- New items default to the day being viewed: the selected date on the agenda page and in the day view, and today on other pages.
- Click a countdown card or timeline item to edit it, even if it is done. Existing reminders stay the same unless you change how far in advance they fire.
- Days left are counted by calendar date. On the day itself, 「今天」 (today) is shown.
- The holiday countdown runs to the first day of each holiday. During a holiday it shows 「今天放假：元旦」 (day off today: New Year) and counts down to the next one.
- Countdown items disappear the day after they end or are marked as done. The floating window and the Android exam widget follow the same rule.
- After deleting a course, schedule, rescheduling record or item, click 「撤销」 (Undo) in the message within 8 seconds to restore it along with its reminders and steps.

## Repeating items

| Type | Repeats | Completion | Deletion |
|---|---|---|---|
| Homework, labs | Weekly, on a chosen weekday and in chosen weeks | Marked separately each week | All weeks are deleted together |
| Events | Daily, weekly or monthly, until a given date | Marked separately each time | Delete the whole item, or skip just this occurrence |

- Reminders, countdowns and course details also treat each occurrence separately.
- Events repeat until the end of the semester by default, for at most two years. Monthly events skip months that do not have that day.
- A repeating event is stored as one item. Editing it changes every occurrence; changing the time of a single occurrence is not supported.

## Homework steps

Homework that does not repeat can be split into steps that are checked off one by one, with progress shown on the timeline.

- Steps are copied and deleted along with the homework. Checking off every step does not mark the homework as done.
- Steps do not appear on their own in the agenda, search or calendar exports.

## Adding by sentence

When creating an item, type a sentence in Chinese and click 「填入」 (Fill in) or press Enter. The recognized details fill the form, and you can edit them before saving. Recognition runs only on the device, without a network connection.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../images/phone-add-todo-dark.png">
  <img src="../../images/phone-add-todo-light.png" width="300" alt="Adding homework by sentence on a phone">
</picture>

| Content | Examples |
|---|---|
| Date | 明天 (tomorrow), 周五 (Friday), 下周二 (next Tuesday), 第 18 周周五 (Friday of week 18), 12 月 25 日 (December 25), 1/5, 月底 (end of the month), 3 天后 (in 3 days) |
| Time | 下午三点 (3 p.m.), 7 点半 (7:30), 15:00–17:00, 第 3-4 节 (periods 3–4), 2 小时后 (in 2 hours) |
| Type | 交 (hand in), 作业 (homework) and 论文 (paper) mean homework; 考试 (exam), 期末 (final), 测验 (quiz) and 四六级 (CET-4/6) mean an exam; 实验课 (lab class) means a lab. Otherwise the current type is kept |
| Course | The full or short name, such as 高数 or 大物. If several courses match, none is linked |
| Other | 「@教一101」 or 「地点：教一101」 is a location; 「提前一天提醒」 (remind me a day before) is a reminder |

- Hours from 1 to 6 without "morning" or "afternoon" are taken as afternoon. If only a part of the day is given, a usual time is filled in, such as 14:00 for the afternoon.
- 「周五」 (Friday) means the nearest Friday from today onward. If only a time is given and it has already passed today, tomorrow is used.
- Text that is not recognized stays in the title.

## Exam revision

### Automatic planning

Turn this on in 「设置 → 时间与日程 → 自动安排复习」 (Settings → Time and agenda → Plan revision automatically); it is off by default. Once on, opening DawnTick from 14 days before an exam plans revision in your free time.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../images/review-dark.png">
  <img src="../../images/review-light.png" width="820" alt="Confirming planned revision">
</picture>

| Mode | Behavior |
|---|---|
| 排好后问我 (Ask me) | The timetable and agenda pages show a prompt; click 「加入日程」 (Add) to save the slots. 「稍后」 (Later) hides it for now; 「不再提示」 (Don't remind) stops prompting for that exam |
| 直接写进日程 (Add directly) | Slots are saved at once and can be undone within 8 seconds |
| 关闭 (Off, default) | Nothing is planned, and existing slots are not adjusted |

- Only dated exams in the current semester that are not marked done are considered. Nothing is planned and no notification is sent while the app is closed.
- Up to 6 slots of 90 minutes per exam, evenings first, and at most 2 slots a day across all exams. There is no prompt if you have no free time before the exam.
- Each exam is planned once. Slots you undo, delete or edit are not planned again, and exams you planned by hand are skipped.
- Slots you have not edited and that have not started follow changes: they move to the nearest free time if they overlap a new plan, move before the exam if it is brought forward, spread out again if it is postponed, and are deleted with the exam. Once you edit one slot, the others are no longer spread out again when the exam is postponed.
- When editing an exam, 「安排复习」 (Plan revision) can delete all automatic slots at once or replace them with slots you plan by hand.

### Manual planning

When editing an exam, click 「安排复习」 (Plan revision) to generate revision slots from your free time before the exam. You can add or remove slots and change their date and time. They become events once confirmed.

- The default is one 90-minute slot a day, in the evening, up to 6 slots.
- Slots fall between 8:00 and 22:00 and avoid classes, labs, exams and events with start and end times. If there is not enough free time, a message says how many slots are missing.
- Overlapping with existing plans only shows a warning; the slots can still be saved.
- The resulting events appear on the timetable, are linked to the exam's course and have no reminders. Slots planned by hand do not adjust if the exam is moved.

## Timeline and lists

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../images/phone-agenda-dark.png">
  <img src="../../images/phone-agenda-light.png" width="300" alt="The day's agenda on a phone">
</picture>

- Events and exams are sorted by start time, homework by deadline.
- Each occurrence of a repeating item is listed separately. In the to-do count at the top, repeating homework and labs count once per week, up to the current week; a repeating event counts once. Exams count only if they are still to come and not marked as done.
- An item with only a start time is not marked as done automatically when that time arrives.
- The to-do list is grouped and can be sorted by start time, type or priority. Labs are listed first with classes, by time, and are not affected by sorting by type or priority.

## Batch actions

Click 「多选」 (Select) at the top right of the timeline to choose events, homework or labs and handle them together. The selection is kept when you move to another date.

| Action | Rule |
|---|---|
| Mark as done | Becomes 「取消完成」 (Mark as not done) if everything selected is already done. For repeating items, only the selected occurrences change |
| Change date | Postpone by 1 day or 1 week, or move everything to one day; the time of day stays the same. Repeating items are not moved |
| Delete | Repeating items are deleted entirely. Can be undone for 8 seconds |

Classes, exams and rescheduling records cannot be selected.

## Month view

Click 「月历」 (Month view) on the agenda page to replace the timeline.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../images/month-dark.png">
  <img src="../../images/month-light.png" width="820" alt="The month view on a computer">
</picture>

- Each cell lists the day's exams, homework and events, along with holidays, make-up workdays and make-up classes. Up to 3 are shown, followed by the number remaining. Exams come first, and completed items are struck through.
- Homework is listed on its due date, and each occurrence of repeating homework and events is listed separately. Classes and labs are not listed.
- You can go to months outside the semester. Changing the date at the top moves the view to that month. Click a day to close the month view and show that day's timeline, or close it with `Esc` or the back button.

## Semester overview

- Shows hours held and remaining, hours per week, progress of the top 5 courses and an exam timeline.
- Cancelled sessions count toward the hours held. The app does not record attendance; see [Scope and decisions](scope.md#counting-rules).
- 「导出报表」 (Export report) creates a UTF-8 CSV with a BOM, using the same figures as the page.

## Subscribed calendars

Enter a calendar address (`.ics` or `webcal://`) in 「设置 → 时间与日程」 (Settings → Time and agenda). Its entries appear read-only on the agenda timeline, tagged 「订阅」 (Subscribed). This is available only on Windows and Android, because cross-origin restrictions apply to the Web version.

- Calendars update every 6 hours while DawnTick is running. After a failure, the app tries again in 1 hour and keeps the existing entries. You can also click 「立即更新」 (Update now).
- The list shows each calendar's name and website. You can edit the name and address directly. A new address is read first, and nothing changes if reading fails.
- Entries from 30 days ago to 180 days ahead are shown, up to 1000 per calendar and 10 calendars.
- Daily, weekly, monthly and yearly repetition is supported. For unsupported repetition, only the first occurrence is shown, and settings states how many entries are affected.
- Entries do not trigger reminders and are left out of the timetable, widgets, search and calendar exports. Addresses and entries are stored only on this device and do not travel with backups or sync.

## Android system calendar

When enabled in 「设置 → 时间与日程」 (Settings → Time and agenda), the current semester's classes, labs and exams are written to a separate 「晓刻」 (DawnTick) calendar in the system calendar. It is off by default and needs calendar permission.

- Classes reflect rescheduling, cancellations and holidays. The calendar updates automatically when data changes or you switch semesters.
- The app only writes; changes made in the system calendar are not read back. The calendar is read-only to the user and does not sync with any account.
- DawnTick still sends the reminders, so the calendar does not repeat them.
- The switch applies only to this device and is not included in backups or sync. Turning it off deletes the 「晓刻」 calendar; uninstalling the app directly does not.
