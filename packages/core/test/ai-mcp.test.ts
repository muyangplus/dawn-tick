import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MCP_CALL_TIMEOUT_MS,
  MCP_LEGACY_VERSION,
  MCP_LIST_TIMEOUT_MS,
  MCP_MODERN_VERSION,
  MCP_PROBE_TIMEOUT_MS,
  MCP_RESPONSE_LIMIT,
  McpError,
  createHttpMcpClient,
  createStdioMcpClient,
  mcpCallResult,
  mcpHeaderParams,
  mcpHeaderValue,
  mcpUrlProblem,
  type AiByteReader,
  type AiFetch,
  type McpClient,
  type McpTool,
} from '../src/ai/index.ts';

const INFO = { name: 'DawnTick', version: '1.2.3' };
const URL_OK = 'https://mcp.example.com/mcp';

interface Rpc {
  jsonrpc: string;
  id?: number;
  method: string;
  params?: Record<string, unknown>;
}

interface Sent {
  url: string;
  headers: Record<string, string>;
  rpc: Rpc;
}

interface Answer {
  status?: number;
  headers?: Record<string, string>;
  /** 整段正文，或逐段到达的正文 */
  body?: string | Uint8Array[] | string[];
  /** 给完正文后不关流 */
  keepOpen?: boolean;
  /** 只提供 text()，没有响应体流 */
  textOnly?: boolean;
}

type Handler = (sent: Sent, index: number) => Answer | Promise<Answer>;

function fakeServer(handler: Handler) {
  const sent: Sent[] = [];
  const state = { cancelled: 0 };
  const fetch: AiFetch = async (url, init) => {
    const item: Sent = { url, headers: init.headers, rpc: JSON.parse(init.body) as Rpc };
    sent.push(item);
    const answer = await handler(item, sent.length - 1);
    const status = answer.status ?? 200;
    const headers = answer.headers ?? {};
    const raw = answer.body ?? '';
    const encoder = new TextEncoder();
    const chunks = (typeof raw === 'string' ? [raw] : raw).map((part) => (typeof part === 'string' ? encoder.encode(part) : part));
    const text = (): string => new TextDecoder().decode(Buffer.concat(chunks));
    const getReader = (): AiByteReader => {
      let next = 0;
      return {
        async read() {
          const value = chunks[next];
          next += 1;
          if (value !== undefined) return { done: false, value };
          if (answer.keepOpen === true) return new Promise(() => undefined);
          return { done: true, value: undefined };
        },
        async cancel() {
          state.cancelled += 1;
        },
      } as AiByteReader;
    };
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (name) => headers[name.toLowerCase()] ?? null },
      ...(answer.textOnly === true ? {} : { body: { getReader } }),
      text: async () => text(),
    };
  };
  return { fetch, sent, state, methods: () => sent.map((item) => item.rpc.method) };
}

function ok(sent: Sent, result: unknown): Answer {
  return { body: JSON.stringify({ jsonrpc: '2.0', id: sent.rpc.id, result }) };
}

function rpcFail(sent: Sent, code: number, status = 200, data?: unknown): Answer {
  return { status, body: JSON.stringify({ jsonrpc: '2.0', id: sent.rpc.id, error: { code, message: `错误 ${code}`, data } }) };
}

const TOOL: McpTool = {
  name: 'search',
  title: null,
  description: '查书',
  inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
};
const LIST = { tools: [TOOL] };
const CALLED = { content: [{ type: 'text', text: '三本' }] };

function httpClient(fetch: AiFetch, token = '', url = URL_OK): McpClient {
  return createHttpMcpClient({ url, token }, fetch, INFO);
}

/** 只认旧版握手的服务：新版请求以 `reject` 回绝。 */
function legacyServer(reject: Handler, onCall: Handler = (sent) => ok(sent, CALLED)) {
  let sessions = 0;
  return fakeServer((sent, index) => {
    if (sent.headers['MCP-Protocol-Version'] === MCP_MODERN_VERSION) return reject(sent, index);
    if (sent.rpc.method === 'initialize') {
      sessions += 1;
      return { ...ok(sent, { protocolVersion: '2025-06-18', capabilities: {} }), headers: { 'mcp-session-id': `s${sessions}` } };
    }
    if (sent.rpc.method === 'notifications/initialized') return { status: 202 };
    if (sent.rpc.method === 'tools/list') return ok(sent, LIST);
    return onCall(sent, index);
  });
}

const count = (list: readonly string[], item: string): number => list.filter((value) => value === item).length;

// ---- 新版请求 ----

