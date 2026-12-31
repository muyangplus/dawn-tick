import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MCP_LEGACY_VERSIONS,
  MCP_MODERN_VERSION,
  handleMcpRequest,
  type McpHttpReply,
  type McpServerCall,
  type McpServerDeps,
  type McpServerTool,
} from '../src/ai/index.ts';

const META_VERSION = 'io.modelcontextprotocol/protocolVersion';
const META_CLIENT = 'io.modelcontextprotocol/clientInfo';
const META_SERVER = 'io.modelcontextprotocol/serverInfo';
const INFO = { name: 'dawn-tick', title: '晓刻', version: '1.2.3' };
const TOOLS: readonly McpServerTool[] = [
  { name: 'list_courses', description: '列出课程', inputSchema: { type: 'object', properties: {} } },
  { name: '查课', description: '名字不是 ASCII', inputSchema: { type: 'object', properties: {} } },
];

type Json = Record<string, unknown>;

function serverOf(result: (call: McpServerCall) => unknown = () => ({ ok: true })) {
  const calls: McpServerCall[] = [];
  const deps: McpServerDeps = {
    info: INFO,
    instructions: '先查今天',
    tools: TOOLS,
    async call(call) {
      calls.push(call);
      return result(call);
    },
  };
  return { calls, deps };
}

interface ModernOptions {
  id?: unknown;
  meta?: Json;
  /** 覆盖请求头；undefined 表示去掉 */
  headers?: Record<string, string | undefined>;
}

/** 头与正文一致的新版请求。 */
function modern(method: string, params: Json = {}, options: ModernOptions = {}) {
  const headers: Record<string, string | undefined> = {
    'mcp-protocol-version': MCP_MODERN_VERSION,
    'mcp-method': method,
    ...(typeof params['name'] === 'string' ? { 'mcp-name': params['name'] } : {}),
    ...options.headers,
  };
  return {
    headers: Object.fromEntries(Object.entries(headers).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 'id' in options ? options.id : 1,
      method,
      params: { ...params, _meta: options.meta ?? { [META_VERSION]: MCP_MODERN_VERSION } },
    }),
  };
}

function legacy(method: string, params: Json = {}, headers: Record<string, string> = {}) {
  return { headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) };
}

const parsed = (reply: McpHttpReply): Json => JSON.parse(reply.body) as Json;
const resultOf = (reply: McpHttpReply): Json => parsed(reply)['result'] as Json;

function assertError(reply: McpHttpReply, status: number, code: number): Json {
  const body = parsed(reply);
  const error = body['error'] as Json;
  assert.equal(reply.status, status, reply.body);
  assert.equal(error['code'], code, reply.body);
  assert.equal('result' in body, false);
  return error;
}

test('不是 JSON 或不是 JSON-RPC 请求：400，不带 id', async () => {
  const { deps } = serverOf();
  const parse = await handleMcpRequest({ headers: {}, body: '{坏' }, deps);
  assertError(parse, 400, -32700);
  assert.equal('id' in parsed(parse), false);
  for (const body of ['null', '[]', '"x"', '{}', '{"jsonrpc":"1.0","id":1,"method":"ping"}', '{"jsonrpc":"2.0","id":1}']) {
    assertError(await handleMcpRequest({ headers: {}, body }, deps), 400, -32600);
  }
});

test('id 只能是字符串或数字，原样带回', async () => {
  const { deps } = serverOf();
  for (const id of [0, 7, '', 'a-1']) {
    const reply = await handleMcpRequest(modern('tools/list', {}, { id }), deps);
    assert.equal(reply.status, 200);
    assert.equal(parsed(reply)['id'], id);
  }
  for (const id of [null, true, {}]) assertError(await handleMcpRequest(modern('tools/list', {}, { id }), deps), 400, -32600);
});

