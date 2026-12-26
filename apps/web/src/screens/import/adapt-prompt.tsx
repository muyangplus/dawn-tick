import { useEffect, useState } from 'react';
import { HeartHandshake } from 'lucide-react';
import type { Storage } from '@dawn-tick/core';
import { Button } from '../../components/ui/button.tsx';
import { toast } from '../../components/ui/toaster.tsx';
import { adaptCopy as copy } from '../../copy/import-adapt.ts';
import { fetchAdaptStatus } from '../../lib/adapt-client.ts';
import { readAdaptPrompt, rememberAsked, setAdaptMuted } from '../../lib/adapt-memory.ts';
import { findIndexSchool, presetSchoolEntries, type PresetContext, type School } from '../school-picker-model.ts';
import { askedKeys, hostKnown, originHost, shouldAskAdapt, type ImportOrigin } from './adapt-model.ts';
import { AdaptReview } from './adapt-review.tsx';

export interface AdaptPromptProps {
  storage: Storage;
  semesterId: string;
  origin: ImportOrigin | null;
  school: School | null;
  presetContext: PresetContext | null;
}

/** 导入完成后的询问：要问才取一次接口状态，取不到或已关闭就不出现。 */
export function AdaptPrompt({ storage, semesterId, origin, school, presetContext }: AdaptPromptProps) {
  const [stage, setStage] = useState<'hidden' | 'ask' | 'review'>('hidden');
  const schoolName = school?.name ?? null;

  useEffect(() => {
    if (origin === null || presetContext === null) return;
    let cancelled = false;
    void (async () => {
      const index = presetContext.index;
      const host = originHost(origin);
      const known =
        index !== null &&
        ((school !== null && findIndexSchool(index, school) !== undefined) ||
          hostKnown(presetSchoolEntries(index), host));
      const memory = await readAdaptPrompt(storage);
      if (!shouldAskAdapt({ origin, school: schoolName, known, memory })) return;
      const status = await fetchAdaptStatus();
      if (cancelled || status?.open !== true) return;
      setStage('ask');
      await rememberAsked(storage, askedKeys(schoolName, host));
    })().catch(() => {
      // 询问只是附带的，读写失败不影响导入结果；meta 层已记日志
    });
    return () => {
      cancelled = true;
    };
    // 每次导入只判断一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origin, presetContext]);

  async function mute(): Promise<void> {
    setStage('hidden');
    await setAdaptMuted(storage, true).catch(() => undefined);
    toast.info(copy.muted);
  }

  if (stage === 'hidden' || origin === null) return null;
  return (
    <section className="flex flex-col gap-3 rounded-md border border-line p-3" data-role="adapt-prompt" aria-live="polite">
      {stage === 'ask' ? (
        <>
          <span className="flex items-center gap-2 text-sm font-medium text-ink">
            <HeartHandshake className="size-4 shrink-0 text-primary-strong" aria-hidden />
            {copy.askTitle(schoolName)}
          </span>
          <span className="text-xs text-muted">{copy.askBody}</span>
          <div className="flex flex-col gap-2 tablet:flex-row">
            <Button variant="secondary" className="w-full tablet:w-auto" onClick={() => setStage('review')}>
              {copy.ask}
            </Button>
            <Button variant="ghost" className="w-full tablet:w-auto" onClick={() => setStage('hidden')}>
              {copy.decline}
            </Button>
            <Button variant="ghost" className="w-full tablet:w-auto" onClick={() => void mute()}>
              {copy.mute}
            </Button>
          </div>
        </>
      ) : (
        <AdaptReview
          storage={storage}
          semesterId={semesterId}
          origin={origin}
          school={school}
          presetContext={presetContext}
          onClose={() => setStage('hidden')}
        />
      )}
    </section>
  );
}
