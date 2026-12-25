import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_CHOICE,
  BUILT_IN_LINES,
  LINE_LIST_MAX_BYTES,
  chooseLines,
  choiceForFeed,
  githubMirrorsOf,
  linesFor,
  manifestRouteOf,
  needsLineList,
  orderLines,
  parseLineList,
  parseLineListText,
  pickLineList,
  type DownloadChoice,
} from '../src/lib/download-lines.ts';
import { updateTaskCopy } from '../src/copy/update-task.ts';
import { LINES_JSON, lineListOf, lineOf } from './kit/lines.ts';

const LIST = lineListOf();
const SITE_URL = 'https://www.muyangplus.top/dl/dawn-tick/release/a.exe';
const RELEASE_URL = 'https://github.com/o/r/releases/download/v1/a.exe';
const RAW_URL = 'https://raw.githubusercontent.com/o/r/main/a.exe';
const CUSTOM = 'https://mirror.example.com:8443/gh';

const github = (mirror: string): DownloadChoice => ({ source: 'github', mirror });

/** 只有一个 GitHub 来源的清单，镜像由用例给。 */
function withMirrors(mirrors: unknown): ReturnType<typeof lineListOf> {
  return lineListOf({ schema: 1, version: 1, sources: [{ id: 'github', bases: { release: 'https://github.com/' }, mirrors }] });
}

// —— 解析 ——

test('整份不认识时返回 null', () => {
  for (const value of [null, [], 'x', {}, { ...LINES_JSON, schema: 2 }, { ...LINES_JSON, version: '5' }, { ...LINES_JSON, sources: {} }]) {
    assert.equal(parseLineList(value), null, JSON.stringify(value)?.slice(0, 40));
  }
  assert.equal(parseLineListText('<html></html>'), null);
  assert.deepEqual(parseLineList({ ...LINES_JSON, extra: 1 }), LIST, '多出来的键不管');
});

test('超过 64 KB 的清单不收', () => {
  const text = JSON.stringify(LINES_JSON);
  assert.deepEqual(parseLineListText(text.padEnd(LINE_LIST_MAX_BYTES)), LIST);
  assert.equal(parseLineListText(text.padEnd(LINE_LIST_MAX_BYTES + 1)), null);
});

test('写坏的镜像只跳过它自己', () => {
  const good = 'https://good.example.com/{url}';
  const badUrls = [
    'http://bad.example.com/{url}',
    'https://user:pass@bad.example.com/{url}',
    'https://user@bad.example.com/{url}',
    'https://bad.example.com:8443/{url}',
    'https://10.0.0.1/{url}',
    'https://[::1]/{url}',
    'https://localhost/{url}',
    'https://bad.example.com/?u={url}',
    'https://bad.example.com/#{url}',
    'https://bad.example.com/',
    'https://bad.example.com/{url}/{path}',
    42,
  ];
  const badIds = ['auto', 'direct', 'first', 'Bad', '', 'a/b', null, 7];
  const list = withMirrors([
    { id: 'first', name: '第一', urls: { release: good } },
    ...badUrls.map((release, index) => ({ id: `bad${index}`, urls: { release } })),
    ...badIds.map((id) => ({ id, urls: { release: good } })),
    null,
    { id: 'unknown-kind', urls: { package: good } },
    { id: 'last', urls: { release: good, raw: 'http://bad.example.com/{url}' } },
  ]);
  assert.deepEqual(githubMirrorsOf(list), [
    { id: 'first', name: '第一', urls: { release: good } },
    { id: 'last', name: 'last', urls: { release: good } },
  ]);
});

test('写坏的来源只跳过它自己，镜像最多 20 个', () => {
  const list = lineListOf({
    schema: 1,
    version: 1,
    sources: [
      { id: 'auto', bases: { file: 'https://a.example.com/' } },
      { id: 'plain', bases: { file: 'http://a.example.com/' } },
      { id: 'site', bases: { file: 'https://a.example.com/' } },
      { id: 'site', bases: { file: 'https://b.example.com/' } },
      {
        id: 'github',
        bases: { release: 'https://github.com/' },
        mirrors: Array.from({ length: 25 }, (_, index) => ({ id: `m${index}`, urls: { release: 'https://m.example.com/{url}' } })),
      },
    ],
  });
  assert.deepEqual(list.sources.map((source) => source.id), ['site', 'github']);
  assert.equal(list.sources[0]?.bases.file, 'https://a.example.com/');
  assert.equal(githubMirrorsOf(list).length, 20);
});

