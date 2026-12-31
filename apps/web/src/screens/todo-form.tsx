import { useEffect, useRef, useState } from 'react';
import {
  createEvent,
  dateWallClockToEpoch,
  deleteEvent,
  firstRepeatDate,
  formatDate,
  isDateRepeat,
  isRepeating,
  MAX_PERIODS,
  MAX_WEEKS,
  periodsForClockRange,
  saveEventSteps,
  updateEvent,
  weeksToMask,
  type EventRow,
  type RemovedRow,
  type SemesterRow,
  type Storage,
  type TimeSlotRow,
} from '@dawn-tick/core';
import { logDebug, logError, logInfo } from '../log.ts';
import { useBusyAction } from '../lib/busy.ts';
import { periodClockOf } from '../lib/period-clock.ts';
import { errorMessage } from '../lib/errors.ts';
import { useFieldSuggestions } from '../lib/use-field-suggestions.ts';
import { skipOccurrence } from '../lib/skip-occurrence.ts';
import { toastDeleted, toastUndoable } from '../lib/undo-delete.ts';
import { chooseAction } from '../components/ui/confirm-dialog.tsx';
import { reviewPlanCopy } from '../copy/review-plan.ts';
import { examImportCopy } from '../copy/exam-import.ts';
import { eventDeleteCopy } from '../copy/event-delete.ts';
import { todoFormCopy } from '../copy/todo-form.ts';
import { FormSurface, type FormContainer } from '../components/ui/sheet.tsx';
import { toast } from '../components/ui/toaster.tsx';
import {
  addStepsOrUndo,
  blankTodoForm,
  clampWeeks,
  createEventWithReminder,
  eventTypeFor,
  kindDefaults,
  loadEventAdvances,
  newStep,
  quickAddPatch,
  repeatRuleOf,
  repeatsWeekly,
  repeatUntilProblem,
  showsSteps,
  syncEventReminders,
  sharedTextFields,
  todoFormOnCreate,
  todoFormFromEvent,
  type EventFormKind,
  type TodoFormState,
} from './todo-form-model.ts';
import { KIND_LABEL } from './todo-form/section-props.ts';
import { QuickAddField } from './todo-form/quick-add-field.tsx';
import { TodoBasicFields } from './todo-form/basic-fields.tsx';
import { TodoTimeFields } from './todo-form/time-fields.tsx';
import { TodoLabFields } from './todo-form/lab-fields.tsx';
import { TodoDateRepeatFields } from './todo-form/date-repeat-fields.tsx';
import { TodoRepeatFields } from './todo-form/repeat-fields.tsx';
import { TodoStepsFields } from './todo-form/steps-fields.tsx';
import { TodoDetailFields } from './todo-form/detail-fields.tsx';
import { TodoFooter } from './todo-form/footer.tsx';
import { AiEventDialog } from './todo-form/ai-event-dialog.tsx';
import { ExamImportDialog } from './exam-import/exam-import-dialog.tsx';
import { ReviewPlanDialog } from './todo-form/review-plan-dialog.tsx';
import type { AppData } from '../data.ts';
import { featureVisible } from '../channel.ts';
import { aiCopy } from '../copy/settings-ai.ts';
import { Button } from '../components/ui/button.tsx';

/** 待办类型：日程 / 作业 / 考试 / 实验。 */
export type { EventFormKind } from './todo-form-model.ts';

export interface TodoFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  storage: Storage;
  userId: string;
  semesterId: string;
  timeZone: string;
  /** 预设类型；打开时可在表单里改 */
  kind?: EventFormKind;
  semester?: SemesterRow | null;
  /** 新建时的默认日期（正在查看的那天）；缺省为今天 */
  defaultDate?: string | null;
  /** 新建时预选的关联课程；为空时沿用草稿 */
  courseId?: string | null;
  /** 供关联课程选择 */
  courses?: ReadonlyArray<{ id: string; name: string }>;
  /** 节次表：自定义时间时按重叠关系回填节次 */
  slots?: readonly TimeSlotRow[];
  /** 传入即进入详情编辑：字段按该条回填，保存写回同一条 */
  editing?: EventRow | null;
  /** 从重复日程的哪一次打开的：删除时可以只跳过这一次 */
  editingDate?: string | null;
  /** 正在编辑的条目已有的步骤 */
  editingSteps?: readonly EventRow[];
  /** 课表与已有安排：给出后考试可以安排复习 */
  planData?: AppData | null;
  /** 从其他应用分享来的文字：新建时填进标题与备注，开放 AI 时一并打开「用 AI 生成」 */
  sharedText?: string | null;
  onCreated: () => void;
  /** 容器形态由挂载处按断点决定：移动端底部 Sheet，桌面端居中 Dialog */
  container?: FormContainer;
}

