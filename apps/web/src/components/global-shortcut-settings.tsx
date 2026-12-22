import { useEffect, useState, type KeyboardEvent } from 'react';
import { Keyboard } from 'lucide-react';
import { checkGlobalShortcut, globalShortcutOf, type AppSettings } from '@dawn-tick/core';
import { globalShortcutsCopy as copy } from '../copy/settings-global-shortcuts.ts';
import {
  resumeGlobalShortcuts,
  suspendGlobalShortcuts,
  useGlobalShortcutFailures,
  type GlobalShortcutAction,
} from '../lib/global-shortcuts.ts';
import { SettingsSection } from './settings-section.tsx';
import { Button } from './ui/button.tsx';
import { SwitchField } from './ui/controls.tsx';
import { Kbd } from './ui/kbd.tsx';

const MODIFIER_CODES = /^(?:Control|Alt|Shift)(?:Left|Right)$/;

const ITEMS = [
  { action: 'show', field: 'globalShortcutShow', other: 'globalShortcutTodo', otherAction: 'todo' },
  { action: 'todo', field: 'globalShortcutTodo', other: 'globalShortcutShow', otherAction: 'show' },
] as const satisfies readonly {
  action: GlobalShortcutAction;
  field: keyof AppSettings;
  other: keyof AppSettings;
  otherAction: GlobalShortcutAction;
}[];

export interface GlobalShortcutSettingsProps {
  supported: boolean;
  settings: AppSettings;
  onPatch: (patch: Partial<AppSettings>) => Promise<void>;
}

/** 全局快捷键：总开关与两项按键。点按键进入录制，按下组合键即保存。 */
export function GlobalShortcutSettings({ supported, settings, onPatch }: GlobalShortcutSettingsProps) {
  const failures = useGlobalShortcutFailures();
  if (!supported) return null;
  return (
    <SettingsSection title={copy.title} icon={Keyboard} dataRole="global-shortcuts">
      <SwitchField
        label={copy.enableLabel}
        description={copy.enableDescription}
        checked={settings.globalShortcuts}
        onCheckedChange={(value) => void onPatch({ globalShortcuts: value })}
      />
      {settings.globalShortcuts &&
        ITEMS.map((item) => (
          <ShortcutField
            key={item.action}
            label={copy.actions[item.action]}
            value={settings[item.field]}
            taken={settings[item.other]}
            takenBy={copy.actions[item.otherAction]}
            failed={failures.has(item.action)}
            onChange={(keys) => void onPatch({ [item.field]: keys })}
          />
        ))}
    </SettingsSection>
  );
}

interface ShortcutFieldProps {
  label: string;
  value: string;
  /** 另一项已用的按键：两项不能相同 */
  taken: string;
  takenBy: string;
  failed: boolean;
  onChange: (keys: string) => void;
}

function ShortcutField({ label, value, taken, takenBy, failed, onChange }: ShortcutFieldProps) {
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!recording) return;
    suspendGlobalShortcuts();
    return resumeGlobalShortcuts;
  }, [recording]);

  function onKeyDown(event: KeyboardEvent): void {
    if (!recording) return;
    // Tab 照常移走焦点，录制随失焦结束
    if (event.code === 'Tab') return;
    // 录制时的按键不能再触发页面快捷键与返回
    event.preventDefault();
    event.stopPropagation();
    if (event.code === 'Escape') {
      setRecording(false);
      setError(null);
      return;
    }
    if (event.repeat || MODIFIER_CODES.test(event.code)) return;
    const keys = globalShortcutOf(event);
    const problem =
      keys === null ? copy.unsupportedKey : keys === taken ? copy.duplicate(takenBy) : checkGlobalShortcut(keys);
    setError(problem);
    if (keys === null || problem !== null) return;
    setRecording(false);
    if (keys !== value) onChange(keys);
  }

  const message = error ?? (failed && !recording ? copy.occupied : null);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex min-h-tap flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-ink">{label}</span>
        <span className="flex items-center gap-1">
          <Button
            size="sm"
            aria-label={recording ? copy.recording : copy.recordAria(label, value === '' ? copy.unset : value)}
            aria-pressed={recording}
            onClick={() => {
              setError(null);
              setRecording(true);
            }}
            onKeyDown={onKeyDown}
            onBlur={() => {
              setRecording(false);
              setError(null);
            }}
          >
            {recording
              ? copy.recording
              : value === ''
                ? copy.unset
                : value.split('+').map((key) => <Kbd key={key}>{key}</Kbd>)}
          </Button>
          {value !== '' && !recording && (
            <Button variant="ghost" size="sm" aria-label={copy.clearAria(label)} onClick={() => onChange('')}>
              {copy.clear}
            </Button>
          )}
        </span>
      </div>
      {message !== null && (
        <span role="alert" className="text-xs text-danger-strong">
          {message}
        </span>
      )}
    </div>
  );
}
