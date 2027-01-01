# Timetable

[中文](../../product/timetable.md) · English

Describes the rules for semesters, the week and day views, rescheduling, cancellations and holidays. For field definitions, see [Data model](../../design/data-model.md) (in Chinese).

## Semesters and periods

- Each semester has a set of period times that gives the start time, end time and display name of every period. Periods can be marked as morning, afternoon or evening.
- Periods that are generated, shifted or appended cannot cross midnight.
- A period still used by a schedule, rescheduling or lab cannot be deleted.
- A new semester uses the current semester's period times by default. You can also choose another semester's or the default ones.
- From the Monday of the semester's last week, the timetable and agenda pages suggest creating the next semester. Once it is created, the app switches to it and opens the import. The suggestion does not appear if a semester with a later start date already exists.
- 「稍后」 (Later) hides the suggestion only until the app is restarted. 「不再提示」 (Don't show again) is remembered per semester, on this device only.

## Week and day views

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../images/week-dark.png">
  <img src="../../images/week-light.png" width="820" alt="Week view on a computer">
</picture>

- The week view shows 1–7 days. Narrow screens compress the columns instead of scrolling horizontally. Row height is 56–96 px, depending on the card content.
- When 「今天为第一天」 (Start from today) is off, the view starts on this week's Monday. 「始终不显示周末」 (Always hide weekends) skips Saturday and Sunday without changing the number of columns. A weekend day with make-up classes is still shown, in an extra column.
- Classes that overlap in time are shown side by side.
- Swipe left or right to change pages. Diagonal swipes while scrolling vertically do not change pages.
- The period axis always shows the start and end time of each period, and a line marks the current time.
- The day view moves one day at a time and stops at the edges of the semester. Only today shows the class in progress and a countdown to the next one.
- The top bar appears only on the timetable page. It moves by week in week mode and by date in day mode. 「管理学期与课程」 (Manage semesters and courses) at the end of the semester menu goes straight to course management in settings.
- When a semester has no courses yet, the week view offers three entries: 「导入课表」 (Import timetable), 「手动添加」 (Add manually) and 「恢复备份」 (Restore backup).

## Course cards

- When editing a course, the teacher, location and room can be picked from values used in any semester or typed in.
- Cards show the course's short name, teacher, location and color. The tags 「非本周」 (Not this week), 「停课」 (Cancelled), 「已调课」 (Moved) and 「放假」 (Holiday) follow the course name.
- Depending on the settings, classes not held this week are shown in a pale color. A time slot is no longer shown once its last teaching week has passed.
- Schedules and items can have custom start and end times. They are then positioned by actual time rather than by period.
- Labs appear on the timetable by week number, tagged 「实验」 (Lab), and cannot be dragged. Without a custom time, they use the period's time.
- When copying a course, you can copy only the course information or include its schedules.

## Course details

- Click a course to see its times, reminders and notes, plus its unfinished homework and exams. Click an item to edit it.
- 「添加作业」 (Add homework) and 「添加考试」 (Add exam) open the form with this course selected.
- Addresses in notes that start with `http://`, `https://` or `www.` can be clicked, and open in the system browser after confirmation. Notes on events, homework, exams and labs work the same way.
- Exams that have ended are no longer listed, nor is homework that is past its deadline and does not need to be marked as done by hand.

## Rescheduling and cancelling

Press and hold a class, then drag it to a new time. Cancelled sessions cannot be dragged.

「停课」 (Cancel) in the rescheduling dialog has three ranges and applies to either this class slot or the whole course:

| Range | Behavior |
|---|---|
| Only this session | Writes a cancellation for this session |
| A range of dates | Writes a cancellation for each session, skipping those already cancelled. The number is shown before writing |
| End the course from this day | Remaining sessions in the week of the start date are cancelled, and later weeks are removed from the schedule |

To resume a course after ending it, change the weeks back in the course editor.

- Periods for rescheduling, extra classes and exam conversion are picked from the period times, with class times shown. Changing the first period keeps the number of periods.
- The original position is tagged 「已调课」 (Moved) and the new one 「调课」 (Rescheduled).
- Rescheduling or cancelling a session that was already changed replaces the earlier record, based on the original date.
- A change cannot be saved if the course has no session on the original date.
- Click a session that was cancelled, moved away or moved in to edit or delete the change. Deleting it restores the original session.
- 「显示停课课程」 (Show cancelled classes) is off by default, so cancelled sessions do not appear in the week view, timetable images or the home timeline. When on, they are shown in gray.

## Holidays

- You can set single-day holidays, continuous holidays of up to 60 days, cancellations and postponements.
- If the day already has a holiday, make-up day or class day record, that record is changed directly. If it was a holiday, its name is kept.
- Starting 7 days before a make-up workday, the timetable and agenda pages ask which weekday's timetable to follow, or 「不补课」 (No make-up classes). Schools differ, so nothing is preselected.
- Once chosen, the timetable, reminders and widgets all follow the selected weekday. Deleting this make-up day on the agenda page brings the question back.
- 「稍后」 (Later) hides the question only until the app is restarted. It is not shown if the day is already set as a holiday, class day or make-up day.

## Overlaying another timetable

In 「设置 → 课表显示」 (Settings → Timetable display), choose another semester or a classmate added under [Comparing free time](#comparing-free-time). Their classes appear as pale dashed boxes in the week view, and below your own classes in the day view.

- Classes are positioned by clock time, so the two timetables can have different period times. Those that overlap with yours are shown side by side.
- Another semester takes rescheduling, cancellations and holidays into account. A classmate's timetable has only schedules, minus the built-in public holidays.
- The overlay is for viewing only. It cannot be opened or dragged, and is not used in reminders, statistics, widgets or exports.
- The choice is stored only on this device and is not included in backups or sync.

## Timetable background image

In 「设置 → 课表显示」 (Settings → Timetable display), choose an image to place beneath the day columns of the week view.

- The header, period axis and course cards keep an opaque background, so text never sits directly on the image.
- 「淡化」 (Fade) covers the image with the interface background color, from 0 to 90%, 40% by default. This makes the image lighter in light themes and darker in dark themes.
- The image is scaled to at most 1600 pixels on its long side and re-encoded, without location or other metadata.
- The image and fade level are stored only on this device. They are not included in backups or sync, and do not appear in exported timetable images.

## Comparing free time

In 「设置 → 学期与课程」 (Settings → Semesters and courses), add classmates' timetable share files to list, week by week, the times when neither you nor the selected classmates have class.

- Only 8:00–22:00 each day is considered, and gaps shorter than 30 minutes are not listed. Times are compared by the actual clock, so schools can have different period times.
- Your classes take rescheduling, cancellations and holidays into account, and include labs. Classmates' classes have only schedules, minus the built-in public holidays.
- A message appears if a classmate's semester does not include the week being viewed.
- You can add up to 10 classmates. The files are stored only on this device. They do not create semesters and are not included in backups or sync.
