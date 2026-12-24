/** 翻页滑动的位移与时长；时长与 styles.css 的 --dt-motion-slow 一致。 */
export const SLIDE_DISTANCE = 28;
export const SLIDE_DURATION = 220;

/** 脚本播放的动画要自己遵守动效设置：样式里的停用规则管不到 Web Animations。 */
export function motionEnabled(setting: string | undefined, prefersReduced: boolean): boolean {
  if (setting === 'off') return false;
  return setting === 'full' || !prefersReduced;
}

export interface PagePosition {
  /** 所在的视图：周或日 */
  scope: 'week' | 'today';
  /** 视图内的日期（YYYY-MM-DD），按字典序比较先后 */
  date: string;
}

/** 新页从哪一侧进入：1 从右，-1 从左，0 不动。日视图排在周视图右边。 */
export function slideDirection(from: PagePosition, to: PagePosition): -1 | 0 | 1 {
  if (from.scope !== to.scope) return to.scope === 'today' ? 1 : -1;
  if (from.date === to.date) return 0;
  return to.date > from.date ? 1 : -1;
}
