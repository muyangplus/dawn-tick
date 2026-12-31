// 学校适配信息的来源验证：由总密钥算出这个版本、平台的密钥与请求头，写进后面打包步骤的环境变量。
//
//   GIVE_KEY=… node tools/release/give-key.mjs --version=0.17.0 --platform=windows
//
// 只在 GitHub Actions 的测试版与正式版打包前运行；没有配置 GIVE_KEY 时跳过，应用照常能提交。
// 约定见 docs/design/adapt.contract.md。
import { createHmac } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const PLATFORMS = ['windows', 'android'];

/** 由总密钥（64 位小写十六进制）算出安装包里要放的三项。 */
export function deriveGiveKey(masterHex, version, platform) {
  if (!/^[0-9a-f]{64}$/.test(masterHex)) throw new Error('GIVE_KEY 不是 64 位小写十六进制');
  if (!/^[0-9A-Za-z.+-]{1,40}$/.test(version)) throw new Error(`版本号格式不对：${version}`);
  if (!PLATFORMS.includes(platform)) throw new Error(`平台只能是 ${PLATFORMS.join('、')}`);
  const master = Buffer.from(masterHex, 'hex');
  const hmac = (text) => createHmac('sha256', master).update(text).digest('hex');
  return {
    from: `${version}/${platform}`,
    key: hmac(`dawn-tick/${version}/${platform}`),
    header: `X-${hmac('dawn-tick/header').slice(0, 12)}`,
  };
}

function main() {
  const master = (process.env.GIVE_KEY ?? '').trim();
  if (master === '') {
    console.log('未配置 GIVE_KEY，安装包不带来源验证');
    return;
  }
  const option = (name) => process.argv.find((item) => item.startsWith(`--${name}=`))?.slice(name.length + 3) ?? '';
  const envFile = process.env.GITHUB_ENV;
  if (!envFile) throw new Error('只能在 GitHub Actions 里运行');
  const { from, key, header } = deriveGiveKey(master, option('version'), option('platform'));
  // 先遮住再写入，后面步骤的日志里也不会出现
  console.log(`::add-mask::${key}`);
  console.log(`::add-mask::${header}`);
  appendFileSync(envFile, `DT_GIVE_FROM=${from}\nDT_GIVE_KEY=${key}\nDT_GIVE_HEADER=${header}\n`);
  console.log(`来源验证已备好：${from}`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();
