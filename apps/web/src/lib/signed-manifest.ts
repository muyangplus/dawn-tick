/**
 * 已签名的更新清单 `version.signed.json`：`payload` 是 version.json 原始字节的 base64，
 * `signature` 是对这些字节的 ECDSA P-256 / SHA-256 签名。发布侧见 `tools/release/sign-manifest.mjs`。
 *
 * 清单与签名放在同一个文件里：一次请求取齐，不会因为镜像缓存拿到不配套的两份；
 * 安卓的 CapacitorHttp 会重新序列化 JSON 响应，base64 不受影响。
 */

import updatePublicKeys from '../config/update-public-keys.json' with { type: 'json' };
import { updateTaskCopy } from '../copy/update-task.ts';

export const SIGNED_VERSION_SCHEMA = 1;

/** 内置公钥（SPKI DER 的 base64）。任意一个验过即可，换密钥时新旧并存。 */
export const UPDATE_PUBLIC_KEYS: readonly string[] = updatePublicKeys;

const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGNATURE_BYTES = 64;

export type SignedManifestResult = { ok: true; value: unknown } | { ok: false; error: string };

function decodeBase64(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

/** 先验签，通过后才解析 `payload`。 */
export async function openSignedManifest(
  envelope: unknown,
  publicKeys: readonly string[] = UPDATE_PUBLIC_KEYS,
): Promise<SignedManifestResult> {
  if (typeof envelope !== 'object' || envelope === null || Array.isArray(envelope)) {
    return { ok: false, error: updateTaskCopy.manifestInvalid };
  }
  const { schema, payload, signature } = envelope as Record<string, unknown>;
  if (schema !== SIGNED_VERSION_SCHEMA || typeof payload !== 'string' || typeof signature !== 'string') {
    return { ok: false, error: updateTaskCopy.manifestInvalid };
  }
  const data = decodeBase64(payload);
  const signed = decodeBase64(signature);
  if (data === null || signed === null || signed.length !== SIGNATURE_BYTES) {
    return { ok: false, error: updateTaskCopy.manifestInvalid };
  }
  const subtle = globalThis.crypto?.subtle;
  if (subtle === undefined) return { ok: false, error: updateTaskCopy.noSignatureSupport };
  for (const encoded of publicKeys) {
    const der = decodeBase64(encoded);
    if (der === null) continue;
    try {
      const key = await subtle.importKey('spki', der, ALGORITHM, false, ['verify']);
      if (!(await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signed, data))) continue;
    } catch {
      continue;
    }
    try {
      return { ok: true, value: JSON.parse(new TextDecoder().decode(data)) as unknown };
    } catch {
      return { ok: false, error: updateTaskCopy.manifestInvalid };
    }
  }
  return { ok: false, error: updateTaskCopy.signatureMismatch };
}
