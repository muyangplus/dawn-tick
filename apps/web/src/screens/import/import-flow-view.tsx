import { useEffect, useRef } from 'react';
import type { Storage } from '@dawn-tick/core';
import { AdaptFailedEntry } from './adapt-failed-entry.tsx';
import { AdaptPrompt } from './adapt-prompt.tsx';
import { ChannelStep } from './channel-step.tsx';
import { DoneStep } from './done-step.tsx';
import { PreviewStep } from './preview-step.tsx';
import { SourceStep } from './source-step.tsx';
import { StepBar } from './step-bar.tsx';
import { useBackHandler } from '../../lib/use-back.ts';
import { canGoBack, type ImportFileSeed } from './import-flow-model.ts';
import { useImportFlow, type ImportFlowApi } from './use-import-flow.ts';
import { useImageSource } from './use-image-source.ts';
import { usePasteSource } from './use-paste-source.ts';
import { useWindowSource } from './use-window-source.ts';

export interface ImportFlowProps {
  storage: Storage;
  semesterId: string;
  /** 手动添加课程：由宿主页面决定怎么打开课程表单 */
  onManual?: (() => void) | undefined;
  onDone: () => void;
  onClose: () => void;
  /** 预填的粘贴文本：直接进入「网页文本」一步，由用户点识别进预览 */
  initialText?: string | null | undefined;
  /** 从其他应用分享来的文件：课表文件直接进预览，截图停在识别一步等用户确认发送 */
  initialFile?: ImportFileSeed | null | undefined;
  /** 是否在用户眼前：收起的折叠区里不接 Esc / 返回键 */
  visible?: boolean | undefined;
}

/**
 * 导入主流程：步骤条 + 单层表面。
 * 步骤只在这里做 switch 分派，业务状态在 use-import-flow / use-paste-source / use-window-source，
 * 纯状态机与选择逻辑在 import-flow-model。
 */
export function ImportFlow({ storage, semesterId, onManual, onDone, onClose, initialText = null, initialFile = null, visible = true }: ImportFlowProps) {
  const flow = useImportFlow({ storage, semesterId, onDone });
  const paste = usePasteSource({ storage, semesterId, onAccepted: flow.accept });
  const image = useImageSource({ storage, semesterId, onAccepted: flow.accept });
  // 只在打开时预填一次：之后用户改动粘贴框不再被覆盖
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || initialText === null || initialText === '') return;
    prefilled.current = true;
    flow.pickPasteSource('page');
    paste.setText(initialText);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialText]);
  useEffect(() => {
    if (prefilled.current || initialFile === null) return;
    prefilled.current = true;
    flow.pickPasteSource(initialFile.source);
    if (initialFile.source === 'image') void image.pick(initialFile.file);
    else void paste.selectFile(initialFile.file);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile]);
  // 弹窗里 Esc / 返回键先退一步，到第一步再交给弹窗关闭
  useBackHandler(visible && canGoBack(flow.step), flow.back);
  const windowSource = useWindowSource({
    storage,
    semesterId,
    onPayloadText: paste.setText,
    onAccepted: flow.accept,
  });

  return (
    <div className="flex flex-col gap-3">
      <StepBar step={flow.step} onBack={flow.back} />
      {renderStep({ storage, semesterId, flow, paste, image, windowSource, onManual, onClose })}
    </div>
  );
}

interface StepContext {
  storage: Storage;
  semesterId: string;
  flow: ImportFlowApi;
  paste: ReturnType<typeof usePasteSource>;
  image: ReturnType<typeof useImageSource>;
  windowSource: ReturnType<typeof useWindowSource>;
  onManual: (() => void) | undefined;
  onClose: () => void;
}

function renderStep({ storage, semesterId, flow, paste, image, windowSource, onManual, onClose }: StepContext) {
  switch (flow.step) {
    case 1:
      return (
        <ChannelStep
          storage={storage}
          onPick={(channel) => {
            if (channel === 'manual') {
              onManual?.();
              return;
            }
            flow.pickChannel(channel);
          }}
        />
      );
    case 2:
      return (
        <SourceStep
          channel={flow.channel}
          pasteSource={flow.pasteSource}
          paste={paste}
          image={image}
          windowSource={windowSource}
          adaptEntry={
            paste.failedOrigin !== null && (
              <AdaptFailedEntry
                storage={storage}
                semesterId={semesterId}
                origin={paste.failedOrigin}
                school={windowSource.school}
                presetContext={windowSource.presetContext}
              />
            )
          }
          onPickPasteSource={flow.pickPasteSource}
          onUsePaste={() => flow.pickPasteSource('page')}
        />
      );
    case 3:
      return <PreviewStep flow={flow} />;
    case 4:
      return (
        <DoneStep warnings={flow.warnings} onRestart={flow.restart} onClose={onClose}>
          <AdaptPrompt
            storage={storage}
            semesterId={semesterId}
            origin={flow.origin}
            school={windowSource.school}
            presetContext={windowSource.presetContext}
          />
        </DoneStep>
      );
  }
}
