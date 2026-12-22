import { useRef, useState } from 'react';
import { GITHUB_MIRRORS, checkGithubMirror } from '@dawn-tick/core';
import { Select, SelectContent, SelectItem, SelectTrigger } from '../../components/ui/controls.tsx';
import { Field, Input } from '../../components/ui/input.tsx';
import { useTextDraft } from '../../lib/use-text-draft.ts';
import { updateSettingsCopy as copy } from '../../copy/update-settings.ts';

const DIRECT = 'direct';
const CUSTOM = 'custom';

function hostOf(mirror: string): string {
  return new URL(mirror).host;
}

export interface GithubMirrorFieldProps {
  /** 已保存的镜像地址；空串为直连 */
  value: string;
  onSave: (mirror: string) => Promise<void>;
}

/** GitHub 镜像：直连、内置的常用镜像，或自己填地址。设置里只存地址，内置列表变动后旧值按自定义显示。 */
export function GithubMirrorField({ value, onSave }: GithubMirrorFieldProps) {
  /** 选了「自定义」但地址还没保存 */
  const [customOpen, setCustomOpen] = useState(false);
  /** 已改选别的镜像：输入框卸载时补存的草稿作废 */
  const discardDraft = useRef(false);
  const listed = GITHUB_MIRRORS.includes(value);
  const choice = customOpen || (value !== '' && !listed) ? CUSTOM : listed ? value : DIRECT;

  function choose(next: string): void {
    discardDraft.current = next !== CUSTOM;
    setCustomOpen(next === CUSTOM);
    if (next !== CUSTOM) void onSave(next === DIRECT ? '' : next);
  }

  return (
    <>
      <Field label={copy.githubMirrorLabel} help={copy.githubMirrorHelp}>
        <Select value={choice} onValueChange={choose}>
          <SelectTrigger aria-label={copy.githubMirrorLabel} data-role="github-mirror-select">
            <span>
              {choice === DIRECT ? copy.githubMirrorDirect : choice === CUSTOM ? copy.githubMirrorCustom : hostOf(choice)}
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={DIRECT}>{copy.githubMirrorDirect}</SelectItem>
            {GITHUB_MIRRORS.map((mirror) => (
              <SelectItem key={mirror} value={mirror}>
                {hostOf(mirror)}
              </SelectItem>
            ))}
            <SelectItem value={CUSTOM}>{copy.githubMirrorCustom}</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {choice === CUSTOM && (
        // 从内置镜像切过来时填着正在用的地址
        <CustomMirrorInput
          value={value}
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
    await onSave(next);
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
