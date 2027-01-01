/** 上课自动静音与进度通知：设置、课程详情与通知正文。 */
import { fail } from './common.ts';

interface NextLesson {
  name: string;
  room: string | null;
  start: string;
}

const withRoom = (text: string, room: string | null): string => (room === null || room === '' ? text : `${text} · ${room}`);

export const classSessionCopy = {
  sectionTitle: '上课时',
  muteLabel: '上课自动静音',
  muteDescription: '上课开启系统勿扰，下课恢复',
  progressLabel: '上课进度通知',
  progressDescription: '显示剩余时间与下一节教室',
  accessLine: (granted: boolean | null) =>
    `勿扰权限：${granted === null ? '正在读取…' : granted ? '已允许' : '未允许，不会静音'}`,
  accessButton: '去允许',
  accessAria: '去系统设置允许勿扰权限',
  accessOpenFailed: fail('打开勿扰权限页', null, '请在系统设置里搜索「勿扰权限」'),
  courseMuteLabel: '上课时自动静音',
  body: (lesson: { room: string | null; end: string }, next: NextLesson | null) =>
    `${withRoom(`${lesson.end} 下课`, lesson.room)}\n${
      next === null ? '今天后面没有课' : `下一节 ${next.start} ${withRoom(next.name, next.room)}`
    }`,
} as const;
