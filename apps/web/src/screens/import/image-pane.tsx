import { useEffect, useRef } from 'react';
import { ImagePlus } from 'lucide-react';
import { Button } from '../../components/ui/button.tsx';
import { InlineError } from '../../components/ui/inline-error.tsx';
import { importImageCopy as copy } from '../../copy/import-image.ts';
import type { ImageSourceApi } from './use-image-source.ts';

/** 截图识别面板：选择或粘贴一张图片，确认后再发送。 */
export function ImagePane({ source }: { source: ImageSourceApi }) {
  const input = useRef<HTMLInputElement>(null);
  const pick = useRef(source.pick);
  pick.current = source.pick;

  // 截图多半在剪贴板里：面板显示期间，在页面任意位置粘贴都收
  useEffect(() => {
    const onPaste = (event: ClipboardEvent): void => {
      const file = [...(event.clipboardData?.files ?? [])].find((item) => item.type.startsWith('image/'));
      if (file === undefined) return;
      event.preventDefault();
      void pick.current(file);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);

  return (
    <div className="flex flex-col gap-3" data-role="paste-source-image">
      <p className="text-xs text-muted">{copy.privacy}</p>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        aria-label={copy.fileAria}
        data-role="import-image-file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file !== undefined) void source.pick(file);
          event.target.value = '';
        }}
      />
      {source.image !== null && (
        <img
          src={source.image}
          alt={copy.previewAlt}
          data-role="import-image-preview"
          className="max-h-72 w-full rounded-md border border-line bg-surface-muted object-contain"
        />
      )}
      <div className="flex flex-col gap-2 tablet:flex-row tablet:items-center">
        {source.image !== null && (
          <Button
            variant="primary"
            className="w-full tablet:w-auto"
            data-role="import-image-recognize"
            loading={source.busy}
            onClick={() => void source.recognize()}
          >
            {copy.recognize}
          </Button>
        )}
        <Button
          variant="secondary"
          className="w-full tablet:w-auto"
          disabled={source.busy}
          onClick={() => input.current?.click()}
        >
          <ImagePlus className="size-4" aria-hidden />
          {source.image === null ? copy.pick : copy.change}
        </Button>
        <span className="hidden text-xs text-muted desktop:inline">{copy.pasteHint}</span>
      </div>
      {source.error !== null && (
        <div role="alert" data-role="import-image-error">
          <InlineError>{source.error}</InlineError>
        </div>
      )}
    </div>
  );
}