test('新版：不握手，请求带版本、方法头与 _meta', async () => {
  const server = fakeServer((sent) => ok(sent, sent.rpc.method === 'tools/list' ? LIST : CALLED));
  const client = httpClient(server.fetch, 'tk-1', `  ${URL_OK}  `);
  assert.deepEqual(await client.listTools(), [TOOL]);
  assert.deepEqual(await client.callTool(TOOL, { q: '高数' }), { text: '三本', isError: false });
  assert.deepEqual(server.methods(), ['tools/list', 'tools/call']);

  const [list, call] = server.sent as [Sent, Sent];
  assert.equal(list.url, URL_OK);
  assert.equal(list.headers['MCP-Protocol-Version'], MCP_MODERN_VERSION);
  assert.equal(list.headers['Mcp-Method'], 'tools/list');
  assert.equal(list.headers['Mcp-Name'], undefined);
  assert.equal(list.headers['Authorization'], 'Bearer tk-1');
  assert.equal(list.headers['Content-Type'], 'application/json');
  assert.equal(list.headers['Accept'], 'application/json, text/event-stream');
  assert.equal(call.headers['Mcp-Method'], 'tools/call');
  assert.equal(call.headers['Mcp-Name'], 'search');
  assert.equal(call.headers['Mcp-Session-Id'], undefined);

  const meta = {
    'io.modelcontextprotocol/protocolVersion': MCP_MODERN_VERSION,
    'io.modelcontextprotocol/clientInfo': INFO,
    'io.modelcontextprotocol/clientCapabilities': {},
  };
  assert.deepEqual(list.rpc.params, { _meta: meta });
  assert.deepEqual(call.rpc.params, { name: 'search', arguments: { q: '高数' }, _meta: meta });
  assert.notEqual(list.rpc.id, call.rpc.id);
});

test('没有令牌时不发 Authorization', async () => {
  const server = fakeServer((sent) => ok(sent, LIST));
  await httpClient(server.fetch).listTools();
  assert.equal('Authorization' in server.sent[0]!.headers, false);
});

test('没列过工具就调用：先用 tools/list 谈妥协议再调用', async () => {
  const server = fakeServer((sent) => ok(sent, sent.rpc.method === 'tools/list' ? LIST : CALLED));
  await httpClient(server.fetch).callTool(TOOL, {});
  assert.deepEqual(server.methods(), ['tools/list', 'tools/call']);
});

// ---- 响应解析 ----

const event = (message: unknown): string => `event: message\ndata: ${JSON.stringify(message)}\n\n`;

test('SSE：跳过通知与别的 id，按字节分段到达也能读出', async () => {
  const server = fakeServer((sent) => {
    const text =
      ': 保活\n\n' +
      event({ jsonrpc: '2.0', method: 'notifications/progress', params: {} }) +
      event({ jsonrpc: '2.0', id: 999, result: { tools: [] } }) +
      event({ jsonrpc: '2.0', id: sent.rpc.id, result: LIST });
    const bytes = new TextEncoder().encode(text);
    return { body: Array.from(bytes, (byte) => Uint8Array.of(byte)) };
  });
  assert.deepEqual(await httpClient(server.fetch).listTools(), [TOOL]);
});

for (const [label, eol] of [['\\r\\n', '\r\n'], ['\\r', '\r'], ['\\n', '\n']] as const) {
  test(`SSE：多行 data 以换行拼接，行尾为 ${label}，任意位置切开`, async () => {
    const lines = (id: number | undefined): string[] => [`data: {"jsonrpc":"2.0",`, `data:"id":${id},`, `data: "result":${JSON.stringify(LIST)}}`, '', ''];
    const length = lines(1).join(eol).length;
    for (let cut = 1; cut < length; cut += 1) {
      const server = fakeServer((sent) => {
        const text = lines(sent.rpc.id).join(eol);
        return { body: [text.slice(0, cut), text.slice(cut)] };
      });
      assert.deepEqual(await httpClient(server.fetch).listTools(), [TOOL], `切在 ${cut}`);
    }
  });
}

test('SSE：给出响应后不关流也立即返回，并取消读取', async () => {
  const server = fakeServer((sent) => ({ body: [event({ jsonrpc: '2.0', id: sent.rpc.id, result: LIST })], keepOpen: true }));
  assert.deepEqual(await httpClient(server.fetch).listTools(), [TOOL]);
  assert.equal(server.state.cancelled, 1);
});

test('SSE：结尾缺空行也认最后一个事件；只有 text() 的响应同样可读', async () => {
  for (const textOnly of [false, true]) {
    const server = fakeServer((sent) => ({ body: event({ jsonrpc: '2.0', id: sent.rpc.id, result: LIST }).trimEnd(), textOnly }));
    assert.deepEqual(await httpClient(server.fetch).listTools(), [TOOL]);
  }
});

test('JSON：批量数组里取对应 id 的一条', async () => {
  const server = fakeServer((sent) => ({
    body: JSON.stringify([{ jsonrpc: '2.0', method: 'x' }, { jsonrpc: '2.0', id: sent.rpc.id, result: LIST }], null, 2),
  }));
  assert.deepEqual(await httpClient(server.fetch).listTools(), [TOOL]);
});

