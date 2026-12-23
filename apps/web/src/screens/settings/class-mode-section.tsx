import { useCallback, useEffect, useState } from 'react';
import type { AppSettings } from '@dawn-tick/core';
import { openDndSettings, readDndAccess } from '../../class-sessions.ts';
import { SettingsSection } from '../../components/settings-section.tsx';
import { Button } from '../../components/ui/button.tsx';
import { SwitchField } from '../../components/ui/controls.tsx';
import { StatusLine } from '../../components/ui/status-line.tsx';
import { toast } from '../../components/ui/toaster.tsx';
import { classSessionCopy } from '../../copy/class-session.ts';

/** 上课自动静音与进度通知；静音开着时显示勿扰权限，从系统设置回来后重新读取。 */
export function ClassModeSection({
  settings,
  onPatch,
}: {
  settings: AppSettings;
  onPatch: (patch: Partial<AppSettings>) => Promise<void>;
}) {
  const [access, setAccess] = useState<boolean | null>(null);
  const refresh = useCallback(async (): Promise<boolean | null> => {
    const next = await readDndAccess();
    setAccess(next);
    return next;
  }, []);

  useEffect(() => {
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') void refresh();
    };
    onVisible();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refresh]);

  async function askAccess(): Promise<void> {
    if (!(await openDndSettings())) toast.error(classSessionCopy.accessOpenFailed);
  }

  async function changeMute(checked: boolean): Promise<void> {
    await onPatch({ classMute: checked });
    if (checked && (await refresh()) === false) await askAccess();
  }

  return (
    <SettingsSection title={classSessionCopy.sectionTitle}>
      <SwitchField
        label={classSessionCopy.muteLabel}
        description={classSessionCopy.muteDescription}
        checked={settings.classMute}
        onCheckedChange={(checked) => void changeMute(checked)}
        ariaLabel={classSessionCopy.muteLabel}
        dataRole="class-mute-switch"
      />
      {settings.classMute && (
        <StatusLine
          dataRole="dnd-access-status"
          action={
            access === false && (
              <Button size="sm" variant="secondary" aria-label={classSessionCopy.accessAria} onClick={() => void askAccess()}>
                {classSessionCopy.accessButton}
              </Button>
            )
          }
        >
          {classSessionCopy.accessLine(access)}
        </StatusLine>
      )}
      <SwitchField
        label={classSessionCopy.progressLabel}
        description={classSessionCopy.progressDescription}
        checked={settings.classProgress}
        onCheckedChange={(checked) => void onPatch({ classProgress: checked })}
        ariaLabel={classSessionCopy.progressLabel}
        dataRole="class-progress-switch"
      />
    </SettingsSection>
  );
}
