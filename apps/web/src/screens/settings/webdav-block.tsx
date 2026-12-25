import { useEffect, useRef, useState } from 'react';
import { formatDateTime, type AppSettings, type Storage } from '@dawn-tick/core';
import {
  davConfigured,
  downloadAndApply,
  testConnection,
  uploadPackage,
  type ApplyMode,
  type DavSettings,
} from '../../webdav.ts';
import { createSafetySnapshot } from '../../backup.ts';
import { Button } from '../../components/ui/button.tsx';
import { Dialog, DialogContent, DialogFooter } from '../../components/ui/dialog.tsx';
import { Field, Input } from '../../components/ui/input.tsx';
import { PasswordInput } from '../../components/ui/password-input.tsx';
import { SwitchField } from '../../components/ui/controls.tsx';
import { StatusLine, type StatusMessage, type StatusTone } from '../../components/ui/status-line.tsx';
import { registerPendingRestart } from '../../pending-restart.ts';
import { useAction } from '../../lib/action.ts';
import { useTextDraft } from '../../lib/use-text-draft.ts';
import {
  ENCRYPTION_UNAVAILABLE_TEXT,
  readWebdavPassword,
  saveWebdavPassword,
  type WebdavPasswordInfo,
} from '../../lib/credentials.ts';
import { secretTail } from '../../lib/secret-tail.ts';
import { fail } from '../../copy/common.ts';
import { toast } from '../../components/ui/toaster.tsx';
import { uiCopy } from '../../copy/ui.ts';
import { formatBytes, said } from './format.ts';
import { snapshotsCopy } from '../../copy/backup-snapshots.ts';
import { webdavCopy as copy } from '../../copy/sync-webdav.ts';

export interface WebdavBlockProps {
  storage: Storage;
  settings: AppSettings;
  onPatch: (patch: Partial<AppSettings>) => Promise<void>;
  onChanged: () => void;
  /** 只应用设置时的热加载 */
  onSettingsReplaced: () => Promise<void>;
  /** 下载前会先做一份本机快照，完成后刷新备份卡的列表 */
  onSnapshotsChanged: () => Promise<void>;
}

/** 密码状态行：加密态是「已加密保存」，无加密能力的平台显式说明会落明文。 */
function passwordStatus(
  info: WebdavPasswordInfo | null,
  busy: boolean,
  saveError: string | null,
): { text: string; tone: StatusTone } {
  if (busy) return { text: copy.passwordSaving, tone: 'muted' };
  if (saveError !== null) return { text: saveError, tone: 'danger' };
  if (info === null) return { text: copy.passwordReading, tone: 'muted' };
  if (info.state === 'error') return { text: info.message ?? copy.passwordDecryptFailed, tone: 'danger' };
  if (info.state === 'plaintext') return { text: info.message ?? ENCRYPTION_UNAVAILABLE_TEXT, tone: 'danger' };
  if (info.state === 'encrypted' || info.state === 'migrated') {
    const tail = secretTail(info.password);
    return { text: tail === null ? copy.passwordEncrypted : copy.passwordEncryptedTail(tail), tone: 'success' };
  }
  return info.encryptionAvailable
    ? { text: copy.passwordEmpty, tone: 'muted' }
    : { text: copy.passwordNoEncryption, tone: 'danger' };
}

/** 密码框只写不回显：占位文案说明当前存储状态，较长的密码带上末 4 位供辨认。 */
function passwordPlaceholder(info: WebdavPasswordInfo | null): string {
  if (info === null) return '';
  const tail = secretTail(info.password);
  if (tail !== null) return copy.passwordPlaceholderTail(tail);
  if (info.state === 'encrypted' || info.state === 'migrated') return copy.passwordPlaceholderEncrypted;
  if (info.state === 'error') return copy.passwordPlaceholderReenter;
  if (info.state === 'plaintext') return copy.passwordPlaceholderPlaintext;
  return copy.passwordPlaceholder;
}

/**
 * WebDAV 块：地址账号、自动同步开关、测试连接 / 上传 / 下载。
 *
 * 下载会改动本机数据，因此先让用户选方式；整库恢复登记待重启，合并与只应用设置则热加载。
 * 密码框只写：输入后离开输入框（或回车）才加密保存，存储值不回显，只显示「已加密保存」与末 4 位。
 */
