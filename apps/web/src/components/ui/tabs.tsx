import * as TabsPrimitive from '@radix-ui/react-tabs';
import { Children, type ComponentProps } from 'react';
import { cn } from '../../lib/cn.ts';

export const Tabs = TabsPrimitive.Root;

/** 分段按钮：各项等宽，选中底色是一个独立滑块，位置由 styles.css 的 `.dt-segmented` 按选中项算出（最多 5 项）。 */
export function TabsList({ className, children, style, ...props }: ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      className={cn('dt-segmented rounded-full bg-ink/6 p-0.5', className)}
      style={{ ['--dt-segment-count' as string]: Children.count(children), ...style }}
      {...props}
    >
      {children}
    </TabsPrimitive.List>
  );
}

export function TabsTrigger({ className, ...props }: ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        'dt-tab-motion relative inline-flex min-h-tap items-center justify-center rounded-full px-4 text-sm text-ink',
        'data-[state=active]:font-semibold data-[state=active]:text-primary-strong',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-strong',
        className,
      )}
      {...props}
    />
  );
}

export function TabsContent({ className, ...props }: ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className={cn('focus-visible:outline-none', className)} {...props} />;
}