test('没有对应响应、清单格式不对、内容过大都报错', async () => {
  await assert.rejects(httpClient(fakeServer(() => ({ body: '<html>' })).fetch).listTools(), /没有返回结果/);
  await assert.rejects(httpClient(fakeServer((sent) => ok(sent, { tools: 1 })).fetch).listTools(), /没有返回工具清单/);
  const half = 'x'.repeat(MCP_RESPONSE_LIMIT / 2 + 1);
  await assert.rejects(httpClient(fakeServer(() => ({ body: [half, half], keepOpen: true })).fetch).listTools(), /过大/);
  await assert.rejects(httpClient(fakeServer(() => ({ body: half + half, textOnly: true })).fetch).listTools(), /过大/);
});

test('mcpCallResult：各类内容转文本，没有正文时用结构化内容', () => {
  assert.deepEqual(
    mcpCallResult({
      isError: true,
      content: [
        { type: 'text', text: '一' },
        { type: 'image', data: 'AAAA' },
        { type: 'audio', data: 'AAAA' },
        { type: 'resource_link', name: '书单', uri: 'file:///a' },
        { type: 'resource', resource: { uri: 'file:///b', text: '正文' } },
        { type: 'resource', resource: { uri: 'file:///c', blob: 'AAAA' } },
        { type: 'unknown' },
        null,
      ],
    }),
    { text: '一\n[图片]\n[音频]\n[链接] 书单 file:///a\n正文\n[文件] file:///c', isError: true },
  );
  assert.deepEqual(mcpCallResult({ content: [], structuredContent: { n: 1 } }), { text: '{"n":1}', isError: false });
  assert.deepEqual(mcpCallResult({ content: [{ type: 'text', text: '有' }], structuredContent: { n: 1 } }), { text: '有', isError: false });
  assert.throws(() => mcpCallResult('x'), McpError);
});

test('input_required 报暂不支持，且不重发', async () => {
  const server = fakeServer((sent) => ok(sent, sent.rpc.method === 'tools/list' ? LIST : { resultType: 'input_required', inputRequests: {} }));
  const client = httpClient(server.fetch);
  await assert.rejects(client.callTool(TOOL, {}), /暂不支持/);
  assert.equal(count(server.methods(), 'tools/call'), 1);
});

// ---- 参数镜像到请求头 ----

test('Mcp-Param-*：按标注镜像参数，含嵌套；没传的与对象值不发', async () => {
  const tool: McpTool = {
    ...TOOL,
    name: '查书',
    inputSchema: {
      type: 'object',
      properties: {
        region: { type: 'string', 'x-mcp-header': 'Region' },
        page: { type: 'integer', 'x-mcp-header': 'Page' },
        exact: { type: 'boolean', 'x-mcp-header': 'Exact' },
        absent: { type: 'string', 'x-mcp-header': 'Absent' },
        wrong: { type: 'string', 'x-mcp-header': 'Wrong' },
        opts: { type: 'object', properties: { city: { type: 'string', 'x-mcp-header': 'City' } } },
        plain: { type: 'string' },
      },
    },
  };
  const server = fakeServer((sent) => ok(sent, sent.rpc.method === 'tools/list' ? { tools: [tool] } : CALLED));
  const client = httpClient(server.fetch);
  const [listed] = await client.listTools();
  const args = { region: 'us-west1', page: 2, exact: false, wrong: { a: 1 }, opts: { city: '上海' }, plain: 'p' };
  await client.callTool(listed!, args);
  const headers = server.sent[1]!.headers;
  const base64 = (text: string): string => `=?base64?${Buffer.from(text, 'utf8').toString('base64')}?=`;
  assert.deepEqual(
    Object.fromEntries(Object.entries(headers).filter(([key]) => key.startsWith('Mcp-Param-'))),
    { 'Mcp-Param-Region': 'us-west1', 'Mcp-Param-Page': '2', 'Mcp-Param-Exact': 'false', 'Mcp-Param-City': base64('上海') },
  );
  assert.equal(headers['Mcp-Name'], base64('查书'));
  assert.deepEqual(server.sent[1]!.rpc.params?.['arguments'], args, '正文里的参数原样');
});

test('mcpHeaderValue：普通 ASCII 原样，其余包成 base64', () => {
  for (const plain of ['', 'abc', 'a b\tc', '=?base64?x']) assert.equal(mcpHeaderValue(plain), plain);
  for (const value of ['中文', ' 前', '后 ', 'a\r\nX-Evil: 1', '\u0000', '=?base64?YQ==?=', '😀']) {
    const matched = /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(mcpHeaderValue(value));
    assert.ok(matched, JSON.stringify(value));
    assert.equal(Buffer.from(matched[1]!, 'base64').toString('utf8'), value);
  }
});

