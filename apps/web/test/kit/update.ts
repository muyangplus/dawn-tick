import { createHash } from 'node:crypto';
import type { Storage } from '@dawn-tick/core';
import type { UpdateChannel, UpdateManifest, UpdateStatus } from '../../src/update.ts';
import type { UpdateDownloadHost } from '../../src/lib/update-download.ts';
import type { RestoredUpdate } from '../../src/lib/update-task.ts';

export const PAYLOAD = new TextEncoder().encode('dawn-tick update payload');
export const PAYLOAD_SHA256 = createHash('sha256').update(PAYLOAD).digest('hex');

export type MetaRows = Map<string, string>;

/** 只有 app_meta 的存储桩；更新模块不碰其它表。 */
export function metaStorage(initial: Record<string, string> = {}): { storage: Storage; rows: MetaRows } {
  const rows: MetaRows = new Map(Object.entries(initial));
  const storage = {
    readMeta: async (key: string) => rows.get(key),
    writeMeta: async (key: string, value: string) => {
      rows.set(key, value);
    },
  } as unknown as Storage;
  return { storage, rows };
}

export function updateManifest(version: string, channel: UpdateChannel = 'dev'): UpdateManifest {
  const asset = (name: string) => ({
    url: `https://example.com/${version}/${name}`,
    name,
    size: PAYLOAD.length,
    sha256: PAYLOAD_SHA256,
  });
  return {
    channel,
    version,
    assets: {
      windows: asset(`DawnTick-${version}-setup.exe`),
      windowsPortable: asset(`DawnTick-${version}-portable.zip`),
      android: asset(`DawnTick-${version}.apk`),
    },
  };
}

export function updateStatus(version: string, patch: Partial<UpdateStatus> = {}): UpdateStatus {
  return {
    available: true,
    error: null,
    feed: 'dev',
    current: '1.0.0',
    latest: version,
    manifest: updateManifest(version),
    source: 'github',
    ...patch,
  };
}

export function stagedRecord(version: string, patch: Partial<RestoredUpdate> = {}): RestoredUpdate {
  return {
    manifest: updateManifest(version),
    source: 'github',
    platform: 'windows',
    kind: 'installer',
    fileName: 'DawnTick-update.exe',
    path: `staged:${version}`,
    sha256: 'b'.repeat(64),
    ...patch,
  };
}

export interface UpdateHostCalls {
  fetches: string[];
  writes: string[];
  installs: string[];
  checks: Array<[path: string, sha256: string]>;
  clears: number;
}

export function updateHost(overrides: Partial<UpdateDownloadHost> = {}): {
  host: UpdateDownloadHost;
  calls: UpdateHostCalls;
} {
  const calls: UpdateHostCalls = { fetches: [], writes: [], installs: [], checks: [], clears: 0 };
  const host: UpdateDownloadHost = {
    fetchImpl: async (url) => {
      calls.fetches.push(String(url));
      return new Response(PAYLOAD, { status: 200, headers: { 'content-length': String(PAYLOAD.length) } });
    },
    readChecksum: async () => null,
    write: async (name) => {
      calls.writes.push(name);
      return `staged/${name}`;
    },
    install: async (path) => {
      calls.installs.push(path);
      return { needsPermission: false };
    },
    exitForUpdate: async () => {},
    checkStaged: async (path, sha256) => {
      calls.checks.push([path, sha256]);
      return true;
    },
    clearStaged: async () => {
      calls.clears += 1;
    },
    ...overrides,
  };
  return { host, calls };
}

/** 一直不返回，直到被取消。 */
export const stalledFetch: typeof fetch = (_url, init) =>
  new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  });
