# 提醒调度

说明提醒如何从数据算出、在各平台如何投递，以及动作如何写回。用户可见的规则见[提醒](../product/reminders.md)。

## 分工

| 位置 | 职责 |
|---|---|
| `packages/core/src/reminders.ts` | 由课次、条目与提醒规则算出触发时刻，合并同一时刻的多次提醒 |
| `packages/core/src/quiet-hours.ts` | 判定勿扰时段，决定顺延或跳过 |
| `packages/core/src/nightly-preview.ts` | 生成每晚预告的标题与正文 |
| `apps/web/src/reminder-collect.ts` | 读库，套用默认课前提醒，汇总成待投递清单 |
| `apps/web/src/reminder-scheduler.ts` | 定时扫描、投递、与原生排定对账、执行动作 |
| `apps/web/src/reminder-bridge.ts` | 调用 Android 插件与 Windows 托盘 |
| `apps/web/src/lib/reminder-actions.ts` | 贪睡、完成与勿扰的语义 |
| `apps/web/src/class-sessions.ts` | 上课静音与进度通知的课次清单 |

core 只做计算，不碰平台。`apps/web/src/useReminders.ts` 只负责随界面挂载与停止调度器。

## 扫描

- 每 30 秒扫描一次，计算未来 14 天内的提醒。
- 每次投递的 key 由提醒 id 与开始时刻组成，通知 id 是 key 的散列。同一次提醒多次扫描得到相同的 id。
- 课程有任意一条提醒记录时，不再套用默认课前提醒，已关闭的记录也算。
- 换学期、改提前量或改勿扰时段会重建调度器。贪睡、勿扰与已投递的记录存在调度器之外的 `reminder-memory.ts`，重建后继续有效，重启应用后清空。

## 投递

| 平台 | 方式 | 应用关闭后 |
|---|---|---|
| Android | 把 14 天内的提醒交给系统闹钟，到点由原生代码弹通知 | 仍送达 |
| Windows | 到点时由界面发系统通知，托盘「提醒」菜单提供动作 | 需要在后台运行 |
| Web | 到点时由页面发浏览器通知 | 不送达 |

### Android 对账

每次扫描后，把结果与原生侧保存的排定比较：

- 清单里没有的撤销，例如已删课、已改时间或落入勿扰时段；
- 缺少的补上，时刻变了的更新；
- 已展示的通知与通知上的贪睡不改动。

重启手机或更新应用后，由 `ReminderBootReceiver` 重新排定，规则见 [Android 插件契约](../../apps/mobile/docs/plugins.contract.md#8-reminderactions)。

### Windows 与 Web 补投

两次扫描之间到点的提醒由下一次扫描补上。睡眠唤醒后，只补最近 5 分钟内到点的。

## 动作

| 动作 | 行为 |
|---|---|
| 贪睡 | 10 分钟后再提醒一次 |
| 勿扰 | 同一课程或条目 60 分钟内不再提醒 |
| 完成 | 写回条目的完成状态，重复的条目只标这一次。课前提醒没有这个动作 |

- 动作集合在 TypeScript、Kotlin 与 Rust 各写一份，改动时三处同步。
- Android 在界面未运行时先执行动作并排队，界面启动后取回，再写入数据库。
- 应用重启后点「完成」，按通知 id 在最近 7 天的提醒中找回对应的那一次。

## 上课静音与进度通知

这两项不走提醒扫描。界面把正在上的和未来 14 天的课次整体交给 `ClassSession` 插件，由原生侧在每个上下课时刻重新计算状态。

## 测试

core 的规则在 `packages/core/test/reminders.test.ts` 与 `quiet-hours.test.ts`，调度在 `apps/web/test/reminder-scheduler.test.ts`。调度器的时钟与平台桥都可以注入，测试不等待真实时间。