test('标注不合规的工具被丢掉，其余保留', async () => {
  const marked = (schema: Record<string, unknown>) => ({ type: 'object', properties: { a: schema } });
  const bad: Record<string, Record<string, unknown>> = {
    空名: marked({ type: 'string', 'x-mcp-header': '' }),
    非法字符: marked({ type: 'string', 'x-mcp-header': 'a b' }),
    换行: marked({ type: 'string', 'x-mcp-header': 'a\r\nb' }),
    非字符串: marked({ type: 'string', 'x-mcp-header': 1 }),
    对象类型: marked({ type: 'object', 'x-mcp-header': 'A' }),
    小数类型: marked({ type: 'number', 'x-mcp-header': 'A' }),
    数组元素里: marked({ type: 'array', items: { type: 'string', 'x-mcp-header': 'A' } }),
    组合里: { type: 'object', anyOf: [marked({ type: 'string', 'x-mcp-header': 'A' })] },
    顶层: { type: 'string', 'x-mcp-header': 'A' },
    重名: { type: 'object', properties: { a: { type: 'string', 'x-mcp-header': 'K' }, b: { type: 'string', 'x-mcp-header': 'k' } } },
  };
  for (const [name, schema] of Object.entries(bad)) assert.equal(mcpHeaderParams(schema), null, name);
  assert.deepEqual(mcpHeaderParams(marked({ type: 'string', default: { 'x-mcp-header': '' } })), [], '默认值是数据');

  const tools = [...Object.entries(bad).map(([name, inputSchema]) => ({ name, inputSchema })), { name: '' }, 'x', { name: 'good' }];
  const server = fakeServer((sent) => ok(sent, { tools }));
  assert.deepEqual(await httpClient(server.fetch).listTools(), [
    { name: 'good', title: null, description: '', inputSchema: { type: 'object', properties: {} } },
  ]);
});

test('工具标题：优先 title，其次 annotations.title；同名只留第一个', async () => {
  const server = fakeServer((sent) =>
    ok(sent, {
      tools: [
        { name: 'a', title: '甲', annotations: { title: '乙' } },
        { name: 'b', annotations: { title: '乙' } },
        { name: 'a', title: '丙' },
      ],
    }),
  );
  assert.deepEqual((await httpClient(server.fetch).listTools()).map((tool) => [tool.name, tool.title]), [['a', '甲'], ['b', '乙']]);
});

// ---- 退回旧版 ----

