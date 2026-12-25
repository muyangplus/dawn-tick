import test from 'node:test';
import assert from 'node:assert/strict';
import { CHANNEL } from '../src/channel.ts';
import { LINE_LIST_URL, resetLineList } from '../src/lib/download-line-store.ts';
import { BUILT_IN_LINES, githubMirrorsOf } from '../src/lib/download-lines.ts';
import { assetsVersionUrl } from '../src/lib/download-source.ts';
import { checkWithSettings } from '../src/lib/update-check.ts';

test('开发版来源为官网时按 GitHub 自动检查，不理会留着的镜像选择', async (t) => {
  assert.equal(CHANNEL, 'dev');
  // 装成桌面端：网页版本来就不走镜像
  const scope = globalThis as { __TAURI_INTERNALS__?: unknown };
  scope.__TAURI_INTERNALS__ = {};
  t.after(() => {
    delete scope.__TAURI_INTERNALS__;
    resetLineList();
  });
  const direct = assetsVersionUrl('github', 'dev');
  const file = (name: string): Record<string, unknown> => ({ name, size: 12, sha256: 'a'.repeat(64) });
  const version = {
    schema: 2,
    channel: 'dev',
    version: '9.0.0',
    tag: 'dev-latest',
    files: { windowsSetup: file('a.exe'), windowsPortable: file('a.zip'), android: file('a.apk'), web: file('web.zip') },
    checksums: 'SHA256SUMS.txt',
  };
  for (const githubMirror of [githubMirrorsOf(BUILT_IN_LINES)[0]!.id, 'https://mirror.example.com', 'direct']) {
    resetLineList();
    const calls: string[] = [];
    const fetchImpl = (async (input: unknown) => {
      calls.push(String(input));
      return String(input) === direct ? new Response(JSON.stringify(version)) : new Response(null, { status: 404 });
    }) as unknown as typeof fetch;
    const status = await checkWithSettings({ downloadSource: 'site', githubMirror, receiveBeta: null }, fetchImpl);
    assert.equal(status.manifest?.version, '9.0.0', githubMirror);
    assert.deepEqual(calls.filter((url) => url !== LINE_LIST_URL), [direct], githubMirror);
    assert.ok(calls.includes(LINE_LIST_URL), '按自动处理，会更新线路清单');
  }
});
