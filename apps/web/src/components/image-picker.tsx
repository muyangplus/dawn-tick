import { useEffect, useRef, type ReactNode } from 'react';
import { ImagePlus } from 'lucide-react';
import { Button } from './ui/button.tsx';
import { importImageCopy as copy } from '../copy/import-image.ts';

export interface ImagePickerProps {
  /** 选中的图片，data URL */
  image: string | null;
  busy: boolean;
  /** `data-role` 前缀 */
  role: string;
  fileAria: string;
  previewAlt: string;
  onPick: (file: File) => void;
  /** 选好图片后显示的操作 */
  action?: ReactNode;
}

/** 选择或粘贴一张图片并预览；显示期间在页面任意位置粘贴都收。 */
export function ImagePicker({ image, busy, role, fileAria, previewAlt, onPick, action }: ImagePickerProps) {
  const input = useRef<HTMLInputElement>(null);
  const pick = useRef(onPick);
  pick.current = onPick;

  useEffect(() => {
    const onPaste = (event: ClipboardEvent): void => {
      // 从 Word、Excel 复制的内容会同时带文字和图片：在输入框里按文字粘贴
      const typing = event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement;
      if (typing && (event.clipboardData?.getData('text/plain') ?? '').trim() !== '') return;
      const file = [...(event.clipboardData?.files ?? [])].find((item) => item.type.startsWith('image/'));
      if (file === undefined) return;
      event.preventDefault();
      pick.current(file);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);

  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        aria-label={fileAria}
        data-role={`${role}-file`}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file !== undefined) onPick(file);
          event.target.value = '';
        }}
      />
      {image !== null && (
        <img
          src={image}
          alt={previewAlt}
          data-role={`${role}-preview`}
          className="max-h-72 w-full rounded-md border border-line bg-surface-muted object-contain"
        />
      )}
      <div className="flex flex-col gap-2 tablet:flex-row tablet:items-center">
        {image !== null && action}
        <Button
          variant="secondary"
          className="w-full tablet:w-auto"
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          <ImagePlus className="size-4" aria-hidden />
          {image === null ? copy.pick : copy.change}
        </Button>
        <span className="hidden text-xs text-muted desktop:inline">{copy.pasteHint}</span>
      </div>
    </>
  );
}
