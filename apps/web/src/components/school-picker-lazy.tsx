import type { SchoolPickerProps } from './school-picker.tsx';
import { lazyScreen } from './lazy-screen.tsx';

/** 选校列表连同学校目录（约 400 KB）只在打开选校界面时加载。 */
export const SchoolPicker = lazyScreen<SchoolPickerProps>(async () => (await import('./school-picker.tsx')).SchoolPicker);