test('探测参数：范围内照用，越界或类型不对时用默认值', () => {
  const usual = { bytes: 262_144, timeoutMs: 5_000, ttlHours: 24, minBytesPerSecond: 20_480, slowSeconds: 15, restMinutes: 60 };
  assert.deepEqual(LIST.probe, usual);
  const probeOf = (probe: unknown): unknown => lineListOf({ ...LINES_JSON, probe }).probe;
  assert.deepEqual(
    probeOf({ bytes: 65_536, timeout_ms: 20_000, ttl_hours: 1, min_bytes_per_second: 1024, slow_seconds: 60, rest_minutes: 5 }),
    { bytes: 65_536, timeoutMs: 20_000, ttlHours: 1, minBytesPerSecond: 1024, slowSeconds: 60, restMinutes: 5 },
  );
  assert.deepEqual(
    probeOf({ bytes: 65_535, timeout_ms: 20_001, ttl_hours: 0, min_bytes_per_second: '4096', slow_seconds: 5.5, rest_minutes: null }),
    usual,
  );
  assert.deepEqual(probeOf([]), usual);
});

test('取清单：刚取到的优先，否则用存下的与内置的里较新的', () => {
  const at = (version: number): typeof LIST => ({ ...LIST, version });
  const [old, builtIn, newer] = [at(1), at(2), at(3)];
  assert.equal(pickLineList(old, newer, builtIn), old);
  assert.equal(pickLineList(null, newer, builtIn), newer);
  assert.equal(pickLineList(null, old, builtIn), builtIn);
  assert.equal(pickLineList(null, null, builtIn), builtIn);
});

test('内置清单能解析，GitHub 有镜像且覆盖附件与 raw，官网没有镜像', () => {
  const mirrors = githubMirrorsOf(BUILT_IN_LINES);
  assert.ok(mirrors.length > 0);
  for (const mirror of mirrors) assert.deepEqual(Object.keys(mirror.urls).sort(), ['raw', 'release'], mirror.id);
  assert.deepEqual(BUILT_IN_LINES.sources.find((source) => source.id === 'site')?.mirrors, []);
});

// —— 列出线路 ——

test('linesFor：照清单先后列出，{url} 与 {path} 两种写法，没有对应写法的镜像不列', () => {
  assert.deepEqual(linesFor(LIST, { github: RELEASE_URL, site: SITE_URL }), [
    { id: 'site', name: '官网', url: SITE_URL },
    { id: 'github', name: 'GitHub', url: RELEASE_URL },
    { id: 'github/one.example.com', name: updateTaskCopy.mirrorLine('GitHub', '一号'), url: `https://one.example.com/${RELEASE_URL}` },
    {
      id: 'github/two.example.com',
      name: updateTaskCopy.mirrorLine('GitHub', '二号'),
      url: 'https://two.example.com/gh/o/r/releases/download/v1/a.exe',
    },
  ]);
  assert.deepEqual(linesFor(LIST, { site: undefined, github: RAW_URL }).map((line) => line.id), ['github', 'github/one.example.com']);
});

test('linesFor：地址里的 $ 原样代入；不认识的来源和地址只有原地址', () => {
  const tail = 'o/r/releases/download/v1/$&$1$$.exe';
  const urls = linesFor(LIST, { github: `https://github.com/${tail}` }).map((line) => line.url);
  assert.deepEqual(urls.slice(1), [`https://one.example.com/https://github.com/${tail}`, `https://two.example.com/gh/${tail}`]);
  const other = 'https://example.com/a.exe';
  assert.deepEqual(linesFor(LIST, { github: other }), [{ id: 'github', name: 'GitHub', url: other }]);
  assert.deepEqual(linesFor({ ...LIST, sources: [] }, { site: SITE_URL }), [{ id: 'site', name: 'site', url: SITE_URL }]);
});

// —— 按设置筛选 ——

