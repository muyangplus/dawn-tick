/** GitHub 镜像地址：设置项的规范化与校验。空串表示不用镜像。 */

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

/** 设置里可直接选的国内镜像，顺序即显示顺序。收录条件见 `docs/release/distribution.md`。 */
export const GITHUB_MIRRORS: readonly string[] = ['https://gh-proxy.com', 'https://xsadwsd.kdns.fr'];