/** 节次输入取整到 1..MAX_PERIODS，非法时用兜底值。 */
function toPeriod(value: string, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(MAX_PERIODS, Math.max(1, Math.round(parsed)));
}

export function TodoForm({
  open,
  onOpenChange,
  storage,
  userId,
  semesterId,
  timeZone,
  kind = 'todo',
  courseId: presetCourseId = null,
  semester = null,
  defaultDate: viewedDate = null,
  courses = [],
  slots = [],
  editing = null,
  editingDate = null,
  editingSteps = [],
  planData = null,
  sharedText = null,
  onCreated,
  container = 'dialog',
}: TodoFormProps) {
  const totalWeeks = semester?.total_weeks ?? null;
  const [form, setForm] = useState(() => blankTodoForm(kind, formatDate(Date.now(), timeZone), totalWeeks));
  /** 上一次打开是编辑或分享来的内容：再新建时不能带着那一条的内容 */
  const afterEdit = useRef(false);
  /** 新建草稿的默认日期；跨天后据此认出没改过的日期 */
  const defaultDate = useRef(form.dueDate);
  /** 上次从课程详情带入的课程：下一次普通新建不再沿用 */
  const lastPreset = useRef<string | null>(null);
  const update = (patch: Partial<TodoFormState>): void => setForm((previous) => ({ ...previous, ...patch }));
  const [aiOpen, setAiOpen] = useState(false);
  const [examImportOpen, setExamImportOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const {
    kind: current,
    title,
    courseId,
    dueDate,
    dueTime,
    advances,
    location,
    seatNo,
    note,
    labWeekday,
    labPeriodStart,
    labPeriodEnd,
    labWeeks,
    customTime,
    startTime,
    endTime,
    showInTimetable,
  } = form;
  const switches = { countdown: form.countdown, manualDone: form.manualDone };
  /** 保存/删除/复制共用一份提交态：busy 期间按钮转圈、重复触发被忽略 */
  const { busy, run } = useBusyAction();

  const { places } = useFieldSuggestions(storage, open);

  const isExam = current === 'exam';
  const isLab = current === 'lab';
  const isHomework = current === 'homework';

  /** 每次打开都回到调用方指定的类型与默认开关；编辑时按该条回填，避免沿用上一次的选择。 */
  useEffect(() => {
    if (!open) return;
    if (editing === null) {
      const today = viewedDate ?? formatDate(Date.now(), timeZone);
      const context = {
        kind,
        today,
        defaultDate: defaultDate.current,
        afterEdit: afterEdit.current || sharedText !== null,
        totalWeeks,
        courseId: presetCourseId,
      };
      // 手动改过的草稿日期一直保留；没改过的才换成这次的默认日期
      const replaced = context.afterEdit || form.dueDate === defaultDate.current;
      const carried = lastPreset.current;
      lastPreset.current = presetCourseId;
      setForm((previous) => ({
        ...todoFormOnCreate(
          carried !== null && previous.courseId === carried ? { ...previous, courseId: '' } : previous,
          context,
        ),
        ...(sharedText === null ? {} : sharedTextFields(sharedText)),
      }));
      setAiOpen(sharedText !== null && featureVisible('ai'));
      // 分享来的内容不当草稿留给下一次新建
      afterEdit.current = sharedText !== null;
      if (replaced) defaultDate.current = today;
      return;
    }
    afterEdit.current = true;
    setForm(todoFormFromEvent(editing, { timeZone, totalWeeks, now: Date.now(), steps: editingSteps }));
    let cancelled = false;
    void loadEventAdvances(storage, editing.id).then((loaded) => {
      if (cancelled) return;
      setForm((previous) => ({ ...previous, advances: loaded, advanceLoading: false }));
    }).catch((cause: unknown) => {
      logError('todo', '读取条目提醒失败', { message: errorMessage(cause), id: editing.id });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, kind, editing, presetCourseId]);

  /** 切换类型时把开关恢复成该类型的默认值。 */
  function changeKind(next: EventFormKind): void {
    update(kindDefaults(next));
  }

  /** 提交入口：先过一遍空标题守卫，再进统一的 busy/蒙版保护。 */
  async function submit(): Promise<void> {
    if (title.trim().length === 0 || repeatUntilProblem(form) !== null) return;
    await run(todoFormCopy.saving(KIND_LABEL[current]), saveTodo);
  }

  async function saveTodo(): Promise<void> {
    try {
      const linked = courseId.length > 0;
      const derived = customTime && isLab ? periodsForClockRange(slots, startTime, endTime) : null;
      // 节次只写数字：自定义时间算不出重叠节次、或输入不是数字时，退回该条原有节次
      const fallbackPeriod = editing?.period_start ?? 1;
      const timetable = isLab || showInTimetable;
      const periodStart = isLab
        ? (derived?.periodStart ?? toPeriod(labPeriodStart, fallbackPeriod))
        : null;
      const periodEnd = isLab
        ? Math.max(periodStart ?? 1, derived?.periodEnd ?? toPeriod(labPeriodEnd, periodStart ?? 1))
        : null;
      // 实验按节次上课：起止时间取自作息表，缺这几节时退回表单里的时刻
      const clock = customTime
        ? { startTime, endTime }
        : periodStart === null
          ? null
          : periodClockOf(slots, periodStart, periodEnd ?? periodStart);
      const weeks = repeatsWeekly(form) ? clampWeeks(labWeeks, totalWeeks) : [];
      const rule = repeatRuleOf(form);
      const weeksMask = weeks.length > 0 ? weeksToMask(weeks) : null;
      // 重复的作业没有「首次日期」输入，取第一个所选周次的那一天
      const firstDate =
        isHomework && weeksMask !== null && semester !== null ? firstRepeatDate(weeksMask, labWeekday, semester) : null;
      const onDate = firstDate ?? dueDate;
      const at = dateWallClockToEpoch(onDate, clock?.startTime ?? dueTime, timeZone);
      const endAt = clock === null ? null : dateWallClockToEpoch(onDate, clock.endTime, timeZone);
      logDebug('todo', '开始保存待办', {
        editing: editing?.id ?? null,
        type: current,
        date: onDate,
        time: customTime ? `${startTime}-${endTime}` : dueTime,
        customTime,
        linked,
        countdown: switches.countdown,
        manualDone: switches.manualDone,
        periodStart,
        periodEnd,
        repeat: weeks.length,
      });
      if (editing !== null) {
        // 只写列名（snake_case），避免 camelCase 与列名同时出现把行写脏
        await updateEvent(storage, editing.id, {
          type: eventTypeFor(current, linked),
          title: title.trim(),
          semester_id: semesterId,
          on_date: onDate,
          start_at: at,
          end_at: endAt,
          due_at: isHomework || (linked && !isExam) ? (customTime ? endAt ?? at : at) : null,
          subject: linked ? courseId : null,
          location: isExam || isLab ? (location.trim().length > 0 ? location.trim() : null) : null,
          seat_no: isExam ? (seatNo.trim().length > 0 ? seatNo.trim() : null) : null,
          note: note.trim().length > 0 ? note.trim() : null,
          countdown: switches.countdown ? 1 : 0,
          manual_done: switches.manualDone ? 1 : 0,
          start_time: customTime ? startTime : null,
          end_time: customTime ? endTime : null,
          period_start: periodStart,
          period_end: periodEnd,
          weeks_mask: weeksMask,
          priority: form.priority,
          repeat_freq: rule.repeatFreq,
          repeat_until: rule.repeatUntil,
          as_day_of_week: weeksMask === null ? null : labWeekday,
          nature: isLab ? 'lab' : editing.nature,
          show_in_timetable: timetable ? 1 : 0,
        });
        await saveEventSteps(storage, { id: editing.id, userId, semesterId }, form.steps);
        if (form.advanceTouched) await syncEventReminders(storage, userId, editing.id, advances);
        logInfo('todo', '已保存待办', { id: editing.id, kind: current });
        toast.success(todoFormCopy.saved(KIND_LABEL[current], title.trim()));
        onCreated();
        onOpenChange(false);
        return;
      }
      let createdId: string;
      if (isLab) {
        createdId = await createEventWithReminder(storage, {
          userId,
          type: 'lab',
          title: title.trim(),
          semesterId,
          onDate,
          startAt: at,
          endAt,
          nature: 'lab',
          subject: linked ? courseId : null,
          location: location.trim().length > 0 ? location.trim() : null,
          note: note.trim().length > 0 ? note.trim() : null,
          priority: form.priority,
          ...rule,
          countdown: switches.countdown,
          manualDone: switches.manualDone,
          startTime: customTime ? startTime : null,
          endTime: customTime ? endTime : null,
          periodStart,
          periodEnd,
          weeksMask,
          asDayOfWeek: weeksMask === null ? null : labWeekday,
          showInTimetable: timetable,
        }, advances);
      } else {
        createdId = await createEventWithReminder(storage, {
          userId,
          type: eventTypeFor(current, linked),
          title: title.trim(),
          semesterId,
          onDate,
          startAt: at,
          endAt,
          dueAt: isHomework || (linked && !isExam) ? (customTime ? endAt ?? at : at) : null,
          subject: linked ? courseId : null,
          location: isExam ? (location.trim().length > 0 ? location.trim() : null) : null,
          seatNo: isExam ? (seatNo.trim().length > 0 ? seatNo.trim() : null) : null,
          note: note.trim().length > 0 ? note.trim() : null,
          priority: form.priority,
          ...rule,
          countdown: switches.countdown,
          manualDone: switches.manualDone,
          startTime: customTime ? startTime : null,
          endTime: customTime ? endTime : null,
          weeksMask,
          asDayOfWeek: weeksMask === null ? null : labWeekday,
          showInTimetable: timetable,
        }, advances);
      }
      await addStepsOrUndo(storage, { id: createdId, userId, semesterId }, form.steps);
      logInfo('todo', '已添加待办', { id: createdId, kind: current });
      toast.success(todoFormCopy.added(KIND_LABEL[current], title.trim()));
      update({ title: '', note: '', location: '', seatNo: '', steps: [], dueDate: defaultDate.current });
      onCreated();
      onOpenChange(false);
    } catch (cause: unknown) {
      // 保存失败要看得见：写日志 + 弹提示，不再静默
      const message = errorMessage(cause);
      logError('todo', '保存失败', { message, type: current, editing: editing?.id ?? null });
      toast.error(todoFormCopy.saveFailed(message));
    }
  }

  /** 删除当前待办：详情页 footer 的 danger 入口，确认后删除并关闭。 */
  async function remove(): Promise<void> {
    if (editing === null) return;
    const target = editing;
    const name = target.title;
    const byDate = isDateRepeat(target);
    const choice = await chooseAction({
      title: todoFormCopy.deleteTitle,
      description: byDate ? eventDeleteCopy.allDescription(name) : todoFormCopy.deleteDescription(name, isRepeating(target)),
      confirmLabel: byDate ? eventDeleteCopy.allButton : todoFormCopy.deleteConfirmButton,
      ...(byDate && editingDate !== null ? { alternativeLabel: eventDeleteCopy.skipButton(editingDate) } : {}),
    });
    if (choice === 'cancel') return;
    if (choice === 'alternative' && editingDate !== null) {
      await run(eventDeleteCopy.skipping, async () => {
        try {
          const restore = await skipOccurrence(storage, target, editingDate);
          logInfo('todo', '已跳过一次重复日程', { id: target.id, date: editingDate });
          toastUndoable(eventDeleteCopy.skipped(name, editingDate), restore, onCreated);
          onCreated();
          onOpenChange(false);
        } catch (cause: unknown) {
          const message = errorMessage(cause);
          logError('todo', '跳过重复日程失败', { message, id: target.id });
          toast.error(eventDeleteCopy.skipFailed(message));
        }
      });
      return;
    }
    await run(todoFormCopy.deleting, async () => {
      try {
        const removed: RemovedRow[] = [];
        await deleteEvent(storage, target.id, { removed });
        logInfo('todo', '已删除待办', { id: target.id, kind: current });
        toastDeleted(todoFormCopy.deleted(name), { storage, removed, onRestored: onCreated });
        onCreated();
        onOpenChange(false);
      } catch (cause: unknown) {
        const message = errorMessage(cause);
        logError('todo', '删除失败', { message, id: target.id });
        toast.error(todoFormCopy.deleteFailed(message));
      }
    });
  }

  /** 复制当前这一条：新建一条同名「副本」，其余字段照抄。 */
  async function copyOne(): Promise<void> {
    if (editing === null) return;
    const target = editing;
    const copyTitle = todoFormCopy.copyTitle(target.title);
    await run(todoFormCopy.copying, async () => {
      try {
        const copied = await createEvent(storage, {
          userId,
          type: target.type,
          title: copyTitle,
          semesterId: target.semester_id,
          onDate: target.on_date,
          startAt: target.start_at,
          endAt: target.end_at,
          dueAt: target.due_at,
          subject: target.subject,
          location: target.location,
          seatNo: target.seat_no,
          note: target.note,
          priority: target.priority,
          repeatFreq: target.repeat_freq ?? null,
          repeatUntil: target.repeat_until ?? null,
          countdown: target.countdown === 1,
          manualDone: target.manual_done === 1,
          nature: target.nature,
          periodStart: target.period_start,
          periodEnd: target.period_end,
          weeksMask: target.weeks_mask,
          asDayOfWeek: target.as_day_of_week,
          startTime: target.start_time,
          endTime: target.end_time,
          showInTimetable: target.show_in_timetable === 1,
        });
        await addStepsOrUndo(
          storage,
          { id: String(copied['id']), userId, semesterId: target.semester_id },
          editingSteps.map((step) => newStep(step.title)),
        );
        toast.success(todoFormCopy.copied(copyTitle));
        onCreated();
        onOpenChange(false);
      } catch (cause: unknown) {
        const message = errorMessage(cause);
        logError('todo', '复制失败', { message, id: target.id });
        toast.error(todoFormCopy.copyFailed(message));
      }
    });
  }

  const linkedCourseId = courseId.length > 0 ? courseId : null;
  const clockPeriods = customTime ? periodsForClockRange(slots, startTime, endTime) : null;

  return (
    <FormSurface
      open={open}
      onOpenChange={onOpenChange}
      container={container}
      title={editing === null ? todoFormCopy.createTitle : todoFormCopy.editTitle}
      description={editing === null ? todoFormCopy.createDescription : todoFormCopy.editDescription}
      contentAttrs={{ 'data-role': 'todo-form' }}
    >
      {editing === null && (
        <QuickAddField
          open={open}
          timeZone={timeZone}
          semesterStart={semester?.start_date ?? null}
          courses={courses}
          slots={slots}
          onParsed={(result) => setForm((previous) => ({ ...previous, ...quickAddPatch(previous, result) }))}
        />
      )}
      {editing === null && featureVisible('ai') && (
        <>
          <Button
            size="sm"
            variant="secondary"
            className="self-start"
            data-role="todo-ai"
            onClick={() => setAiOpen(true)}
          >
            {aiCopy.generateButton}
          </Button>
          <AiEventDialog
            open={aiOpen}
            onOpenChange={setAiOpen}
            initialText={sharedText}
            storage={storage}
            userId={userId}
            semesterId={semesterId}
            timeZone={timeZone}
            onCreated={() => {
              onCreated();
              onOpenChange(false);
            }}
          />
        </>
      )}
      {editing === null && isExam && semester !== null && (
        <>
          <Button
            size="sm"
            variant="secondary"
            className="self-start"
            data-role="todo-exam-import"
            onClick={() => setExamImportOpen(true)}
          >
            {examImportCopy.openButton}
          </Button>
          <ExamImportDialog
            open={examImportOpen}
            onOpenChange={setExamImportOpen}
            storage={storage}
            userId={userId}
            semester={semester}
            timeZone={timeZone}
            slots={slots}
            courses={courses}
            onImported={() => {
              onCreated();
              onOpenChange(false);
            }}
          />
        </>
      )}
      <TodoBasicFields form={form} update={update} courses={courses} onChangeKind={changeKind} />
      <TodoTimeFields form={form} update={update} />
      {current === 'todo' && <TodoDateRepeatFields form={form} update={update} semester={semester} />}
      {isHomework && (
        <TodoRepeatFields
          kind="homework"
          form={form}
          update={update}
          totalWeeks={totalWeeks ?? MAX_WEEKS}
          semester={semester}
        />
      )}
      {isLab && (
        <TodoLabFields
          form={form}
          update={update}
          totalWeeks={totalWeeks ?? MAX_WEEKS}
          semester={semester}
          slots={slots}
          clockPeriods={clockPeriods}
        />
      )}
      {showsSteps(form) && <TodoStepsFields form={form} update={update} />}
      <TodoDetailFields form={form} update={update} places={places} />
      {isExam && editing !== null && planData !== null && dueDate > formatDate(Date.now(), timeZone) && (
        <>
          <Button
            size="sm"
            variant="secondary"
            className="self-start"
            data-role="todo-review-plan"
            onClick={() => setPlanOpen(true)}
          >
            {reviewPlanCopy.openButton}
          </Button>
          <ReviewPlanDialog
            open={planOpen}
            onOpenChange={setPlanOpen}
            storage={storage}
            userId={userId}
            semesterId={semesterId}
            data={planData}
            exam={{ id: editing.id, title: title.trim(), date: dueDate, courseId: linkedCourseId }}
            onCreated={onCreated}
          />
        </>
      )}
      <TodoFooter
        editingTitle={editing === null ? null : editing.title}
        busy={busy}
        canSave={title.trim().length > 0 && repeatUntilProblem(form) === null}
        onRemove={() => void remove()}
        onCancel={() => onOpenChange(false)}
        onCopy={() => void copyOne()}
        onSave={() => void submit()}
      />
    </FormSurface>
  );
}
