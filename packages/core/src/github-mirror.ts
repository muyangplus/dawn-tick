/**
 * GitHub 镜像设置：`auto` 自动选，`direct` 直连，线路清单里的镜像代号（它的域名），或自定义的镜像地址。
 * 可选的镜像在线路清单里，见 `apps/web/src/lib/download-lines.ts`。
 */

export const GITHUB_MIRROR_AUTO = 'auto';
export const GITHUB_MIRROR_DIRECT = 'direct';

/** 镜像代号：域名，不带协议。 */
const MIRROR_ID = /^[a-z0-9][a-z0-9.-]{0,79}$/;

/** 0.15.0 及以前空串为直连，内置镜像存成地址；读取时换成现在的写法，清单里没有的地址按自定义保留。 */
const LEGACY_MIRRORS: ReadonlyMap<string, string> = new Map([
  ['', GITHUB_MIRROR_DIRECT],
  ['https://gh-proxy.com', 'gh-proxy.com'],
]);

export function isCustomGithubMirror(value: string): boolean {
  return value.includes('://');
}

/** 设置项的规范化：地址去掉末尾斜杠，旧值换成现在的写法。 */
export function normalizeGithubMirrorSetting(value: string): string {
  const mirror = normalizeGithubMirror(value);
  return LEGACY_MIRRORS.get(mirror) ?? mirror;
}

/** 设置项允许的值：自动、直连、镜像代号，或合法的镜像地址。 */
export function checkGithubMirrorSetting(value: string): string | null {
  const mirror = normalizeGithubMirrorSetting(value);
  return MIRROR_ID.test(mirror) ? null : checkGithubMirror(mirror);
}

/** 去掉首尾空白与末尾斜杠，便于直接拼接原始地址。 */
export function normalizeGithubMirror(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

/** 只收不带账号、查询串与片段的 https 地址；合法或为空时返回 null。 */
export function checkGithubMirror(value: string): string | null {
  const mirror = normalizeGithubMirror(value);
  if (mirror === '') return null;
  let url: URL;
  try {
    url = new URL(mirror);
  } catch {
    return '镜像地址格式不对，请以 https:// 开头';
  }
  if (!/^https:\/\/[^/]/i.test(mirror)) return '镜像地址需要以 https:// 开头';
  if (url.username !== '' || url.password !== '') return '镜像地址不能带用户名或密码';
  if (/[?#\s\\]/.test(mirror)) return '镜像地址不能带空格、? 或 #';
  return null;
}
