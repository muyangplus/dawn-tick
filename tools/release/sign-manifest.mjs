/**
 * 更新清单签名：把 `version.json` 的原始字节与签名写进 `version.signed.json`，客户端经镜像取清单时据此验签。
 *
 * 用法：
 *   node tools/release/sign-manifest.mjs --generate          # 在 keys/ 生成密钥，并把公钥写入客户端
 *   UPDATE_SIGNING_KEY=... node tools/release/sign-manifest.mjs --out=out   # CI 发布时签名
 *
 * 约定：
 * - 私钥（PKCS#8 PEM）只从环境变量读，不写日志；
 * - 客户端没有内置公钥时跳过签名；有公钥而缺私钥，或私钥与公钥不配套时报错，各渠道都中止发布。
 */

import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SIGNED_VERSION_FILE, VERSION_JSON_FILE } from './version-json.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const PUBLIC_KEYS_FILE = join(ROOT, 'apps', 'web', 'src', 'config', 'update-public-keys.json');
export const PRIVATE_KEY_FILE = join(ROOT, 'keys', 'update-signing.pem');
export const SIGNED_VERSION_SCHEMA = 1;

const CURVE = 'prime256v1';
/** WebCrypto 只认 r||s 定长格式，不认 DER。 */
const DSA_ENCODING = 'ieee-p1363';

export function readPublicKeys(path = PUBLIC_KEYS_FILE) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function publicKeyText(key) {
  return key.export({ type: 'spki', format: 'der' }).toString('base64');
}

/** 对清单原始字节签名，返回 `version.signed.json` 的内容。 */
export function signManifest(bytes, privateKeyPem, publicKeys) {
  let privateKey;
  try {
    privateKey = createPrivateKey(privateKeyPem);
  } catch {
    // 不带原始错误：避免把密钥片段带进日志
    throw new Error('UPDATE_SIGNING_KEY 不是有效的 PEM 私钥');
  }
  if (privateKey.asymmetricKeyDetails?.namedCurve !== CURVE) throw new Error('UPDATE_SIGNING_KEY 不是 P-256 私钥');
  const publicKey = createPublicKey(privateKey);
  if (!publicKeys.includes(publicKeyText(publicKey))) {
    throw new Error('UPDATE_SIGNING_KEY 与客户端内置公钥不配套');
  }
  const signature = sign('sha256', bytes, { key: privateKey, dsaEncoding: DSA_ENCODING });
  return {
    schema: SIGNED_VERSION_SCHEMA,
    payload: Buffer.from(bytes).toString('base64'),
    signature: signature.toString('base64'),
  };
}

/** 内容与 `version.json` 一致且签名有效时返回 true。 */
export function verifySignedManifest(envelope, bytes, publicKeys) {
  if (envelope?.schema !== SIGNED_VERSION_SCHEMA) return false;
  const payload = Buffer.from(String(envelope.payload ?? ''), 'base64');
  if (!payload.equals(Buffer.from(bytes))) return false;
  const signature = Buffer.from(String(envelope.signature ?? ''), 'base64');
  return publicKeys.some((text) => {
    const key = createPublicKey({ key: Buffer.from(text, 'base64'), type: 'spki', format: 'der' });
    return verify('sha256', payload, { key, dsaEncoding: DSA_ENCODING }, signature);
  });
}

/** 给 `<outDir>/version.json` 签名；没有内置公钥时返回 false。 */
export function writeSignedManifest({ outDir = 'out', privateKeyPem = '', publicKeys = readPublicKeys() }) {
  if (publicKeys.length === 0) return false;
  if (privateKeyPem.trim() === '') throw new Error('缺少 UPDATE_SIGNING_KEY：客户端已内置公钥，清单必须签名');
  const bytes = readFileSync(join(outDir, VERSION_JSON_FILE));
  const envelope = signManifest(bytes, privateKeyPem, publicKeys);
  writeFileSync(join(outDir, SIGNED_VERSION_FILE), `${JSON.stringify(envelope)}\n`);
  return true;
}

/** 生成密钥对：私钥只写进 `keys/`（不入库），公钥追加到客户端的内置列表。 */
export function generateSigningKey({ privateKeyFile = PRIVATE_KEY_FILE, publicKeysFile = PUBLIC_KEYS_FILE } = {}) {
  if (existsSync(privateKeyFile)) throw new Error(`密钥已存在：${privateKeyFile}`);
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: CURVE });
  mkdirSync(dirname(privateKeyFile), { recursive: true });
  writeFileSync(privateKeyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
  const text = publicKeyText(publicKey);
  writeFileSync(publicKeysFile, `${JSON.stringify([...readPublicKeys(publicKeysFile), text], null, 2)}\n`);
  return text;
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--generate')) {
    const text = generateSigningKey();
    console.log(`私钥：${PRIVATE_KEY_FILE}`);
    console.log(`公钥：${text}`);
    return;
  }
  const outDir = args.find((item) => item.startsWith('--out='))?.slice('--out='.length) ?? 'out';
  const signed = writeSignedManifest({ outDir, privateKeyPem: process.env.UPDATE_SIGNING_KEY ?? '' });
  console.log(signed ? `写入 ${join(outDir, SIGNED_VERSION_FILE)}` : '客户端没有内置公钥，跳过清单签名');
}

const invokedDirectly = process.argv[1]?.replace(/\\/g, '/').endsWith('tools/release/sign-manifest.mjs');
if (invokedDirectly) {
  try {
    main();
  } catch (error) {
    console.error(`清单签名失败：${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
