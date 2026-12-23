import { Button } from '../../components/ui/button.tsx';
import { ImagePicker } from '../../components/image-picker.tsx';
import { InlineError } from '../../components/ui/inline-error.tsx';
import { importImageCopy as copy } from '../../copy/import-image.ts';
import type { ImageSourceApi } from './use-image-source.ts';

/** 截图识别面板：选择或粘贴一张图片，确认后再发送。 */
export function ImagePane({ source }: { source: ImageSourceApi }) {
  return (
    <div className="flex flex-col gap-3" data-role="paste-source-image">
      <p className="text-xs text-muted">{copy.privacy}</p>
      <ImagePicker
        image={source.image}
        busy={source.busy}
        role="import-image"
        fileAria={copy.fileAria}
        previewAlt={copy.previewAlt}
        onPick={(file) => void source.pick(file)}
        action={
          <Button
            variant="primary"
            className="w-full tablet:w-auto"
            data-role="import-image-recognize"
            loading={source.busy}
            onClick={() => void source.recognize()}
          >
            {copy.recognize}
          </Button>
        }
      />
      {source.error !== null && (
        <div role="alert" data-role="import-image-error">
          <InlineError>{source.error}</InlineError>
        </div>
      )}
    </div>
  );
}
