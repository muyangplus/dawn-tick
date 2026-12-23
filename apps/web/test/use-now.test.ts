import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { msToNextTick, subscribeTick } from '../src/lib/use-now.ts';

const START = Date.UTC(2026, 9, 18, 10, 30, 15, 250);

interface FakeDocument {
  setVisibility: (state: 'visible' | 'hidden') => void;
  /** 当前挂着的 visibilitychange 监听数 */
  listeners: () => number;
}

function installDocument(t: TestContext): FakeDocument {
  const target = new EventTarget();
  const handlers = new Set<unknown>();
  let visibilityState = 'visible';
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: (type: string, handler: EventListener) => {
        handlers.add(handler);
        target.addEventListener(type, handler);
      },
      removeEventListener: (type: string, handler: EventListener) => {
        handlers.delete(handler);
        target.removeEventListener(type, handler);
      },
    },
  });
  t.after(() => {
    if (previous === undefined) Reflect.deleteProperty(globalThis, 'document');
    else Object.defineProperty(globalThis, 'document', previous);
  });
  return {
    setVisibility: (state) => {
      visibilityState = state;
      target.dispatchEvent(new Event('visibilitychange'));
    },
    listeners: () => handlers.size,
  };
}

interface Clock {
  /** 还没触发也没取消的计时器数 */
  pending: () => number;
  created: () => number;
}

/** 接管时钟，并在模拟的 setTimeout 外再包一层，数出挂着的计时器。 */
function installClock(t: TestContext): Clock {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: START });
  const mockedSet = globalThis.setTimeout;
  const mockedClear = globalThis.clearTimeout;
  const live = new Set<unknown>();
  let created = 0;
  globalThis.setTimeout = ((handler: () => void, delay: number) => {
    created += 1;
    const timer = mockedSet(() => {
      live.delete(timer);
      handler();
    }, delay);
    live.add(timer);
    return timer;
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((timer: ReturnType<typeof setTimeout>) => {
    live.delete(timer);
    mockedClear(timer);
  }) as typeof clearTimeout;
  t.after(() => {
    globalThis.setTimeout = mockedSet;
    globalThis.clearTimeout = mockedClear;
    t.mock.timers.reset();
  });
  return { pending: () => live.size, created: () => created };
}

test('距下一个整间隔的毫秒数，正好在整点上时等满一个间隔', () => {
  const minute = Date.UTC(2026, 9, 18, 10, 30);
  assert.equal(msToNextTick(minute, 60_000), 60_000);
  assert.equal(msToNextTick(minute + 1, 60_000), 59_999);
  assert.equal(msToNextTick(minute + 59_999, 60_000), 1);
  assert.equal(msToNextTick(minute + 12_345, 1000), 655);
  assert.equal(msToNextTick(minute + 12_345, 10_000), 7655);
});

test('回调落在整间隔上，之后按间隔继续', (t) => {
  installDocument(t);
  installClock(t);
  const seen: number[] = [];
  const cancel = subscribeTick(60_000, (now) => seen.push(now));
  t.after(cancel);
  const first = Date.UTC(2026, 9, 18, 10, 31);
  t.mock.timers.tick(first - START - 1);
  assert.deepEqual(seen, [], '没到整分不回调');
  t.mock.timers.tick(1);
  assert.deepEqual(seen, [first]);
  t.mock.timers.tick(60_000);
  assert.deepEqual(seen, [first, first + 60_000]);
});

test('间隔相同的订阅共用一个计时器，收到同一个时刻；间隔不同的各自计时', (t) => {
  installDocument(t);
  const clock = installClock(t);
  const left: number[] = [];
  const right: number[] = [];
  const cancels = [subscribeTick(1000, (now) => left.push(now))];
  t.after(() => cancels.forEach((cancel) => cancel()));
  t.mock.timers.tick(100);
  cancels.push(subscribeTick(1000, (now) => right.push(now)));
  assert.equal(clock.pending(), 1);
  assert.equal(clock.created(), 1);
  t.mock.timers.tick(650);
  assert.deepEqual(left, [START + 750]);
  assert.deepEqual(right, left);
  assert.equal(clock.pending(), 1);
  cancels.push(subscribeTick(60_000, () => {}));
  assert.equal(clock.pending(), 2);
});

test('取消一个不影响其余，全部取消后停表并移除监听，可再次订阅', (t) => {
  const page = installDocument(t);
  const clock = installClock(t);
  const left: number[] = [];
  const right: number[] = [];
  const cancelLeft = subscribeTick(1000, (now) => left.push(now));
  const cancelRight = subscribeTick(1000, (now) => right.push(now));
  assert.equal(page.listeners(), 1);
  cancelLeft();
  assert.equal(clock.pending(), 1);
  t.mock.timers.tick(750);
  assert.deepEqual([left.length, right.length], [0, 1]);
  cancelRight();
  assert.deepEqual([clock.pending(), page.listeners()], [0, 0]);
  t.mock.timers.tick(5000);
  assert.equal(right.length, 1);

  const cancelAgain = subscribeTick(1000, (now) => right.push(now));
  assert.deepEqual([clock.pending(), page.listeners()], [1, 1]);
  t.mock.timers.tick(1000);
  assert.equal(right.length, 2);
  cancelAgain();
  assert.deepEqual([clock.pending(), page.listeners()], [0, 0]);
});

test('页面隐藏后停表，回到前台立即补一次再按整间隔继续', (t) => {
  const page = installDocument(t);
  const clock = installClock(t);
  const seen: number[] = [];
  const cancel = subscribeTick(1000, (now) => seen.push(now));
  t.after(cancel);
  page.setVisibility('hidden');
  assert.deepEqual(seen, [], '转入后台不回调');
  t.mock.timers.tick(10_000);
  assert.deepEqual(seen, []);
  assert.equal(clock.pending(), 0);

  page.setVisibility('visible');
  const back = START + 10_000;
  assert.deepEqual(seen, [back]);
  assert.equal(clock.pending(), 1);
  t.mock.timers.tick(749);
  assert.equal(seen.length, 1);
  t.mock.timers.tick(1);
  assert.deepEqual(seen, [back, back + 750]);
});

test('短暂切走又回来不会多出一个计时器', (t) => {
  const page = installDocument(t);
  const clock = installClock(t);
  const seen: number[] = [];
  const cancel = subscribeTick(1000, (now) => seen.push(now));
  t.after(cancel);
  page.setVisibility('hidden');
  t.mock.timers.tick(100);
  page.setVisibility('visible');
  assert.equal(clock.pending(), 1);
  assert.deepEqual(seen, [START + 100]);
  t.mock.timers.tick(650);
  assert.deepEqual(seen, [START + 100, START + 750]);
});

test('没有 document 时照常计时', (t) => {
  const clock = installClock(t);
  const seen: number[] = [];
  const cancel = subscribeTick(1000, (now) => seen.push(now));
  t.mock.timers.tick(750);
  assert.deepEqual(seen, [START + 750]);
  cancel();
  assert.equal(clock.pending(), 0);
});
