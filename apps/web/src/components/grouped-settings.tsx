import { createContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react';
import { cn } from '../lib/cn.ts';
import { useBackHandler } from '../lib/use-back.ts';
import { useMediaQuery } from '../lib/use-media.ts';
import { searchSettings, type SettingHit, type SettingTarget } from '../screens/settings-search.ts';
import { BadgeDot } from './ui/badge-dot.tsx';
import { Input } from './ui/input.tsx';
import { settingsPageCopy } from '../copy/settings-page.ts';

/**
 * 设置类页面的分组导航外壳：桌面左列分组、右列内容；移动端首页清单 + 点进子页。
 *
 * 为什么不继续用手风琴：卡片多、内容高时，展开/收起必然改变页面高度，切换会「跳」；
 * 分组导航一次只渲染一个分组，高度天然稳定，也天然做到了懒挂载（只挂载当前分组）。
 *
 * 交互约定：
 * - 桌面（≥1024px）：左列常驻，点分组换右侧内容，默认选第一组；
 * - 移动端：先显示分组清单，点进子页（只渲染该组内容），顶上「返回设置列表」回到清单；
 * - 分组内容由调用方提供，组件只负责导航、标题与返回，不关心配置项本身。
 */
/**
 * 分组内容此刻是否在用户眼前：窄屏停在分组列表时内容仍挂载（保留表单状态）但被藏起，
 * 这时内容里的 Esc / 返回键登记应让位给页面返回。
 */
export const GroupVisibleContext = createContext(true);

export interface SettingsGroup {
  id: string;
  title: string;
  /** 清单里的一行摘要，例如「清爽学院 · 跟随系统」 */
  summary: string;
  icon?: LucideIcon;
  /** 有值时显示圆点，内容供读屏朗读 */
  badge?: string | undefined;
  /** 该分组的配置内容（只在选中时挂载） */
  content: ReactNode;
}

/** 打开某个分组；给出 `setting` 时再滚动到名称对应的那一项。 */
export interface GroupOpenRequest {
  id: string;
  nonce: number;
  setting?: string | undefined;
}

/** 清单里带小标题的一段；没有分组的段不显示。 */
export interface SettingsNavSection {
  id: string;
  title: string;
  groups: readonly SettingsGroup[];
}

export interface GroupedSettingsProps {
  /** 页面标题，例如「设置」 */
  pageTitle: string;
  /** 分组清单的无障碍名称 */
  ariaLabel: string;
  /** 分段的分组清单 */
  sections: readonly SettingsNavSection[];
  /**
   * 外部请求打开某个分组（如扫一扫配对后直达「局域网同步」）。
   * `nonce` 每次变化都会重新应用，方便重复请求同一组。
   */
  openRequest?: GroupOpenRequest | null;
  /** 搜索选中一项：由上层发回打开请求 */
  onOpenSetting: (target: SettingTarget) => void;
  /** 分组清单末尾的附加入口（帮助页），不参与分组切换与计数 */
  extraNav?: ReactNode;
  /** 页面标识：记下当前分组，从帮助页返回时回到这一组 */
  memoryKey?: string;
}

/** 各设置类页面当前打开的分组（null = 移动端清单页）。 */
const openGroups = new Map<string, string | null>();

export function openGroupOf(memoryKey: string): string | null {
  return openGroups.get(memoryKey) ?? null;
}

/** 把名称对应的那一项滚动到眼前；没有找到（如这个平台不显示）时停在分组开头。 */
function revealSetting(root: HTMLElement | null, setting: string): void {
  // 标题后面可能跟着数量或格式说明，只比较节点自己的文字
  const target = [...(root?.querySelectorAll<HTMLElement>('h3, label, span, button, summary') ?? [])].find(
    (node) =>
      node.getAttribute('aria-label') === setting ||
      [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent?.trim() === setting),
  );
  target?.scrollIntoView?.({ block: 'center' });
}

function SearchHits({ hits, onOpen }: { hits: readonly SettingHit[]; onOpen: (target: SettingTarget) => void }) {
  if (hits.length === 0) {
    return (
      <p className="px-2 py-2 text-sm text-muted" role="status">
        {settingsPageCopy.search.empty}
      </p>
    );
  }
  return hits.map((hit) => (
    <button
      key={`${hit.group}:${hit.setting ?? ''}`}
      type="button"
      data-role="settings-search-hit"
      className="dt-nav-item flex min-h-tap flex-col justify-center rounded-lg px-2.5 py-1.5 text-left hover:bg-surface-muted"
      onClick={() => onOpen(hit)}
    >
      <span className="text-sm text-ink">{hit.label}</span>
      <span className="text-2xs leading-tight text-muted">{hit.where}</span>
    </button>
  ));
}

export function GroupedSettings({
  pageTitle,
  ariaLabel,
  sections,
  openRequest = null,
  onOpenSetting,
  extraNav,
  memoryKey,
}: GroupedSettingsProps) {
  /** null = 移动端还在清单页；桌面下 null 视为第一组 */
  const [activeId, setActiveId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const contentRef = useRef<HTMLDivElement | null>(null);
  const groups = sections.flatMap((section) => section.groups);
  const active = groups.find((group) => group.id === activeId) ?? groups[0];
  const navVisibleOnMobile = activeId === null;
  // 桌面两栏没有「清单页」这一级；移动端在分组里时 Esc / 返回键回清单
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  useBackHandler(!isDesktop && activeId !== null, () => setActiveId(null));

  useEffect(() => {
    if (memoryKey === undefined) return;
    openGroups.set(memoryKey, activeId);
  }, [memoryKey, activeId]);

  useEffect(() => {
    if (openRequest === null) return;
    setActiveId(openRequest.id);
    setQuery('');
    if (openRequest.setting === undefined) return;
    const { setting } = openRequest;
    // 分组内容在下一次渲染才挂上
    const timer = setTimeout(() => revealSetting(contentRef.current, setting), 50);
    return () => clearTimeout(timer);
  }, [openRequest]);

  const hits = useMemo(() => (query.trim() === '' ? null : searchSettings(query)), [query]);

  return (
    <div className="flex flex-col gap-4 desktop:flex-row desktop:items-start">
      <nav
        aria-label={ariaLabel}
        className={cn(
          // 参考 CC Switch：窄侧栏 + 分组列表，选中项整行高亮
          'flex flex-col gap-0.5 p-1 desktop:w-56 desktop:shrink-0 desktop:border-r desktop:border-line desktop:pr-2',
          !navVisibleOnMobile && 'hidden desktop:flex',
        )}
      >
        <h1 className="px-2 pb-2 text-base font-semibold text-ink desktop:text-lg">{pageTitle}</h1>
        <Input
          type="search"
          className="mb-1"
          data-role="settings-search"
          aria-label={settingsPageCopy.search.label}
          placeholder={settingsPageCopy.search.placeholder}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            const first = hits?.[0];
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && first !== undefined) onOpenSetting(first);
          }}
        />
        {hits !== null && <SearchHits hits={hits} onOpen={onOpenSetting} />}
        {hits === null && sections.filter((section) => section.groups.length > 0).map((section) => (
          <div key={section.id} role="group" aria-label={section.title} data-role="settings-nav-section" className="flex flex-col gap-0.5 pb-2">
            <span className="px-2.5 pt-1 text-xs text-muted" aria-hidden>
              {section.title}
            </span>
            {section.groups.map((group) => {
              const selected = active?.id === group.id;
              return (
                <button
                  key={group.id}
                  type="button"
                  data-role="settings-nav-item"
                  data-group={group.id}
                  aria-current={selected ? 'page' : undefined}
                  className={cn(
                    'dt-nav-item flex min-h-tap items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left',
                    selected ? 'dt-selected' : 'hover:bg-surface-muted',
                  )}
                  onClick={() => setActiveId(group.id)}
                >
                  {group.icon !== undefined && <group.icon className={cn('size-4 shrink-0', !selected && 'text-ink')} aria-hidden />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-ink">{group.title}</span>
                    <span className="block truncate text-2xs font-normal leading-tight text-muted">{group.summary}</span>
                  </span>
                  {group.badge !== undefined && <BadgeDot label={group.badge} />}
                  <ChevronRight className="size-4 shrink-0 text-muted desktop:hidden" aria-hidden />
                </button>
              );
            })}
          </div>
        ))}
        {hits === null && extraNav}
      </nav>

      <section
        aria-label={active?.title ?? pageTitle}
        className={cn('min-w-0 flex-1', navVisibleOnMobile && 'hidden desktop:block')}
      >
        <div className="flex items-center gap-2 pb-3 desktop:hidden">
          <button
            type="button"
            data-role="settings-nav-back"
            aria-label={settingsPageCopy.backToListAria(pageTitle)}
            className="dt-nav-item flex min-h-tap items-center gap-1 rounded-lg px-2 py-1 text-sm text-primary-strong"
            onClick={() => setActiveId(null)}
          >
            <ChevronLeft className="size-4" aria-hidden />
            {settingsPageCopy.backButton}
          </button>
          <h2 className="min-w-0 truncate text-base font-semibold text-ink">{active?.title}</h2>
        </div>
        <h2 className="hidden pb-3 text-base font-semibold text-ink desktop:block">{active?.title}</h2>
        <div ref={contentRef} className="flex min-w-0 flex-col gap-3">
          <GroupVisibleContext.Provider value={isDesktop || !navVisibleOnMobile}>{active?.content}</GroupVisibleContext.Provider>
        </div>
      </section>
    </div>
  );
}
