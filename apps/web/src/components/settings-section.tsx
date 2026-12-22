import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Card } from './ui/card.tsx';

/** 一个设置分组的内容卡片：统一各项之间的间距。 */
export function SettingsPane({ children }: { children: ReactNode }) {
  return <Card className="flex flex-col gap-4 p-4">{children}</Card>;
}

export interface SettingsSectionProps {
  /** 分组只有一节、或内容自带标题时不写 */
  title?: string;
  icon?: LucideIcon;
  badge?: ReactNode;
  dataRole?: string;
  children: ReactNode;
}

/** 分组内的小节：相关的项放在一起，节与节之间用分隔线，不再套卡片。 */
export function SettingsSection({ title, icon: Icon, badge, dataRole, children }: SettingsSectionProps) {
  return (
    <section
      className="flex min-w-0 flex-col gap-3 border-t border-line pt-4 first:border-t-0 first:pt-0"
      aria-label={title}
      data-role={dataRole}
    >
      {title !== undefined && (
        <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
          {Icon !== undefined && <Icon className="size-4" aria-hidden />}
          {title}
          {badge !== undefined && <span className="text-xs font-normal text-muted">{badge}</span>}
        </h3>
      )}
      {children}
    </section>
  );
}
