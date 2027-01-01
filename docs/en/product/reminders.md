# Reminders

[中文](../../product/reminders.md) · English

Describes class reminders, item reminders, the nightly preview and behavior during class. For how they are scheduled, see [Reminder scheduling](../../design/reminders.md) (in Chinese).

## Rules

- Each class or item can have up to 5 reminders. An exam, for example, can remind you a week, a day and 30 minutes before. Reminders postponed to the same moment ring only once.
- Class reminders can fire 5, 10, 15, 20 or 30 minutes before, or at a custom time up to 7 days before. Courses without their own setting use the default, which can be 1–180 minutes.
- Repeating homework and labs remind you every week, and repeating events every time, except for occurrences that are done or skipped. A lab uses its custom time or the start time of its period.
- Class reminders follow the timetable after holidays and make-up days are applied, so cancelled classes and classes on holidays do not remind you. Each item can be set to 「放假当天不提醒」 (No reminder on holidays).
- Snooze length, sound and vibration can be set.

## Nightly preview

- At a set time, Android and Windows can send a notification listing how many classes there are tomorrow and the first one, exams, labs and homework due. It is off by default, and the default time is 21:00.
- Unfinished homework past its deadline is also listed, once a night, until it is marked as done. Homework with 「需要手动确认完成」 (Must be marked as done by hand) turned off counts as done at its deadline and is not listed.
- Nothing is sent if there is nothing tomorrow and no overdue homework. The user chooses the time, so Do Not Disturb hours do not affect it.
- Android schedules the next 14 days in advance, so previews arrive even when the app is closed. Their content comes from the data as of the last time the app was opened. On Windows, DawnTick must be running in the background.
- On Android, tap 「设闹钟」 (Set alarm) in the notification to set a system alarm based on tomorrow's first class. This is off by default. Turn it on under the nightly preview in 「设置 → 提醒设置」 (Settings → Reminders), with a lead time of 0–240 minutes, 60 by default. The alarm does not follow later timetable changes.

## During class (Android)

Both features are off by default and can be turned on in 「设置 → 提醒设置」 (Settings → Reminders). They keep working after the app is closed, for up to two weeks without opening it.

- Automatic silencing: turns on the system's Do Not Disturb when class starts and restores it when class ends. This needs the Do Not Disturb permission. Once enabled, it can be turned off per course in the course details.
- If Do Not Disturb was already on before class, it is not turned off afterwards. If you turn it off during class, it is not turned on again for that session.
- Class reminders are also silent during this time but still appear in the notification shade. If DawnTick is force-stopped in system settings, Do Not Disturb is not restored automatically.
- Class progress notification: shows the course, room, time remaining and the day's next class, and disappears after class. Android 16 shows it as a Live Update; older systems show an ordinary ongoing notification.
- Only course sessions count; lab items are not included.

## Do Not Disturb

- There are three levels: nothing breaks through, only class reminders break through, or everything breaks through.
- Do Not Disturb hours are set by weekday and can cross midnight. Up to 8 time ranges are allowed, interpreted in the display time zone.
- Reminders within those hours can be postponed until the range ends or skipped. A postponed reminder is dropped if the class has already started.

## Android permissions

- Notification permission is requested at startup. The settings page distinguishes between allowed, not yet requested, denied, permanently denied, notifications turned off and channel muted, and gives the next step for each.
- If class reminders are on but the exact alarm permission is missing, the app opens the system settings page once.
- The settings page has an entry for the battery optimization allowlist.
