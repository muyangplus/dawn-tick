import test from 'node:test';
import assert from 'node:assert/strict';
import { DEV_ROLLING_TAG, artifactPrefix, nextBetaNumber, planRelease } from './plan.mjs';

const V = '0.1.0';

test('dev 渠道使用固定滚动标签', () => {
  const plan = planRelease({ ref: 'refs/heads/dev', version: V, dispatchChannel: 'dev', runNumber: 9 });
  assert.equal(plan.channel, 'dev');
  assert.equal(plan.tag, DEV_ROLLING_TAG);
  assert.equal(plan.buildRef, 'dev');
  assert.equal(plan.rolling, true);
  assert.equal(plan.prerelease, true);
});

test('定时任务发 dev 渠道', () => {
  const plan = planRelease({ ref: 'refs/heads/main', eventName: 'schedule', version: V });
  assert.equal(plan.channel, 'dev');
  assert.equal(plan.tag, DEV_ROLLING_TAG);
  assert.equal(plan.buildRef, 'dev');
});

test('beta 渠道默认不带 -beta，用纯版本号发预发布', () => {
  const fallback = planRelease({ ref: 'refs/heads/main', version: V, dispatchChannel: 'beta' });
  assert.equal(fallback.channel, 'beta');
  assert.equal(fallback.tag, 'v0.1.0');
  assert.equal(fallback.buildRef, 'main');
  assert.equal(fallback.prerelease, true);
});

test('beta 渠道可在发布时指定 -beta / 序号', () => {
  const bare = planRelease({ ref: 'refs/heads/main', version: V, dispatchChannel: 'beta', betaSuffix: 'bare' });
  assert.equal(bare.tag, 'v0.1.0-beta');
  const numbered = planRelease({ ref: 'refs/heads/main', version: V, dispatchChannel: 'beta', betaSuffix: '3' });
  assert.equal(numbered.tag, 'v0.1.0-beta.3');
});

test('beta 分支已移除：dev 之外的普通分支按 dev 处理', () => {
  const plan = planRelease({ ref: 'refs/heads/beta', version: V });
  assert.equal(plan.channel, 'dev');
  assert.equal(plan.buildRef, 'dev');
});

test('版本号变化后 beta 从 1 重新开始', () => {
  assert.equal(nextBetaNumber(['v0.1.0-beta.5'], '0.2.0'), 1);
  assert.equal(nextBetaNumber([], '0.2.0'), 1);
});

test('打标签触发正式发布', () => {
  const plan = planRelease({ ref: 'refs/tags/v0.2.0', version: '0.2.0' });
  assert.equal(plan.channel, 'release');
  assert.equal(plan.tag, 'v0.2.0');
  assert.equal(plan.buildRef, 'v0.2.0');
  assert.equal(plan.prerelease, false);
  assert.equal(plan.title, '晓刻 v0.2.0');
});

test('纯版本号标签带 [prerelease] 说明时按测试版预发布', () => {
  const plan = planRelease({
    ref: 'refs/tags/v0.2.0',
    version: '0.2.0',
    tagMessage: '[prerelease] 0.2.0 测试版',
  });
  assert.equal(plan.channel, 'beta');
  assert.equal(plan.tag, 'v0.2.0');
  assert.equal(plan.prerelease, true);

  const stable = planRelease({ ref: 'refs/tags/v0.2.0', version: '0.2.0', tagMessage: '正式版' });
  assert.equal(stable.channel, 'release');
  assert.equal(stable.prerelease, false);
});

test('打 beta 标签沿用该标签（可带序号或不带）', () => {
  const numbered = planRelease({ ref: 'refs/tags/v0.2.0-beta.1', version: '0.2.0' });
  assert.equal(numbered.channel, 'beta');
  assert.equal(numbered.tag, 'v0.2.0-beta.1');
  assert.equal(numbered.prerelease, true);

  const plain = planRelease({ ref: 'refs/tags/v0.2.0-beta', version: '0.2.0' });
  assert.equal(plain.channel, 'beta');
  assert.equal(plain.tag, 'v0.2.0-beta');
  assert.equal(plain.prerelease, true);
});

test('手动触发 release 渠道使用 main', () => {
  const plan = planRelease({ ref: 'refs/heads/dev', version: '0.2.0', dispatchChannel: 'release' });
  assert.equal(plan.channel, 'release');
  assert.equal(plan.tag, 'v0.2.0');
  assert.equal(plan.buildRef, 'main');
  assert.equal(plan.prerelease, false);
});

test('非法渠道与版本被拒绝', () => {
  assert.throws(() => planRelease({ ref: 'refs/heads/dev', version: V, dispatchChannel: 'nightly' }), /未知渠道/);
  assert.throws(() => planRelease({ ref: 'refs/heads/dev', version: '1.0' }), /版本号格式不正确/);
});

test('beta 后缀只接受 plain、bare 或数字（拼进标签与 GITHUB_OUTPUT）', () => {
  for (const bad of ['1$(id)', '1\nbuildRef=evil', 'beta', '1 2']) {
    assert.throws(() => planRelease({ ref: 'refs/heads/dev', eventName: 'workflow_dispatch', version: '0.7.0', dispatchChannel: 'beta', betaSuffix: bad }), /beta 后缀/);
  }
  assert.equal(planRelease({ ref: 'refs/heads/dev', eventName: 'workflow_dispatch', version: '0.7.0', dispatchChannel: 'beta', betaSuffix: '3' }).tag, 'v0.7.0-beta.3');
});

test('打的标签与 package.json 版本不一致时拒绝发布', () => {
  assert.throws(() => planRelease({ ref: 'refs/tags/v0.7.0', version: '0.6.12' }), /不一致/);
  assert.throws(() => planRelease({ ref: 'refs/tags/v0.7.0-beta.1', version: '0.6.12' }), /不一致/);
  assert.equal(planRelease({ ref: 'refs/tags/v0.7.0', version: '0.7.0' }).channel, 'release');
});

test('产物名前缀：-beta.N 标签带序号，其余标签只写渠道', () => {
  const beta = (tag) => artifactPrefix({ appVersion: '0.9.2', channel: 'beta', tag });
  assert.equal(beta('v0.9.2-beta.2'), 'DawnTick-0.9.2-beta.2');
  assert.equal(beta('v0.9.2-beta.12'), 'DawnTick-0.9.2-beta.12');
  assert.equal(beta('v0.9.2-beta'), 'DawnTick-0.9.2-beta');
  assert.equal(beta('v0.9.2'), 'DawnTick-0.9.2-beta');
  assert.equal(artifactPrefix({ appVersion: '0.9.2', channel: 'release', tag: 'v0.9.2' }), 'DawnTick-0.9.2-release');
});

test('发布计划里的产物名前缀随标签走，相邻两个测试版不重名', () => {
  const beta = (n) => planRelease({ ref: `refs/tags/v0.9.2-beta.${n}`, version: '0.9.2' }).artifactPrefix;
  assert.equal(beta(1), 'DawnTick-0.9.2-beta.1');
  assert.equal(beta(2), 'DawnTick-0.9.2-beta.2');
  assert.equal(planRelease({ ref: 'refs/tags/v0.9.2', version: '0.9.2' }).artifactPrefix, 'DawnTick-0.9.2-release');

  const dev = planRelease({ ref: 'refs/heads/dev', version: '0.9.2', dispatchChannel: 'dev', runNumber: 9 });
  assert.equal(dev.artifactPrefix, `DawnTick-${dev.appVersion}-dev`);
});