test('通知答 202 且没有正文，也不执行工具', async () => {
  const { deps, calls } = serverOf();
  for (const method of ['notifications/initialized', 'notifications/cancelled', 'tools/call']) {
    const reply = await handleMcpRequest(modern(method, { name: 'list_courses' }, { id: undefined }), deps);
    assert.deepEqual(reply, { status: 202, body: '' });
  }
  assert.equal(calls.length, 0);
});

test('server/discover：给出版本、能力、说明与服务信息', async () => {
  const { deps } = serverOf();
  const reply = await handleMcpRequest(modern('server/discover'), deps);
  assert.equal(reply.status, 200);
  const result = resultOf(reply);
  assert.equal(result['resultType'], 'complete');
  assert.deepEqual(result['supportedVersions'], [MCP_MODERN_VERSION, ...MCP_LEGACY_VERSIONS]);
  assert.deepEqual(result['capabilities'], { tools: {} });
  assert.equal(result['instructions'], '先查今天');
  assert.deepEqual((result['_meta'] as Json)[META_SERVER], INFO);
});

test('tools/list：新版带 resultType 与缓存说明，旧版只有清单', async () => {
  const { deps } = serverOf();
  assert.deepEqual(resultOf(await handleMcpRequest(modern('tools/list'), deps)), {
    resultType: 'complete',
    tools: TOOLS,
    ttlMs: 0,
    cacheScope: 'private',
  });
  assert.deepEqual(resultOf(await handleMcpRequest(legacy('tools/list'), deps)), { tools: TOOLS });
});

test('新版请求头缺失或与正文不一致：400 / -32020，不执行', async () => {
  const { deps, calls } = serverOf();
  const cases: Array<Record<string, string | undefined>> = [
    { 'mcp-protocol-version': undefined },
    { 'mcp-protocol-version': '2025-11-25' },
    { 'mcp-method': undefined },
    { 'mcp-method': 'tools/list' },
    { 'mcp-method': 'Tools/Call' },
    { 'mcp-name': undefined },
    { 'mcp-name': 'delete_course' },
    { 'mcp-name': '=?base64?***?=' },
  ];
  for (const headers of cases) {
    const reply = await handleMcpRequest(modern('tools/call', { name: 'list_courses' }, { headers }), deps);
    assertError(reply, 400, -32020);
    assert.equal(parsed(reply)['id'], 1);
  }
  assert.equal(calls.length, 0);
});

test('请求头写了新版而正文没写版本：400 / -32020', async () => {
  const { deps } = serverOf();
  assertError(await handleMcpRequest(modern('tools/list', {}, { meta: {} }), deps), 400, -32020);
});

test('Mcp-Name 可以是 base64 形式', async () => {
  const { deps, calls } = serverOf();
  const encoded = `=?base64?${Buffer.from('查课', 'utf8').toString('base64')}?=`;
  const reply = await handleMcpRequest(modern('tools/call', { name: '查课' }, { headers: { 'mcp-name': encoded } }), deps);
  assert.equal(reply.status, 200);
  assert.deepEqual(calls.map((call) => call.name), ['查课']);
});

test('不支持的版本：400 / -32022，附上支持的版本与对方要的版本', async () => {
  const { deps } = serverOf();
  const requested = '2099-01-01';
  const inBody = modern('tools/list', {}, { meta: { [META_VERSION]: requested }, headers: { 'mcp-protocol-version': requested } });
  const inHeader = legacy('tools/list', {}, { 'mcp-protocol-version': requested });
  for (const request of [inBody, inHeader]) {
    const error = assertError(await handleMcpRequest(request, deps), 400, -32022);
    assert.deepEqual(error['data'], { supported: [MCP_MODERN_VERSION, ...MCP_LEGACY_VERSIONS], requested });
  }
});

test('没有的方法：新版 404，旧版 200，都是 -32601', async () => {
  const { deps } = serverOf();
  for (const method of ['resources/list', 'prompts/list', 'initialize']) {
    assertError(await handleMcpRequest(modern(method), deps), 404, -32601);
  }
  for (const method of ['resources/list', 'server/discover']) assertError(await handleMcpRequest(legacy(method), deps), 200, -32601);
});

