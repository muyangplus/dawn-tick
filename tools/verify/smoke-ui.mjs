import { execSync, fork } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

// 固定产品主时区：CI runner 默认 UTC 会让首次启动的「系统时区对齐」把设置改成 UTC，时间文案断言全飘
process.env.TZ = 'Asia/Shanghai';

const repo = process.cwd();
const webDir = join(repo, 'apps/web');
const outDir = join(webDir, 'smoke-dist');
const CHILD_FLAG = '--run-case';
/** 最慢的用例在一分钟以内；卡住时不拖住整次检查。 */
const CASE_TIMEOUT_MS = 5 * 60_000;
const entryUrl = pathToFileURL(join(outDir, 'entry.js')).href;

/** 冒烟固定在当前时钟上：断言按「今天」推算日期，真实日期一变就会飘。 */
const FIXED_NOW = Date.parse('2026-10-18T18:30:00+08:00');

function freezeClock() {
  const RealDate = Date;
  class FrozenDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(FIXED_NOW);
      else super(...args);
    }
    static now() {
      return FIXED_NOW;
    }
  }
  Object.defineProperty(globalThis, 'Date', { value: FrozenDate, configurable: true, writable: true });
  if (typeof globalThis.window === 'object' && globalThis.window !== null) {
    Object.defineProperty(globalThis.window, 'Date', { value: FrozenDate, configurable: true, writable: true });
  }
}

function build() {
  execSync('pnpm exec vite build --ssr smoke/entry.tsx --outDir smoke-dist --emptyOutDir', {
    cwd: webDir,
    stdio: 'inherit',
  });
}

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const { window } = dom;

  const mediaQueryStub = (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  });

  class ObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }

  window.matchMedia = mediaQueryStub;
  window.scrollTo = () => {};
  // jsdom 没有 Notification：给一个可切换权限的桩，让「未申请 / 已允许 / 已拒绝」三态可断言
  class NotificationStub {
    static get permission() {
      return globalThis.__notifyPermission ?? 'default';
    }
    static requestPermission() {
      return Promise.resolve(globalThis.__notifyPermission ?? 'default');
    }
  }
  Object.defineProperty(globalThis, 'Notification', {
    value: NotificationStub,
    configurable: true,
    writable: true,
  });
  window.ResizeObserver = ObserverStub;
  window.IntersectionObserver = ObserverStub;
  window.Element.prototype.scrollIntoView = () => {};
  window.Element.prototype.hasPointerCapture = () => false;
  window.Element.prototype.setPointerCapture = () => {};
  window.Element.prototype.releasePointerCapture = () => {};

  // 镜像 jsdom 的 window 全局（HTMLFormElement 等 DOM 类），不覆盖 Node 已有的全局
  for (const key of Object.getOwnPropertyNames(window)) {
    if (key in globalThis) continue;
    try {
      Object.defineProperty(globalThis, key, { get: () => window[key], configurable: true });
    } catch {
      // 无法定义的属性跳过
    }
  }

  const essentials = {
    window,
    document: window.document,
    navigator: window.navigator,
    location: window.location,
    getComputedStyle: window.getComputedStyle.bind(window),
    matchMedia: mediaQueryStub,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    dispatchEvent: window.dispatchEvent.bind(window),
    requestAnimationFrame: (callback) => setTimeout(() => callback(Date.now()), 16),
    cancelAnimationFrame: (handle) => clearTimeout(handle),
    IS_REACT_ACT_ENVIRONMENT: false,
  };

  // Node 也定义了这些名字，但它们必须来自 jsdom，否则在 DOM 节点上派发事件会类型不符
  for (const key of ['Event', 'CustomEvent', 'EventTarget', 'DOMException', 'MessageEvent']) {
    if (window[key] !== undefined) essentials[key] = window[key];
  }

  for (const [key, value] of Object.entries(essentials)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  return dom;
}

/** 子进程：只跑一个用例，结果经 IPC 交回主进程。 */
async function runChild(name) {
  const dom = setupDom();
  freezeClock();
  const rejections = [];
  process.on('unhandledRejection', (reason) => rejections.push(reason instanceof Error ? (reason.stack ?? String(reason)) : String(reason)));
  const consoleErrors = [];
  const originalError = console.error;
  console.error = (...args) => {
    consoleErrors.push(args.map((item) => String(item)).join(' '));
    originalError(...args);
  };

  const { runSmokeCase } = await import(entryUrl);
  const results = [];
  try {
    await runSmokeCase(name, results);
  } catch (error) {
    // 抛错不吞掉已跑完的断言：照常输出，并标出中断位置
    const last = results.at(-1)?.name ?? '(尚无断言)';
    results.push({
      name: `用例中途抛错（上一条断言：${last}）`,
      ok: false,
      detail: error instanceof Error ? (error.stack ?? error.message) : String(error),
    });
  }
  const errors = consoleErrors.filter((line) => /Error:/.test(line));
  await new Promise((resolve) => process.send({ results, rejections, errors }, resolve));
  dom.window.close();
  // 应用里还有定时器在跑，不等它们结束
  process.exit(0);
}

