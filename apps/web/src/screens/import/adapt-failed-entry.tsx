import { useState } from 'react';
import type { Storage } from '@dawn-tick/core';
import { Button } from '../../components/ui/button.tsx';
import { Sheet } from '../../components/ui/sheet.tsx';
import { adaptCopy as copy } from '../../copy/import-adapt.ts';
import { useBreakpoint } from '../../lib/use-media.ts';
import type { PresetContext, School } from '../school-picker-model.ts';
import type { ImportOrigin } from './adapt-model.ts';
import { AdaptReview } from './adapt-review.tsx';

export interface AdaptFailedEntryProps {
  storage: Storage;
  semesterId: string;
  origin: ImportOrigin;
  school: School | null;
  presetContext: PresetContext | null;
}

/** 识别诊断里的入口：没认出来的页面由用户主动交，不弹询问。 */
export function AdaptFailedEntry(props: AdaptFailedEntryProps) {
  const [open, setOpen] = useState(false);
  const breakpoint = useBreakpoint();
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="w-full tablet:w-auto"
        data-role="adapt-failed-entry"
        onClick={() => setOpen(true)}
      >
        {copy.failedEntry}
      </Button>
      <Sheet
        open={open}
        onOpenChange={setOpen}
        side={breakpoint === 'desktop' ? 'right' : 'bottom'}
        title={copy.sheetTitle}
        description={copy.sheetDescription}
        bodyClassName="flex flex-col gap-3 overscroll-contain"
      >
        <AdaptReview {...props} onClose={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
