import { useRef, useState } from 'react';
import { GITHUB_MIRROR_AUTO, GITHUB_MIRROR_DIRECT, checkGithubMirror, isCustomGithubMirror } from '@dawn-tick/core';
import { Select, SelectContent, SelectItem, SelectTrigger } from '../../components/ui/controls.tsx';
import { Field, Input } from '../../components/ui/input.tsx';
import { useLineList } from '../../lib/download-line-store.ts';
import { githubMirrorsOf } from '../../lib/download-lines.ts';
import { useTextDraft } from '../../lib/use-text-draft.ts';
import { updateSettingsCopy as copy } from '../../copy/update-settings.ts';

const CUSTOM = 'custom';

export interface GithubMirrorFieldProps {
  /** 已保存的设置：auto、direct、镜像代号或自定义地址 */
  value: string;
  onSave: (mirror: string) => Promise<void>;
}

/** GitHub 镜像：自动、直连、线路清单里的镜像，或自己填地址。 */
export function GithubMirrorField({ value, onSave }: GithubMirrorFieldProps) {
  /** 选了「自定义」但地址还没保存 */
  const [customOpen, setCustomOpen] = useState(false);
  /** 已改选别的镜像：输入框卸载时补存的草稿作废 */
  const discardDraft = useRef(false);
  const mirrors = githubMirrorsOf(useLineList());
  const custom = isCustomGithubMirror(value);
  const choice = customOpen || custom ? CUSTOM : value;
  const labels = new Map<string, string>([
    [GITHUB_MIRROR_AUTO, copy.githubMirrorAuto],
    [GITHUB_MIRROR_DIRECT, copy.githubMirrorDirect],
    ...mirrors.map((mirror): [string, string] => [mirror.id, mirror.name]),
    [CUSTOM, copy.githubMirrorCustom],
  ]);

  function choose(next: string): void {
    discardDraft.current = next !== CUSTOM;
    setCustomOpen(next === CUSTOM);
    if (next !== CUSTOM) void onSave(next);
  }

  return (
    <>
      <Field label={copy.githubMirrorLabel} help={copy.githubMirrorHelp}>
        <Select value={choice} onValueChange={choose}>
          <SelectTrigger aria-label={copy.githubMirrorLabel} data-role="github-mirror-select">
            <span>{labels.get(choice) ?? copy.githubMirrorGone(choice)}</span>
          </SelectTrigger>
          <SelectContent>
            {[...labels].map(([id, label]) => (
              <SelectItem key={id} value={id}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {choice === CUSTOM && (
        <CustomMirrorInput
          value={custom ? value : ''}
          onSave={async (mirror) => {
            if (!discardDraft.current) await onSave(mirror);
          }}
        />
      )}
    </>
  );
}

function CustomMirrorInput({ value, onSave }: GithubMirrorFieldProps) {
  const [error, setError] = useState<string | undefined>(undefined);
  const draft = useTextDraft(value, async (next) => {
    // 不合法就不落库，草稿留在输入框里
    const problem = checkGithubMirror(next);
    if (problem !== null) throw new RangeError(problem);
    // 清空等于不用自定义地址
    await onSave(next.trim() === '' ? GITHUB_MIRROR_AUTO : next);
  });
  return (
    <Field label={copy.githubMirrorAddressLabel} hint={copy.githubMirrorAddressHint} error={error}>
      <Input
        {...draft.input}
        data-role="github-mirror"
        inputMode="url"
        autoCapitalize="none"
        spellCheck={false}
        placeholder={copy.githubMirrorPlaceholder}
        onChange={(event) => {
          setError(undefined);
          draft.input.onChange(event);
        }}
        onBlur={() => {
          setError(checkGithubMirror(draft.current()) ?? undefined);
          draft.input.onBlur();
        }}
      />
    </Field>
  );
}