export function WebdavBlock({
  storage,
  settings,
  onPatch,
  onChanged,
  onSettingsReplaced,
  onSnapshotsChanged,
}: WebdavBlockProps) {
  const davAction = useAction();
  const url = useTextDraft(settings.webdavUrl, (webdavUrl) => onPatch({ webdavUrl }));
  const user = useTextDraft(settings.webdavUser, (webdavUser) => onPatch({ webdavUser }));
  const [davStatus, setDavStatus] = useState<StatusMessage | null>(null);
  const [davConfirmOpen, setDavConfirmOpen] = useState(false);
  const [passwordInfo, setPasswordInfo] = useState<WebdavPasswordInfo | null>(null);
  /** 正在输入、尚未提交的密码；null 表示没有未保存的改动 */
  const [passwordDraft, setPasswordDraft] = useState<string | null>(null);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordSaveError, setPasswordSaveError] = useState<string | null>(null);
  /** 当前可用的明文密码：只在内存里，供本次会话的请求使用 */
  const passwordRef = useRef('');
  const draftRef = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const info = await readWebdavPassword(storage);
      if (!alive) return;
      passwordRef.current = info.password;
      setPasswordInfo(info);
    })();
    return () => {
      alive = false;
    };
  }, [storage]);

  /** 每次请求都现取：刚提交的地址、用户名与密码要立即用于测试连接 / 上传下载。 */
  function davSettings(): DavSettings {
    return {
      webdavUrl: url.current(),
      webdavUser: user.current(),
      webdavPassword: passwordRef.current,
      webdavHistory: settings.webdavHistory,
    };
  }

  function updateDraft(value: string): void {
    draftRef.current = value;
    setPasswordDraft(value);
    setPasswordSaveError(null);
  }

  /** 提交未保存的密码：空串表示清除；加密失败时保留旧值并给出可读错误。 */
  async function commitPassword(): Promise<void> {
    const next = draftRef.current;
    if (next === null) return;
    draftRef.current = null;
    setPasswordDraft(null);
    setPasswordBusy(true);
    setPasswordSaveError(null);
    const result = await saveWebdavPassword(storage, next);
    setPasswordBusy(false);
    if (result.error !== null) {
      setPasswordSaveError(fail(copy.passwordSaveWhat, result.error, copy.retryLater));
      return;
    }
    passwordRef.current = next;
    setPasswordInfo({
      password: next,
      state: result.state === 'encrypted' ? 'encrypted' : result.state === 'plaintext' ? 'plaintext' : 'empty',
      message: result.message,
      encryptionAvailable: result.encryptionAvailable,
    });
  }

  async function commitDrafts(): Promise<void> {
    await url.commit();
    await user.commit();
    await commitPassword();
  }

  async function testDav(): Promise<void> {
    await commitDrafts();
    setDavStatus(said(copy.testing));
    const result = await davAction.run({
      scope: 'sync',
      label: copy.testing,
      fail: false,
      // 只读：Esc / 返回键可取消；请求没有取消口，取消后结果丢掉
      cancellable: true,
      task: async (signal) => {
        const status = await testConnection(davSettings());
        if (signal.aborted) return;
        if (!status.ok) {
          const message = fail(copy.connectWhat, status.error ?? copy.serverStatus(status.status), copy.connectNext);
          setDavStatus(said(message));
          toast.error(message);
          return;
        }
        const remote =
          status.lastModified === null
            ? status.exists
              ? copy.remoteHasBackup
              : copy.remoteNoBackup
            : copy.remoteBackupAt(formatDateTime(status.lastModified, settings.timeZone));
        const message = copy.connected(remote);
        setDavStatus(said(message));
        toast.success(message);
      },
    });
    if (result.cancelled === true) setDavStatus(said(uiCopy.back.cancelled));
  }

  async function uploadDav(): Promise<void> {
    await commitDrafts();
    setDavStatus(null);
    await davAction.run({
      scope: 'sync',
      label: copy.uploading,
      fail: false,
      task: async () => {
        const result = await uploadPackage(storage, davSettings());
        if (!result.ok) {
          const message = fail(copy.uploadWhat, result.error, copy.networkNext);
          setDavStatus(said(message));
          toast.error(message);
          return;
        }
        await onSnapshotsChanged();
        const message = copy.uploaded(result.name, formatBytes(result.bytes));
        setDavStatus(said(message));
        toast.success(message);
      },
    });
  }

  /** 下载并应用：先备份本机再写入 */
  async function downloadDav(mode: ApplyMode): Promise<void> {
    await commitDrafts();
    setDavConfirmOpen(false);
    setDavStatus(null);
    await davAction.run({
      scope: 'sync',
      label: copy.downloading,
      fail: { what: copy.downloadWhat, next: snapshotsCopy.safetyNext },
      task: async () => {
        await createSafetySnapshot(storage, settings.backupKeep);
        const result = await downloadAndApply(storage, davSettings(), mode);
        await onSnapshotsChanged();
        if (!result.ok) {
          const message = fail(copy.downloadWhat, result.error, copy.networkNext);
          setDavStatus(said(message));
          toast.error(message);
          return;
        }
        const outcome = result.outcome;
        if (mode === 'settings') {
          const count = outcome?.settings?.imported ?? 0;
          const message = copy.appliedSettings(count, outcome?.presets === true, true);
          setDavStatus(said(message));
          toast.success(message);
          await onSettingsReplaced();
          return;
        }
        if (mode === 'merge') {
          const message = copy.merged(outcome?.merged?.imported ?? 0, true);
          setDavStatus(said(message));
          toast.success(message);
          onChanged();
          return;
        }
        const message = copy.restoredAll(outcome?.full?.imported ?? 0, outcome?.full?.removed ?? 0, true);
        setDavStatus(said(message));
        toast.success(message);
        // 整库恢复要重启才完全生效：统一登记给待重启条
        registerPendingRestart('webdav-restore');
        onChanged();
      },
    });
  }

  const passwordView = passwordStatus(passwordInfo, passwordBusy, passwordSaveError);

  return (
    <div className="flex flex-col gap-3" data-role="webdav-settings">
      <Field
        label={copy.urlLabel}
        help={copy.urlHelp}
      >
        <Input
          data-role="webdav-url"
          {...url.input}
          placeholder="https://dav.example.com/dav/DawnTick"
        />
      </Field>
      <Field label={copy.userLabel}>
        <Input
          data-role="webdav-user"
          {...user.input}
        />
      </Field>
      <Field label={copy.passwordLabel} hint={copy.passwordHint}>
        <PasswordInput
          data-role="webdav-password"
          value={passwordDraft ?? ''}
          placeholder={passwordPlaceholder(passwordInfo)}
          onChange={(event) => updateDraft(event.target.value)}
          onBlur={() => void commitPassword()}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
      </Field>
      <StatusLine dataRole="webdav-password-state" tone={passwordView.tone}>
        {passwordView.text}
      </StatusLine>
      <SwitchField
        label={copy.autoSync}
        checked={settings.webdavAuto}
        onCheckedChange={(checked) => void onPatch({ webdavAuto: checked })}
        ariaLabel={copy.autoSync}
      />
      <SwitchField
        label={copy.syncOnStart}
        checked={settings.webdavOnStart}
        disabled={!settings.webdavAuto}
        onCheckedChange={(checked) => void onPatch({ webdavOnStart: checked })}
        ariaLabel={copy.syncOnStartLabel}
      />
      <SwitchField
        label={copy.syncDaily}
        checked={settings.webdavDaily}
        disabled={!settings.webdavAuto}
        onCheckedChange={(checked) => void onPatch({ webdavDaily: checked })}
        ariaLabel={copy.syncDailyLabel}
      />
      <SwitchField
        label={copy.keepHistory}
        checked={settings.webdavHistory}
        onCheckedChange={(checked) => void onPatch({ webdavHistory: checked })}
        ariaLabel={copy.keepHistory}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="secondary"
          aria-label={copy.testLabel}
          loading={davAction.busy}
          disabled={!davConfigured({ webdavUrl: url.input.value })}
          onClick={() => void testDav()}
        >
          {copy.testButton}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          aria-label={copy.uploadLabel}
          loading={davAction.busy}
          disabled={!davConfigured({ webdavUrl: url.input.value })}
          onClick={() => void uploadDav()}
        >
          {copy.uploadButton}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          aria-label={copy.downloadLabel}
          disabled={davAction.busy || !davConfigured({ webdavUrl: url.input.value })}
          onClick={() => setDavConfirmOpen(true)}
        >
          {copy.downloadButton}
        </Button>
      </div>
      {davStatus !== null && (
        <StatusLine dataRole="webdav-status" at={davStatus.at}>
          {davStatus.text}
        </StatusLine>
      )}

      <Dialog
        open={davConfirmOpen}
        onOpenChange={(open) => {
          if (!open) setDavConfirmOpen(false);
        }}
      >
        <DialogContent
          title={copy.downloadDialogTitle}
          description={copy.downloadDialogDescription}
        >
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDavConfirmOpen(false)}>
              {copy.cancel}
            </Button>
            <Button
              variant="secondary"
              aria-label={copy.applySettingsLabel}
              loading={davAction.busy}
              onClick={() => void downloadDav('settings')}
            >
              {copy.applySettingsButton}
            </Button>
            <Button
              variant="danger"
              aria-label={copy.restoreAllLabel}
              loading={davAction.busy}
              onClick={() => void downloadDav('all')}
            >
              {copy.restoreAllButton}
            </Button>
            <Button aria-label={copy.mergeLabel} loading={davAction.busy} onClick={() => void downloadDav('merge')}>
              {copy.mergeButton}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
