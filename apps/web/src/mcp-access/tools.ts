/** 外部 AI 能用的工具：从助手动作里挑出数据类的，设置、备份、同步与界面操作一律不给。 */
import {
  AI_QUERY_ACTIONS,
  AI_TIMETABLE_ACTIONS,
  activeSemester,
  dayOfWeek,
  defineAction,
  formatDate,
  objectSchema,
  reqString,
  schema,
  semesterInfo,
  weekOfDate,
  type AiAction,
  type McpServerTool,
} from '@dawn-tick/core';
import { AI_ADJUST_ACTIONS } from '../assistant/actions-adjust.ts';
import { semesterStatsAction } from '../assistant/actions-app.ts';
import { AI_EVENT_ACTIONS } from '../assistant/actions-events.ts';
import type { AssistantContext } from '../assistant/host.ts';
import { mcpAccessModelCopy as copy } from '../copy/mcp-access.ts';

const EXCLUDED: ReadonlySet<string> = new Set(['delete_semester']);
/** 只增加内容、不动已有数据的动作：用户选定了直接写入。没列出的写入都要确认。 */
const ADDITIVE: ReadonlySet<string> = new Set(['create_course', 'add_schedule', 'add_period', 'create_event', 'add_extra_lesson']);

export const CHANGE_STATUS_TOOL = 'get_change_status';

export const getTodayAction = defineAction<AssistantContext, null>({
  name: 'get_today',
  description: copy.today,
  parameters: objectSchema({}),
  risk: 'query',
  parse: () => null,
  preview: () => '',
  async run(_params, context) {
    const semester = await activeSemester(context.storage, context.userId);
    const timeZone = semester?.time_zone ?? context.timeZone;
    const date = formatDate(context.now(), timeZone);
    return {
      date,
      dayOfWeek: dayOfWeek(date),
      timeZone,
      semester: semester === undefined ? null : semesterInfo(semester),
      week: semester === undefined ? null : weekOfDate(date, semester.start_date),
    };
  },
});

/** 对外开放的动作；`danger` 与 `external` 不会出现在里面。 */
export const ACCESS_ACTIONS: readonly AiAction<AssistantContext>[] = [
  getTodayAction,
  ...[...AI_QUERY_ACTIONS, semesterStatsAction, ...AI_TIMETABLE_ACTIONS, ...AI_EVENT_ACTIONS, ...AI_ADJUST_ACTIONS].filter(
    (action) => !EXCLUDED.has(action.name) && (action.risk === 'query' || action.risk === 'write'),
  ),
];

/** 这次写入能否不经确认。新建学期默认会切换当前学期，只有明确不切换时才算纯新增。 */
export function isDirectWrite(name: string, args: Readonly<Record<string, unknown>>): boolean {
  return ADDITIVE.has(name) || (name === 'create_semester' && args['active'] === false);
}

function toolOf(action: AiAction<AssistantContext>): McpServerTool {
  const read = action.risk === 'query';
  const additive = ADDITIVE.has(action.name);
  const note = read ? '' : action.name === 'create_semester' ? copy.semesterNote : additive ? copy.directNote : copy.confirmNote;
  return {
    name: action.name,
    description: `${action.description}${note}`,
    inputSchema: action.parameters,
    annotations: { readOnlyHint: read, ...(read ? {} : { destructiveHint: !additive }), openWorldHint: false },
  };
}

export const ACCESS_TOOLS: readonly McpServerTool[] = [
  ...ACCESS_ACTIONS.map(toolOf),
  {
    name: CHANGE_STATUS_TOOL,
    description: copy.status,
    inputSchema: objectSchema({ id: schema.string(copy.statusId) }, ['id']),
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
];

export const changeIdOf = (args: Readonly<Record<string, unknown>>): string => reqString(args, 'id');