test('chooseLines：来源与镜像的各种组合', () => {
  const all = linesFor(LIST, { site: SITE_URL, github: RELEASE_URL });
  const ids = (choice: DownloadChoice): string[] => chooseLines(all, choice).map((line) => line.id);
  const everything = ['site', 'github', 'github/one.example.com', 'github/two.example.com'];
  for (const mirror of ['auto', 'direct', 'one.example.com', CUSTOM]) {
    assert.deepEqual(ids({ source: 'auto', mirror }), everything, mirror);
    assert.deepEqual(ids({ source: 'site', mirror }), ['site'], mirror);
  }
  assert.deepEqual(ids(github('auto')), everything.slice(1));
  assert.deepEqual(ids(github('direct')), ['github']);
  assert.deepEqual(ids(github('two.example.com')), ['github/two.example.com']);
  assert.deepEqual(ids(github('gone.example.com')), [], '停用的镜像');
  assert.deepEqual(chooseLines(all, github(CUSTOM)), [
    { id: 'github/custom', name: updateTaskCopy.mirrorLine('GitHub', 'mirror.example.com:8443'), url: `${CUSTOM}/${RELEASE_URL}` },
  ]);
  assert.deepEqual(chooseLines(all.slice(0, 1), github(CUSTOM)), []);
});

test('choiceForFeed：开发版选了官网时按 GitHub 自动，其余不变', () => {
  const site: DownloadChoice = { source: 'site', mirror: 'direct' };
  assert.deepEqual(choiceForFeed(site, 'dev'), github('auto'));
  for (const feed of ['beta', 'release'] as const) assert.equal(choiceForFeed(site, feed), site);
  for (const choice of [AUTO_CHOICE, github('direct')]) assert.equal(choiceForFeed(choice, 'dev'), choice);
});

test('needsLineList：只用官网、直连或自定义地址时不用清单', () => {
  assert.equal(needsLineList(AUTO_CHOICE), true);
  assert.equal(needsLineList({ source: 'auto', mirror: 'direct' }), true);
  assert.equal(needsLineList(github('auto')), true);
  assert.equal(needsLineList(github('one.example.com')), true);
  assert.equal(needsLineList(github('direct')), false);
  assert.equal(needsLineList(github(CUSTOM)), false);
  assert.equal(needsLineList({ source: 'site', mirror: 'auto' }), false);
});

test('manifestRouteOf：自动时先直连、镜像备用；选定时只用选定的', () => {
  const backupMirrors = ['https://one.example.com/{url}'];
  const automatic = { mirror: '', backupMirrors };
  assert.deepEqual(manifestRouteOf(AUTO_CHOICE, LIST), { source: 'site', fallback: true, ...automatic });
  assert.deepEqual(manifestRouteOf({ source: 'auto', mirror: 'one.example.com' }, LIST), { source: 'site', fallback: true, ...automatic });
  assert.deepEqual(manifestRouteOf(github('auto'), LIST), { source: 'github', fallback: false, ...automatic });
  for (const [mirror, expected] of [
    ['direct', ''],
    ['one.example.com', 'https://one.example.com/{url}'],
    ['gone.example.com', ''],
    [CUSTOM, CUSTOM],
  ] as const) {
    assert.deepEqual(manifestRouteOf(github(mirror), LIST), { source: 'github', fallback: false, mirror: expected, backupMirrors: [] }, mirror);
  }
  const site = manifestRouteOf({ source: 'site', mirror: 'auto' }, LIST);
  assert.deepEqual([site.source, site.fallback], ['site', false]);
});

// —— 排先后 ——

test('orderLines：快的在前，两成以内照清单先后，不通的最后', () => {
  const lines = ['a', 'b', 'c', 'd', 'e'].map(lineOf);
  const order = (speeds: Record<string, number>): string =>
    orderLines(lines, new Map(Object.entries(speeds))).map((line) => line.id).join('');
  assert.equal(order({ a: 100, b: 500, c: 300, d: 900, e: 50 }), 'dbcae');
  assert.equal(order({ a: 80, b: 100, c: 79, d: 100, e: 90 }), 'abdce', '刚好八成算一样快，差一点就排后');
  assert.equal(order({ a: 79, b: 100, c: 100, d: 100, e: 100 }), 'bcdea');
  assert.equal(order({ a: 0, b: 1, d: 5 }), 'dbace', '没测过与不通的保持原先后');
});