const SUPPORTED = { supported: ['2025-06-18'], requested: MCP_MODERN_VERSION };
const LEGACY_REJECTS: Record<string, Handler> = {
  '400 空正文': () => ({ status: 400 }),
  '400 纯文本': () => ({ status: 400, body: 'Bad Request: Mcp-Session-Id header is required' }),
  '400 带 JSON-RPC 错误': (sent) => rpcFail(sent, -32000, 400),
  '404': () => ({ status: 404 }),
  '400 -32022': (sent) => rpcFail(sent, -32022, 400, SUPPORTED),
  '200 -32022': (sent) => rpcFail(sent, -32022, 200, SUPPORTED),
  '200 -32601': (sent) => rpcFail(sent, -32601),
};
for (const [label, reject] of Object.entries(LEGACY_REJECTS)) {
  test(`${label}：退回旧版握手，之后沿用`, async () => {
    const server = legacyServer(reject);
    const client = httpClient(server.fetch, 'tk');
    assert.deepEqual(await client.listTools(), [TOOL]);
    await client.callTool(TOOL, { q: 'x' });
    assert.deepEqual(server.methods(), ['tools/list', 'initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
    const [, init, initialized, list, call] = server.sent as [Sent, Sent, Sent, Sent, Sent];
    assert.deepEqual(init.rpc.params, { protocolVersion: MCP_LEGACY_VERSION, capabilities: {}, clientInfo: INFO });
    assert.equal('Mcp-Session-Id' in init.headers, false);
    assert.equal('id' in initialized.rpc, false, '通知没有 id');
    for (const item of [initialized, list, call]) {
      assert.equal(item.headers['MCP-Protocol-Version'], '2025-06-18', '用谈妥的版本');
      assert.equal(item.headers['Mcp-Session-Id'], 's1');
      assert.equal(item.headers['Authorization'], 'Bearer tk');
    }
    assert.deepEqual(call.rpc.params, { name: 'search', arguments: { q: 'x' } }, '旧版不带 _meta');
    assert.equal('Mcp-Method' in call.headers, false);
  });
}

const NO_FALLBACK: Record<string, [Handler, RegExp]> = {
  '401': [() => ({ status: 401 }), /401.*检查访问令牌.*暂不支持需要网页登录的服务/],
  '403': [(sent) => rpcFail(sent, -32000, 403), /403.*检查访问令牌.*暂不支持需要网页登录的服务/],
  '429': [() => ({ status: 429 }), /429/],
  '500': [() => ({ status: 500 }), /500/],
  '503': [(sent) => rpcFail(sent, -32000, 503), /错误 -32000/],
  '400 -32020': [(sent) => rpcFail(sent, -32020, 400), /错误 -32020/],
  '200 -32020': [(sent) => rpcFail(sent, -32020), /错误 -32020/],
  '400 -32021': [(sent) => rpcFail(sent, -32021, 400), /错误 -32021/],
  '-32022 但不支持任何旧版': [(sent) => rpcFail(sent, -32022, 400, { supported: ['2027-01-01'] }), /错误 -32022/],
};
for (const [label, [reject, message]] of Object.entries(NO_FALLBACK)) {
  test(`${label}：不退回旧版`, async () => {
    const server = legacyServer(reject);
    await assert.rejects(httpClient(server.fetch).listTools(), message);
    assert.deepEqual(server.methods(), ['tools/list']);
  });
}

test('网络错误不退回旧版', async () => {
  const server = fakeServer(() => {
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(httpClient(server.fetch).listTools(), /Failed to fetch/);
  assert.equal(server.sent.length, 1);
});

test('握手得到不认识的版本：报错，不继续', async () => {
  const server = fakeServer((sent) => (sent.rpc.method === 'initialize' ? ok(sent, { protocolVersion: '1999-01-01' }) : { status: 400 }));
  await assert.rejects(httpClient(server.fetch).listTools(), /版本不受支持/);
  assert.deepEqual(server.methods(), ['tools/list', 'initialize']);
});

test('旧版服务没给会话编号：不发会话头，404 也不重发', async () => {
  const server = fakeServer((sent) => {
    if (sent.headers['MCP-Protocol-Version'] === MCP_MODERN_VERSION) return { status: 400 };
    if (sent.rpc.method === 'initialize') return ok(sent, { protocolVersion: '2025-11-25' });
    if (sent.rpc.method === 'tools/list') return ok(sent, LIST);
    return sent.rpc.method === 'tools/call' ? { status: 404 } : { status: 202 };
  });
  const client = httpClient(server.fetch);
  await client.listTools();
  await assert.rejects(client.callTool(TOOL, {}), /404/);
  assert.equal(count(server.methods(), 'tools/call'), 1);
  assert.ok(server.sent.every((item) => !('Mcp-Session-Id' in item.headers)));
});

test('会话失效（404）：重新握手后只重发一次', async () => {
  const server = legacyServer(
    () => ({ status: 400 }),
    (sent) => (sent.headers['Mcp-Session-Id'] === 's1' ? { status: 404 } : ok(sent, CALLED)),
  );
  const client = httpClient(server.fetch);
  await client.listTools();
  assert.equal((await client.callTool(TOOL, {})).text, '三本');
  assert.deepEqual(server.methods().slice(4), ['tools/call', 'initialize', 'notifications/initialized', 'tools/call']);
  assert.equal('Mcp-Session-Id' in server.sent[5]!.headers, false, '重新握手不带旧编号');
  assert.equal(server.sent[7]!.headers['Mcp-Session-Id'], 's2');

  const dead = legacyServer(() => ({ status: 400 }), () => ({ status: 404 }));
  const other = httpClient(dead.fetch);
  await other.listTools();
  await assert.rejects(other.callTool(TOOL, {}), /404/);
  assert.equal(count(dead.methods(), 'tools/call'), 2);
});

test('404 带 -32601 是方法不存在，不当作会话失效', async () => {
  const server = legacyServer(() => ({ status: 400 }), (sent) => rpcFail(sent, -32601, 404));
  const client = httpClient(server.fetch);
  await client.listTools();
  await assert.rejects(client.callTool(TOOL, {}), /错误 -32601/);
  assert.equal(count(server.methods(), 'tools/call'), 1);
});

test('会话失效后重新握手失败：下一次调用能重新握手恢复', async () => {
  let down = false;
  const base = legacyServer(
    () => ({ status: 400 }),
    (sent) => (sent.headers['Mcp-Session-Id'] === 's2' ? ok(sent, CALLED) : { status: sent.headers['Mcp-Session-Id'] === undefined ? 400 : 404 }),
  );
  const fetch: AiFetch = async (url, init) => {
    if (down && (JSON.parse(init.body) as Rpc).method === 'initialize') throw new TypeError('断网');
    return base.fetch(url, init);
  };
  const client = httpClient(fetch);
  await client.listTools();
  down = true;
  await assert.rejects(client.callTool(TOOL, {}), /断网/);
  down = false;
  assert.equal((await client.callTool(TOOL, {})).text, '三本');
});

// ---- tools/call 不重发 ----

const CALL_FAILURES: Record<string, Handler> = {
  网络错误: () => {
    throw new TypeError('Failed to fetch');
  },
  '200 里的 JSON-RPC 错误': (sent) => rpcFail(sent, -32603),
  '200 里的 -32601': (sent) => rpcFail(sent, -32601),
  '200 里的 -32022': (sent) => rpcFail(sent, -32022, 200, SUPPORTED),
  '400': () => ({ status: 400 }),
  '500': () => ({ status: 500 }),
  正文不完整: () => ({ body: '{"jsonrpc":' }),
};
for (const [label, fail] of Object.entries(CALL_FAILURES)) {
  test(`tools/call 遇到${label}绝不重发（新版与旧版）`, async () => {
    const modern = fakeServer((sent, index) => (sent.rpc.method === 'tools/list' ? ok(sent, LIST) : fail(sent, index)));
    const legacy = legacyServer(() => ({ status: 400 }), fail);
    for (const server of [modern, legacy]) {
      const client = httpClient(server.fetch);
      await client.listTools();
      const before = server.sent.length;
      await assert.rejects(client.callTool(TOOL, {}));
      assert.deepEqual(server.methods().slice(before), ['tools/call']);
    }
  });
}

test('JSON-RPC 错误保留错误码，说明截到 300 字', async () => {
  const server = fakeServer((sent) => ({
    status: 500,
    body: JSON.stringify({ jsonrpc: '2.0', id: sent.rpc.id, error: { code: -32603, message: '长'.repeat(500), data: { a: 1 } } }),
  }));
  await assert.rejects(httpClient(server.fetch).listTools(), (error: unknown) => {
    assert.ok(error instanceof McpError);
    assert.equal(error.code, -32603);
    assert.deepEqual(error.data, { a: 1 });
    assert.equal(error.message, `外部服务返回错误：${'长'.repeat(300)}`);
    return true;
  });
});

// ---- 分页 ----

test('分页：按 nextCursor 依次取完', async () => {
  const pages: Record<string, unknown> = {
    '': { tools: [{ name: 'a' }], nextCursor: 'p2' },
    p2: { tools: [{ name: 'b' }], nextCursor: 'p3' },
    p3: { tools: [{ name: 'c' }], nextCursor: '' },
  };
  const server = fakeServer((sent) => ok(sent, pages[String(sent.rpc.params?.['cursor'] ?? '')]));
  assert.deepEqual((await httpClient(server.fetch).listTools()).map((tool) => tool.name), ['a', 'b', 'c']);
  assert.deepEqual(server.sent.map((item) => item.rpc.params?.['cursor']), [undefined, 'p2', 'p3']);
});

test('分页有上限：最多 10 页、200 个工具', async () => {
  const endless = fakeServer((sent, index) => ok(sent, { tools: [{ name: `t${index}` }], nextCursor: 'again' }));
  assert.equal((await httpClient(endless.fetch).listTools()).length, 10);
  assert.equal(endless.sent.length, 10);
  const many = fakeServer((sent, page) =>
    ok(sent, { tools: Array.from({ length: 150 }, (_, index) => ({ name: `t${page}-${index}` })), nextCursor: 'again' }),
  );
  assert.equal((await httpClient(many.fetch).listTools()).length, 200);
  assert.equal(many.sent.length, 2);
});

// ---- 超时与取消 ----

const settle = async (): Promise<void> => {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
};

test('超时：底层请求不认 signal 也按时结束，且不重发', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = fakeServer((sent) => (sent.rpc.method === 'tools/list' ? ok(sent, LIST) : new Promise<Answer>(() => undefined)));
  const client = httpClient(server.fetch);
  await client.listTools();
  let ended = false;
  const call = assert.rejects(client.callTool(TOOL, {}), /60 秒内没有响应/).then(() => {
    ended = true;
  });
  await settle();
  t.mock.timers.tick(MCP_CALL_TIMEOUT_MS - 1);
  await settle();
  assert.equal(ended, false);
  t.mock.timers.tick(1);
  await call;
  assert.equal(count(server.methods(), 'tools/call'), 1);

  const silent = fakeServer(() => new Promise<Answer>(() => undefined));
  const list = assert.rejects(httpClient(silent.fetch).listTools(), /30 秒内没有响应/);
  await settle();
  t.mock.timers.tick(MCP_LIST_TIMEOUT_MS);
  await list;
  assert.deepEqual(silent.methods(), ['tools/list'], '超时不退回旧版');
});

test('取消：以取消原因结束，并把信号传给底层请求', async () => {
  let inner: AbortSignal | undefined;
  const fetch: AiFetch = (_url, init) => {
    inner = init.signal;
    return new Promise(() => undefined);
  };
  const controller = new AbortController();
  const reason = new Error('用户停止');
  const pending = httpClient(fetch).listTools(controller.signal);
  await settle();
  controller.abort(reason);
  await assert.rejects(pending, (error) => error === reason);
  assert.equal(inner?.aborted, true);
});

test('发出前已取消：不发请求', async () => {
  const server = fakeServer((sent) => ok(sent, LIST));
  const reason = new Error('用户停止');
  await assert.rejects(httpClient(server.fetch).listTools(AbortSignal.abort(reason)), (error) => error === reason);
  assert.equal(server.sent.length, 0);
});

// ---- 地址 ----

test('mcpUrlProblem：带令牌只允许 https 或本机、局域网 http', () => {
  for (const url of ['http://mcp.example.com/', 'http://8.8.8.8/mcp', 'http://172.32.0.1/', 'http://192.169.1.1/', 'http://localhost.evil.com/', 'http://10.evil.com/', 'http://[2001:db8::1]/']) {
    assert.match(mcpUrlProblem(url, true) ?? '', /https/, url);
    assert.equal(mcpUrlProblem(url, false), null, url);
  }
  for (const url of [URL_OK, 'http://localhost:3000/mcp', 'http://127.0.0.1/', 'http://[::1]:80/', 'http://10.0.0.2/', 'http://172.16.0.1/', 'http://172.31.9.9/', 'http://192.168.1.5/', 'http://169.254.1.1/', 'http://[fd00::1]/', 'http://[fe80::1]/']) {
    assert.equal(mcpUrlProblem(url, true), null, url);
  }
  assert.match(mcpUrlProblem('  ', false) ?? '', /未填写/);
  assert.match(mcpUrlProblem('不是地址', false) ?? '', /不正确/);
  assert.match(mcpUrlProblem('ftp://a.com', false) ?? '', /http/);
  assert.match(mcpUrlProblem('https://u:p@a.com', false) ?? '', /用户名和密码/);
});

test('带令牌的公网 http：请求发出前就拒绝', async () => {
  const server = fakeServer((sent) => ok(sent, LIST));
  await assert.rejects(httpClient(server.fetch, 'tk', 'http://mcp.example.com/').listTools(), /https/);
  assert.equal(server.sent.length, 0);
});

// ---- stdio ----

interface Line {
  rpc: Rpc;
  id: number | null;
  timeoutMs: number;
}

function fakeChannel(reply: (rpc: Rpc) => string | null | Promise<string | null>) {
  const lines: Line[] = [];
  const state = { closed: 0 };
  return {
    lines,
    state,
    channel: {
      async send(line: string, id: number | null, timeoutMs: number) {
        assert.equal(/[\r\n]/.test(line), false, '一条消息一行');
        const rpc = JSON.parse(line) as Rpc;
        lines.push({ rpc, id, timeoutMs });
        return id === null ? null : reply(rpc);
      },
      async close() {
        state.closed += 1;
      },
    },
  };
}

/** 探测失败后按旧版握手的完整顺序：握手前不出现 tools/list */
const PROBED_LEGACY = ['server/discover', 'initialize', 'notifications/initialized', 'tools/list'];

const line = (rpc: Rpc, body: Record<string, unknown>): string => JSON.stringify({ jsonrpc: '2.0', id: rpc.id, ...body });

test('stdio 新版：先探测一次，带 _meta，按方法给超时，close 关通道', async () => {
  const fake = fakeChannel((rpc) => line(rpc, { result: rpc.method === 'tools/list' ? LIST : CALLED }));
  const client = createStdioMcpClient(fake.channel, INFO);
  assert.deepEqual(await client.listTools(), [TOOL]);
  assert.equal((await client.callTool(TOOL, { q: '多\n行' })).text, '三本');
  assert.deepEqual(fake.lines.map((item) => [item.rpc.method, item.timeoutMs]), [
    ['server/discover', MCP_LIST_TIMEOUT_MS],
    ['tools/list', MCP_LIST_TIMEOUT_MS],
    ['tools/call', MCP_CALL_TIMEOUT_MS],
  ]);
  assert.ok(fake.lines.every((item) => item.id === item.rpc.id && item.rpc.params?.['_meta'] !== undefined));
  await client.close();
  assert.equal(fake.state.closed, 1);
});

test('stdio 旧版：探测报错后先握手再列工具，通知不等响应', async () => {
  let ready = false;
  const fake = fakeChannel((rpc) => {
    if (rpc.method === 'initialize') {
      ready = true;
      return line(rpc, { result: { protocolVersion: '2024-11-05' } });
    }
    if (!ready) return line(rpc, { error: { code: -32600, message: 'not initialized' } });
    return line(rpc, { result: rpc.method === 'tools/list' ? LIST : CALLED });
  });
  const client = createStdioMcpClient(fake.channel, INFO);
  assert.deepEqual(await client.listTools(), [TOOL]);
  assert.deepEqual(fake.lines.map((item) => item.rpc.method), PROBED_LEGACY);
  assert.equal(fake.lines[2]!.id, null);
  assert.equal(fake.lines[3]!.rpc.params?.['_meta'], undefined);
});

test('stdio：程序退出或响应不是 JSON 时报错，调用不重发', async () => {
  const died = fakeChannel(() => {
    throw new Error('本机程序已退出');
  });
  await assert.rejects(createStdioMcpClient(died.channel, INFO).listTools(), /已退出/);
  assert.equal(died.lines.length, 1);
  await assert.rejects(createStdioMcpClient(fakeChannel(() => 'x').channel, INFO).listTools(), /格式不正确/);
  await assert.rejects(createStdioMcpClient(fakeChannel(() => null).channel, INFO).listTools(), /格式不正确/);

  const failing = fakeChannel((rpc) => (rpc.method === 'tools/call' ? line(rpc, { error: { code: -32601, message: '没有' } }) : line(rpc, { result: LIST })));
  await assert.rejects(createStdioMcpClient(failing.channel, INFO).callTool(TOOL, {}), /没有/);
  assert.equal(failing.lines.filter((item) => item.rpc.method === 'tools/call').length, 1);
});

test('stdio 旧版：握手前不作声，探测超时后按旧版握手', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let ready = false;
  const fake = fakeChannel((rpc) => {
    if (rpc.method === 'initialize') {
      ready = true;
      return line(rpc, { result: { protocolVersion: '2025-06-18' } });
    }
    if (!ready) return new Promise<string>(() => undefined);
    return line(rpc, { result: rpc.method === 'tools/list' ? LIST : CALLED });
  });
  const client = createStdioMcpClient(fake.channel, INFO);
  const pending = client.listTools();
  await settle();
  t.mock.timers.tick(MCP_PROBE_TIMEOUT_MS - 1);
  await settle();
  assert.deepEqual(fake.lines.map((item) => item.rpc.method), ['server/discover'], '没到时间先等着');
  t.mock.timers.tick(1);
  assert.deepEqual(await pending, [TOOL]);
  assert.deepEqual(fake.lines.map((item) => item.rpc.method), PROBED_LEGACY);
  assert.equal(fake.lines[3]!.rpc.params?.['_meta'], undefined);
  await client.callTool(TOOL, {});
  assert.deepEqual(fake.lines.slice(4).map((item) => item.rpc.method), ['tools/call'], '谈妥后不再探测');
});

for (const code of [-32601, -32602, -32000]) {
  test(`stdio 旧版：探测得到 ${code}，握手前不发 tools/list`, async () => {
    // 未握手也照样回答 tools/list 的旧版程序，不能被当成新版
    const fake = fakeChannel((rpc) => {
      if (rpc.method === 'server/discover') return line(rpc, { error: { code, message: '不认识' } });
      if (rpc.method === 'initialize') return line(rpc, { result: { protocolVersion: '2025-06-18' } });
      return line(rpc, { result: LIST });
    });
    assert.deepEqual(await createStdioMcpClient(fake.channel, INFO).listTools(), [TOOL]);
    assert.deepEqual(fake.lines.map((item) => item.rpc.method), PROBED_LEGACY);
    assert.equal(fake.lines[3]!.rpc.params?.['_meta'], undefined);
  });
}

test('stdio 新版：没有 server/discover 又拒绝握手，仍按新版列工具', async () => {
  const fake = fakeChannel((rpc) =>
    rpc.method === 'tools/list' ? line(rpc, { result: LIST }) : line(rpc, { error: { code: -32601, message: '没有这个方法' } }),
  );
  assert.deepEqual(await createStdioMcpClient(fake.channel, INFO).listTools(), [TOOL]);
  assert.deepEqual(fake.lines.map((item) => item.rpc.method), ['server/discover', 'initialize', 'tools/list']);
  const meta = fake.lines[2]!.rpc.params?.['_meta'] as Record<string, unknown> | undefined;
  assert.equal(meta?.['io.modelcontextprotocol/protocolVersion'], MCP_MODERN_VERSION);
});

test('stdio：-32022 且没有认识的版本时报错，不握手', async () => {
  const fake = fakeChannel((rpc) => line(rpc, { error: { code: -32022, message: '版本不支持', data: { supported: ['2027-01-01'] } } }));
  await assert.rejects(
    createStdioMcpClient(fake.channel, INFO).listTools(),
    (error) => error instanceof McpError && error.code === -32022 && /版本不支持/.test(error.message),
  );
  assert.deepEqual(fake.lines.map((item) => item.rpc.method), ['server/discover']);
});

test('stdio：探测时取消立即结束，不再握手', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = fakeChannel(() => new Promise<string>(() => undefined));
  const controller = new AbortController();
  const reason = new Error('用户停止');
  let ended = false;
  const pending = assert
    .rejects(createStdioMcpClient(fake.channel, INFO).listTools(controller.signal), (error) => error === reason)
    .then(() => {
      ended = true;
    });
  await settle();
  controller.abort(reason);
  await settle();
  assert.equal(ended, true, '不等探测超时');
  await pending;
  t.mock.timers.tick(MCP_LIST_TIMEOUT_MS);
  await settle();
  assert.deepEqual(fake.lines.map((item) => item.rpc.method), ['server/discover']);
});

test('HTTP：新版与旧版服务都不发 server/discover', async () => {
  const modern = fakeServer((sent) => ok(sent, sent.rpc.method === 'tools/list' ? LIST : CALLED));
  const legacy = legacyServer(() => ({ status: 400 }));
  for (const server of [modern, legacy]) {
    const client = httpClient(server.fetch);
    await client.listTools();
    await client.callTool(TOOL, {});
    assert.equal(server.methods()[0], 'tools/list');
    assert.equal(count(server.methods(), 'server/discover'), 0);
  }
});