test('旧版 initialize：认识的版本照用，不认识的给最新的旧版', async () => {
  const { deps } = serverOf();
  for (const version of MCP_LEGACY_VERSIONS) {
    const result = resultOf(await handleMcpRequest(legacy('initialize', { protocolVersion: version }), deps));
    assert.deepEqual(result, { protocolVersion: version, capabilities: { tools: {} }, serverInfo: INFO, instructions: '先查今天' });
  }
  for (const version of ['1999-01-01', undefined, 3]) {
    const result = resultOf(await handleMcpRequest(legacy('initialize', { protocolVersion: version }), deps));
    assert.equal(result['protocolVersion'], MCP_LEGACY_VERSIONS[0]);
  }
});

test('旧版握手后的调用：只带版本头也能用，结果没有 resultType', async () => {
  const { deps, calls } = serverOf();
  const headers = { 'mcp-protocol-version': '2025-06-18' };
  const reply = await handleMcpRequest(legacy('tools/call', { name: 'list_courses', arguments: { q: 1 } }, headers), deps);
  assert.deepEqual(resultOf(reply), { content: [{ type: 'text', text: '{"ok":true}' }], isError: false });
  assert.deepEqual(calls, [{ name: 'list_courses', args: { q: 1 }, client: null }]);
  assert.deepEqual(resultOf(await handleMcpRequest(legacy('ping', {}, headers), deps)), {});
});

test('tools/call：字符串原样返回，其他结果转成 JSON，没有结果是 null', async () => {
  for (const [value, text] of [['已新建', '已新建'], [{ a: [1] }, '{"a":[1]}'], [undefined, 'null']] as const) {
    const { deps } = serverOf(() => value);
    const result = resultOf(await handleMcpRequest(modern('tools/call', { name: 'list_courses' }), deps));
    assert.deepEqual(result, { resultType: 'complete', content: [{ type: 'text', text }], isError: false });
  }
});

test('工具失败是 isError 结果，不是协议错误', async () => {
  for (const cause of [new Error('没有这门课'), '没有这门课']) {
    const { deps } = serverOf(() => {
      throw cause;
    });
    const reply = await handleMcpRequest(modern('tools/call', { name: 'list_courses' }), deps);
    assert.equal(reply.status, 200);
    assert.deepEqual(resultOf(reply), { resultType: 'complete', content: [{ type: 'text', text: '没有这门课' }], isError: true });
  }
});

test('不在清单里的工具与不合法的参数：-32602，不执行', async () => {
  const { deps, calls } = serverOf();
  assertError(await handleMcpRequest(modern('tools/call', { name: 'delete_semester' }), deps), 400, -32602);
  assertError(await handleMcpRequest(legacy('tools/call', { name: 'delete_semester' }), deps), 200, -32602);
  assertError(await handleMcpRequest(legacy('tools/call', {}), deps), 200, -32602);
  for (const args of [[], 'x', 1]) {
    assertError(await handleMcpRequest(modern('tools/call', { name: 'list_courses', arguments: args }), deps), 400, -32602);
  }
  assert.equal(calls.length, 0);
});

test('对方自报的名称：去空白、截到 60 字，不合法时为空', async () => {
  const cases: Array<[unknown, string | null]> = [
    [{ name: '  Claude ' }, 'Claude'],
    [{ name: 'x'.repeat(100) }, 'x'.repeat(60)],
    [{ name: '  ' }, null],
    [{ name: 3 }, null],
    ['Claude', null],
    [undefined, null],
  ];
  for (const [client, expected] of cases) {
    const { deps, calls } = serverOf();
    const meta = { [META_VERSION]: MCP_MODERN_VERSION, [META_CLIENT]: client };
    await handleMcpRequest(modern('tools/call', { name: 'list_courses' }, { meta }), deps);
    assert.equal(calls[0]?.client, expected);
  }
});
