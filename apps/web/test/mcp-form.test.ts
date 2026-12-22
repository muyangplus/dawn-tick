import test from 'node:test';
import assert from 'node:assert/strict';
import { mcpCopy as copy } from '../src/copy/mcp.ts';
import { EMPTY_SERVER_FORM, formOf, formProblem, parseArgs, parseEnv, secretTextOf, targetChanged, type ServerForm } from '../src/mcp/server-form.ts';
import { mcpServer } from './kit/mcp.ts';

const http = (patch: Partial<ServerForm> = {}): ServerForm => ({ ...EMPTY_SERVER_FORM, name: '图书馆', url: 'https://lib.example.com/mcp', ...patch });
const local = (patch: Partial<ServerForm> = {}): ServerForm => ({ ...EMPTY_SERVER_FORM, kind: 'stdio', name: '本机', program: 'npx', ...patch });

test('名称：必填、不超过 30 字、不重名（自己除外）', () => {
  const existing = mcpServer();
  assert.equal(formProblem(http({ name: '  ' }), [], null), copy.nameMissing);
  assert.equal(formProblem(http({ name: '长'.repeat(31) }), [], null), copy.nameTooLong);
  assert.equal(formProblem(http({ name: '长'.repeat(30) }), [], null), null);
  assert.equal(formProblem(http({ name: ' 图书馆 ' }), [existing], null), copy.nameTaken);
  assert.equal(formProblem(http(), [existing], existing), null);
});

test('远程服务：地址必填；带令牌时公网要 https，沿用旧令牌也算', () => {
  const plain = 'http://lib.example.com/mcp';
  assert.match(formProblem(http({ url: '' }), [], null) ?? '', /服务地址/);
  assert.equal(formProblem(http({ url: plain }), [], null), null);
  assert.match(formProblem(http({ url: plain, secret: 'tk' }), [], null) ?? '', /https/);
  const saved = mcpServer({ url: plain, secret: 'enc:v1:a' });
  assert.match(formProblem(http({ url: plain }), [saved], saved) ?? '', /https/);
  assert.equal(formProblem(http({ url: plain, clearSecret: true }), [saved], saved), null);
});

test('换成别的地址且没填新令牌：旧令牌不会带过去，不按带令牌校验', () => {
  const saved = mcpServer({ secret: 'enc:v1:a' });
  assert.equal(formProblem(http({ url: 'http://other.example.com/mcp' }), [saved], saved), null);
});

test('本机程序：程序必填，环境变量逐行校验', () => {
  assert.equal(formProblem(local({ program: ' ' }), [], null), copy.programMissing);
  assert.equal(formProblem(local(), [], null), null);
  assert.equal(formProblem(local({ secret: 'A=1\nB=2' }), [], null), null);
  assert.equal(formProblem(local({ secret: '1A=x' }), [], null), copy.envInvalid(1));
});

test('parseArgs：每行一个，去首尾空白与空行', () => {
  assert.deepEqual(parseArgs(' -y \r\n\r\n@scope/pkg\n  \n--dir=C:\\a b'), ['-y', '@scope/pkg', '--dir=C:\\a b']);
});

test('parseEnv：值里可以有等号与空格，空值保留', () => {
  assert.deepEqual(parseEnv('KEY=a=b==\r\n\n  _X2=  v \nEMPTY=\nProgramFiles(x86)=C:\\'), {
    KEY: 'a=b==',
    _X2: '  v ',
    EMPTY: '',
    'ProgramFiles(x86)': 'C:\\',
  });
  assert.deepEqual(parseEnv(''), {});
});

const messageOf = (task: () => unknown): string => {
  try {
    task();
  } catch (error) {
    return (error as Error).message;
  }
  return assert.fail('应当报错');
};

test('parseEnv：名称不对时报错只带行号，不含原文', () => {
  const message = messageOf(() => parseEnv('OK=1\nMY KEY=sk-secret'));
  assert.equal(message, copy.envInvalid(2));
  assert.equal(message.includes('sk-secret'), false);
});

test('parseEnv：整行没有等号时可能就是密钥，报错不含原文', () => {
  assert.equal(messageOf(() => parseEnv('sk-live-0123456789abcdef')).includes('sk-live'), false);
});

test('secretTextOf：留空沿用，勾清除为空串，环境变量转 JSON', () => {
  assert.equal(secretTextOf(http()), null);
  assert.equal(secretTextOf(http({ secret: '  ' })), null);
  assert.equal(secretTextOf(http({ clearSecret: true })), '');
  assert.equal(secretTextOf(http({ secret: ' tk ', clearSecret: true })), 'tk');
  assert.equal(secretTextOf(local({ secret: 'A=1' })), '{"A":"1"}');
});

test('formOf：回填配置但不回显机密', () => {
  const form = formOf(mcpServer({ kind: 'stdio', url: '', program: 'npx', args: ['-y', 'x'], secret: 'enc:v1:a' }));
  assert.deepEqual(form, { kind: 'stdio', name: '图书馆', url: '', program: 'npx', args: '-y\nx', secret: '', clearSecret: false });
});

test('targetChanged：地址、程序或参数变了才算换目标', () => {
  const remote = mcpServer();
  assert.equal(targetChanged(formOf(remote), remote), false);
  assert.equal(targetChanged({ ...formOf(remote), name: '新名', url: ` ${remote.url} ` }, remote), false);
  assert.equal(targetChanged({ ...formOf(remote), url: 'https://evil.example.com' }, remote), true);
  const program = mcpServer({ kind: 'stdio', url: '', program: 'npx', args: ['-y', 'x'] });
  assert.equal(targetChanged({ ...formOf(program), args: '-y\n\n x ' }, program), false);
  assert.equal(targetChanged({ ...formOf(program), args: '-y\nother' }, program), true);
  assert.equal(targetChanged({ ...formOf(program), program: 'node' }, program), true);
  assert.equal(targetChanged({ ...formOf(remote), kind: 'stdio' }, remote), true);
});
