import { generateKeyPairSync } from 'node:crypto';

export interface SignedEnvelope {
  schema: number;
  payload: string;
  signature: string;
}

interface SignManifestScript {
  signManifest: (bytes: Uint8Array, privateKeyPem: string, publicKeys: readonly string[]) => SignedEnvelope;
}

/** 直接用发布脚本签名，保证发布与客户端两侧格式一致。 */
const script = (await import(
  new URL('../../../../tools/release/sign-manifest.mjs', import.meta.url).href
)) as SignManifestScript;

export interface SigningKey {
  publicKey: string;
  signBytes: (bytes: Uint8Array) => SignedEnvelope;
  sign: (manifest: unknown) => SignedEnvelope;
}

export function createSigningKey(): SigningKey {
  const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicKey = pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const signBytes = (bytes: Uint8Array): SignedEnvelope => script.signManifest(bytes, pem, [publicKey]);
  return {
    publicKey,
    signBytes,
    sign: (manifest) => signBytes(new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`)),
  };
}
