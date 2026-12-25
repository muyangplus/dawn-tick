/**
 * GitHub 镜像加速：把原始地址整条接在镜像地址后面（`<镜像>/https://raw.githubusercontent.com/…`）。
 *
 * 镜像由第三方运营，经它取到的内容一律不可信：清单要通过验签（`signed-manifest.ts`），
 * 安装包要与可信清单里的 SHA-256 一致。GitHub API 与校验文件不经过镜像。
 * 这里只用于读取清单，安装包的线路见 `download-lines.ts`。
 */

const MIRRORED_PREFIXES = ['https://raw.githubusercontent.com/', 'https://github.com/'] as const;

/** 没有配置镜像，或地址不在加速范围内时返回 null。 */
export function mirroredUrl(mirror: string | undefined, url: string): string | null {
  if (mirror === undefined || mirror === '') return null;
  if (!MIRRORED_PREFIXES.some((prefix) => url.startsWith(prefix))) return null;
  // 自定义地址直接接原始地址，线路清单里的写法带占位
  if (!mirror.includes('{')) return `${mirror}/${url}`;
  const path = url.slice(MIRRORED_PREFIXES.find((prefix) => url.startsWith(prefix))!.length);
  return mirror.replace('{path}', () => path).replace('{url}', () => url);
}
