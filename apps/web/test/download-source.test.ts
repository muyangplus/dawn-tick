import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSETS_REPO,
  DOWNLOAD_SOURCES,
  DOWNLOAD_SOURCE_LABEL,
  GITHUB,
  SITE_DOWNLOADS,
  assetsFileUrl,
  assetsSignedVersionUrl,
  assetsVersionUrl,
  presetContentsUrl,
  presetSnapshotUrl,
  presetVersionUrl,
  releaseApiUrl,
  releaseFileUrl,
  releasesApiUrl,
  sourceForFeed,
} from '../src/lib/download-source.ts';

test('地址表：官网与 GitHub 的发布、预设地址', () => {
  assert.deepEqual([...DOWNLOAD_SOURCES], ['site', 'github']);
  assert.deepEqual(DOWNLOAD_SOURCE_LABEL, { site: '官网', github: 'GitHub' });
  assert.equal(SITE_DOWNLOADS, 'https://www.muyangplus.top/dl/dawn-tick');
  assert.equal(GITHUB.repo, 'muyangplus/dawn-tick');
  assert.equal(GITHUB.presets, 'muyangplus/dawn-tick-presets');
  assert.equal(ASSETS_REPO, 'muyangplus/dawn-tick-assets');
  assert.equal(releasesApiUrl(), 'https://api.github.com/repos/muyangplus/dawn-tick/releases?per_page=30');
  assert.equal(releaseApiUrl('dev'), 'https://api.github.com/repos/muyangplus/dawn-tick/releases/tags/dev-latest');
  assert.equal(releaseApiUrl('release'), 'https://api.github.com/repos/muyangplus/dawn-tick/releases/latest');
  assert.equal(releaseApiUrl('beta'), releasesApiUrl());
  assert.equal(
    releaseFileUrl('v0.7.0-beta.1', 'a b.zip'),
    'https://github.com/muyangplus/dawn-tick/releases/download/v0.7.0-beta.1/a%20b.zip',
  );

  assert.equal(presetVersionUrl('github'), 'https://raw.githubusercontent.com/muyangplus/dawn-tick-presets/main/version.json');
  assert.equal(presetVersionUrl('site'), 'https://www.muyangplus.top/dl/dawn-tick/presets/version.json');
  assert.equal(
    presetSnapshotUrl('site', '0.2.0'),
    'https://www.muyangplus.top/dl/dawn-tick/presets/snapshot/presets-0.2.0.json',
  );
  assert.equal(
    presetContentsUrl('version.json'),
    'https://api.github.com/repos/muyangplus/dawn-tick-presets/contents/version.json',
  );
});

test('sourceForFeed：开发版只有 GitHub，其余渠道按选择', () => {
  assert.equal(sourceForFeed('site', 'dev'), 'github');
  assert.equal(sourceForFeed('github', 'dev'), 'github');
  for (const feed of ['beta', 'release'] as const) {
    assert.equal(sourceForFeed('site', feed), 'site');
    assert.equal(sourceForFeed('github', feed), 'github');
  }
});

test('assets 地址拼接：渠道分支 + raw 基地址，文件名按 URL 编码', () => {
  assert.equal(
    assetsVersionUrl('github', 'beta'),
    'https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/beta/version.json',
  );
  assert.equal(
    assetsSignedVersionUrl('site', 'release'),
    'https://www.muyangplus.top/dl/dawn-tick/release/version.signed.json',
  );
  assert.equal(
    assetsFileUrl('site', 'beta', 'DawnTick-0.6.6-beta-android.apk'),
    'https://www.muyangplus.top/dl/dawn-tick/beta/DawnTick-0.6.6-beta-android.apk',
  );
  assert.equal(
    assetsFileUrl('github', 'release', 'SHA256SUMS.txt'),
    'https://raw.githubusercontent.com/muyangplus/dawn-tick-assets/release/SHA256SUMS.txt',
  );
  assert.throws(() => assetsFileUrl('github', 'release', '  '), /文件名为空/);
  // 三个渠道各一条分支：dev→dev、beta→beta、release→release
  for (const feed of ['dev', 'beta', 'release'] as const) {
    assert.match(assetsVersionUrl('github', feed), new RegExp(`/dawn-tick-assets/${feed}/version\\.json$`));
  }
});