/** 在独立进程里跑一个用例；超时、崩溃与没有交回结果都算失败。 */
function runCase(name) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const child = fork(fileURLToPath(import.meta.url), [CHILD_FLAG, name], { cwd: repo, silent: true });
    let output = '';
    let report = null;
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('message', (message) => { report = message; });
    const timer = setTimeout(() => child.kill('SIGKILL'), CASE_TIMEOUT_MS);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ name, report, output, exit: signal ?? code, seconds: (Date.now() - startedAt) / 1000 });
    });
  });
}

function printCase({ name, report, output, exit, seconds }) {
  console.log(`\n—— ${name}（${report?.results.length ?? 0} 项，${seconds.toFixed(1)} 秒）`);
  if (report === null) {
    console.error(`${output.trim()}\n[FAIL] 用例没有交回结果（退出：${exit}）`);
    return 1;
  }
  let failed = 0;
  for (const result of report.results) {
    console.log(`${result.ok ? '[PASS]' : '[FAIL]'} ${result.name}${result.detail === '' ? '' : `  ${result.detail}`}`);
    if (!result.ok) failed += 1;
  }
  if (report.results.length === 0) {
    failed += 1;
    console.error('[FAIL] 用例没有任何断言');
  }
  if (report.rejections.length > 0) {
    failed += 1;
    console.error(`[FAIL] 未处理的异步错误 ${report.rejections.length} 条：${report.rejections.join(' | ')}`);
  }
  if (report.errors.length > 0) {
    failed += 1;
    console.error(`[FAIL] 控制台错误 ${report.errors.length} 条：${report.errors.slice(0, 3).join(' | ')}`);
  }
  return failed;
}

async function main(selected) {
  console.log('打包冒烟入口…');
  build();
  setupDom();
  const { SMOKE_CASES } = await import(entryUrl);
  const unknown = selected.filter((name) => !SMOKE_CASES.includes(name));
  if (unknown.length > 0) {
    console.error(`没有这个用例：${unknown.join('、')}\n可选：${SMOKE_CASES.join('、')}`);
    return 1;
  }

  const names = selected.length > 0 ? selected : SMOKE_CASES;
  const reports = new Map();
  const queue = [...names];
  const worker = async () => {
    for (let name = queue.shift(); name !== undefined; name = queue.shift()) reports.set(name, await runCase(name));
  };
  // 用例大半时间在等渲染，并行数可以多于处理器数
  await Promise.all(Array.from({ length: Math.min(availableParallelism() * 2, names.length) }, worker));

  // 按用例表的顺序输出，与谁先跑完无关
  let failed = 0;
  let total = 0;
  const failedCases = [];
  for (const name of names) {
    const outcome = reports.get(name);
    const count = printCase(outcome);
    if (count > 0) failedCases.push(name);
    failed += count;
    total += outcome.report?.results.length ?? 0;
  }

  // 断言总数下限：拆分或改写冒烟时防止整段断言被静默丢掉
  const { minChecks } = JSON.parse(readFileSync(new URL('../../apps/web/smoke/baseline.json', import.meta.url), 'utf8'));
  if (selected.length === 0 && total < minChecks) {
    failed += 1;
    console.error(`断言数 ${total} 少于基线 ${minChecks}（apps/web/smoke/baseline.json）`);
  }
  if (failed > 0) {
    console.error(`\n冒烟测试未通过 ${failed} 项${failedCases.length > 0 ? `。单独重跑：pnpm ui:smoke ${failedCases.join(' ')}` : ''}`);
    return 1;
  }
  console.log(`\n冒烟测试通过（${names.length} 个用例，${total} 项）`);
  return 0;
}

const args = process.argv.slice(2).filter((item) => item !== '--');
if (args[0] === CHILD_FLAG) {
  await runChild(args[1]);
} else {
  process.exit(await main(args).catch((error) => {
    console.error(error);
    return 1;
  }));
}
