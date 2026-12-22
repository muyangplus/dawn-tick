import { BellOff } from 'lucide-react';
import { classSessionCopy } from '../copy/class-session.ts';
import { SwitchField } from './ui/controls.tsx';

/** 课程详情里的「上课时自动静音」：关闭后把课程记进不静音的名单。 */
export function CourseMuteField({
  courseId,
  excluded,
  onChange,
}: {
  courseId: string;
  excluded: readonly string[];
  onChange: (excluded: string[]) => Promise<void>;
}) {
  const others = excluded.filter((id) => id !== courseId);
  return (
    <SwitchField
      label={classSessionCopy.courseMuteLabel}
      icon={BellOff}
      checked={others.length === excluded.length}
      onCheckedChange={(checked) => void onChange(checked ? others : [...others, courseId])}
      ariaLabel={classSessionCopy.courseMuteLabel}
      dataRole="course-mute-switch"
    />
  );
}
