import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AiToolsUnsupportedError,
  createOpenAiCompatibleClient,
  listAiModels,
  modelsUrl,
  probeAiClient,
  type AiChatRequest,
  type AiClient,
  type AiConfig,
  type AiFetch,
  type AiGetFetch,
} from '../src/ai/index.ts';

/** 不接受 temperature 的服务按地址与模型记在模块里：每个用例用自己的模型名，互不影响。 */
function configOf(model: string, patch: Partial<AiConfig> = {}): AiConfig {
  return { baseUrl: 'https://api.example.com/v1', model, apiKey: 'sk-test', ...patch };
}

interface Call {
  url: string;
  init: Parameters<AiFetch>[1];
  body: Record<string, unknown>;
}

/** 按顺序应答的假 fetch；答完后重复最后一条。 */
function scripted(...replies: Array<[number, string]>): { fetch: AiFetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: AiFetch = async (url, init) => {
    const [status, body] = replies[Math.min(calls.length, replies.length - 1)]!;
    calls.push({ url, init, body: JSON.parse(init.body) as Record<string, unknown> });
    return { ok: status >= 200 && status < 300, status, text: async () => body };
  };
  return { fetch, calls };
}

const OK = JSON.stringify({ choices: [{ message: { content: '好' } }] });
const NO_TEMPERATURE = JSON.stringify({ error: { message: "Unsupported value: 'temperature' does not support 0" } });
const TOOL = { name: 'look', description: '查询', parameters: { type: 'object', properties: {} } };
const sse = (...events: unknown[]): string => `${events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')}data: [DONE]\n\n`;

// ---- 密钥可空 ----

test('客户端：没有密钥时照常请求，不带 Authorization', async () => {
  const { fetch, calls } = scripted([200, OK]);
  const client = createOpenAiCompatibleClient(configOf('no-key', { baseUrl: 'http://localhost:11434/v1', apiKey: '' }), fetch);
  assert.equal(await client.complete({ messages: [] }), '好');
  assert.equal(calls.length, 1);
  assert.equal('Authorization' in calls[0]!.init.headers, false);
});

// ---- temperature ----

test('客户端：服务不接受 temperature 时去掉重发，之后的请求（含新建的客户端）不再先试', async () => {
  const { fetch, calls } = scripted([400, NO_TEMPERATURE], [200, OK]);
  const config = configOf('fixed-temperature');
  const messages = [{ role: 'user' as const, content: '问' }];
  assert.equal(await createOpenAiCompatibleClient(config, fetch).complete({ messages }), '好');
  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.body['temperature'], 0);
  assert.equal('temperature' in calls[1]!.body, false);
  assert.deepEqual(calls[1]!.body['messages'], messages, '其余内容不变');
  assert.deepEqual(calls[1]!.init.headers, calls[0]!.init.headers);

  await createOpenAiCompatibleClient(config, fetch).complete({ messages });
  assert.equal(calls.length, 3);
  assert.equal('temperature' in calls[2]!.body, false);

  await createOpenAiCompatibleClient(configOf('other-model'), fetch).complete({ messages });
  assert.equal(calls[3]!.body['temperature'], 0, '别的模型不受影响');
});

test('客户端：与 temperature 无关的 400 不重发，错误说明照常给出', async () => {
  const { fetch, calls } = scripted([400, '{"error":{"message":"bad request"}}']);
  await assert.rejects(createOpenAiCompatibleClient(configOf('plain-400'), fetch).complete({ messages: [] }), /（400）：bad request$/);
  assert.equal(calls.length, 1);
});

test('客户端：去掉 temperature 后仍失败时报后一次的错误，不再重试', async () => {
  const { fetch, calls } = scripted([400, NO_TEMPERATURE], [400, '{"error":{"message":"still bad temperature"}}']);
  await assert.rejects(createOpenAiCompatibleClient(configOf('still-bad'), fetch).complete({ messages: [] }), /still bad/);
  assert.equal(calls.length, 2);
});

test('客户端 chat：去掉 temperature 重发时带着函数、流式标记与取消信号', async () => {
  const { fetch, calls } = scripted([400, NO_TEMPERATURE], [200, sse({ choices: [{ delta: { content: '好' } }] })]);
  const { signal } = new AbortController();
  const reply = await createOpenAiCompatibleClient(configOf('chat-fixed'), fetch).chat!({
    messages: [{ role: 'user', content: '问' }],
    tools: [TOOL],
    onText: () => undefined,
    signal,
  });
  assert.equal(reply.content, '好');
  assert.equal(calls[1]!.body['stream'], true);
  assert.deepEqual(calls[1]!.body['tools'], calls[0]!.body['tools']);
  assert.equal(calls[1]!.init.signal, signal);
});

test('客户端 chat：400 正文读过一次后仍能认出不支持函数调用', async () => {
  const { fetch, calls } = scripted([400, '{"error":{"message":"tools is not supported"}}']);
  await assert.rejects(
    createOpenAiCompatibleClient(configOf('no-tools'), fetch).chat!({ messages: [], tools: [TOOL] }),
    AiToolsUnsupportedError,
  );
  assert.equal(calls.length, 1);
});

// ---- 图片 ----

const IMAGE = 'data:image/jpeg;base64,AAAA';
const errorBody = (message: string): string => JSON.stringify({ error: { message } });

/** 发一次请求并取回报错文字。 */
async function failureOf(model: string, status: number, body: string, images?: readonly string[]): Promise<string> {
  const { fetch } = scripted([status, body]);
  const request = createOpenAiCompatibleClient(configOf(model), fetch).complete({
    messages: [{ role: 'user', content: '识别', ...(images === undefined ? {} : { images }) }],
  });
  return request.then(
    () => assert.fail(`${status} 应当报错`),
    (error: Error) => error.message,
  );
}

test('客户端：不带图片或图片为空时正文仍是字符串，不多出字段', async () => {
  const { fetch, calls } = scripted([200, OK]);
  await createOpenAiCompatibleClient(configOf('text-only'), fetch).complete({
    messages: [
      { role: 'system', content: '规则' },
      { role: 'user', content: '问', images: [] },
    ],
  });
  assert.deepEqual(calls[0]!.body['messages'], [
    { role: 'system', content: '规则' },
    { role: 'user', content: '问' },
  ]);
});

test('客户端：带图片的消息改用分段正文，文字在前、图片按顺序在后，其余消息不变', async () => {
  const { fetch, calls } = scripted([200, OK]);
  const second = 'data:image/png;base64,BBBB';
  await createOpenAiCompatibleClient(configOf('with-image'), fetch).complete({
    messages: [
      { role: 'system', content: '规则' },
      { role: 'user', content: '识别', images: [IMAGE, second] },
    ],
  });
  assert.deepEqual(calls[0]!.body['messages'], [
    { role: 'system', content: '规则' },
    {
      role: 'user',
      content: [
        { type: 'text', text: '识别' },
        { type: 'image_url', image_url: { url: IMAGE } },
        { type: 'image_url', image_url: { url: second } },
      ],
    },
  ]);
});

test('客户端：去掉 temperature 重发时图片仍在；重发后图片被拒照样认得出', async () => {
  const messages = [{ role: 'user' as const, content: '识别', images: [IMAGE] }];
  const ok = scripted([400, NO_TEMPERATURE], [200, OK]);
  assert.equal(await createOpenAiCompatibleClient(configOf('image-fixed'), ok.fetch).complete({ messages }), '好');
  assert.deepEqual(ok.calls[1]!.body['messages'], ok.calls[0]!.body['messages']);

  const refused = scripted([400, NO_TEMPERATURE], [400, errorBody('image input is not supported')]);
  await assert.rejects(
    createOpenAiCompatibleClient(configOf('image-fixed-refused'), refused.fetch).complete({ messages }),
    /当前模型不接受图片（400）/,
  );
});

test('客户端：各家拒绝图片的说法都报「当前模型不接受图片」并带原文', async () => {
  const cases: Array<[number, string]> = [
    [400, 'Invalid content type. image_url is only supported by certain models.'],
    [400, 'This model does not support vision'],
    [404, 'No endpoints found that support image input'],
    [415, 'unsupported media: image'],
    [422, 'messages[1].content: invalid type: sequence, expected a string'],
    [400, 'model is not a multimodal model'],
    [400, 'model is not a multi-modal model'],
  ];
  for (const [status, message] of cases) {
    assert.equal(await failureOf('refuse-image', status, errorBody(message), [IMAGE]), `当前模型不接受图片（${status}）：${message}`);
  }
  assert.equal(await failureOf('refuse-image', 400, '<p>image not supported</p>', [IMAGE]), '当前模型不接受图片（400）', '非 JSON 正文不外露');
});

test('客户端：图片被拒的原文截到 200 字', async () => {
  const message = await failureOf('refuse-long', 400, errorBody(`image ${'x'.repeat(500)}`), [IMAGE]);
  assert.equal(message, `当前模型不接受图片（400）：image ${'x'.repeat(194)}`);
});

test('客户端：带图片时的密钥、额度、服务故障与超长上下文仍按原来的说法报', async () => {
  const cases: Array<[number, string, RegExp]> = [
    [401, errorBody('no access to image models'), /^AI 服务拒绝访问（401）/],
    [403, errorBody('vision is not enabled for this key'), /^AI 服务拒绝访问（403）/],
    [429, errorBody('image quota exceeded'), /^AI 服务请求过多或额度不足（429）$/],
    [500, errorBody('image worker crashed'), /^AI 服务返回错误（500）：image worker crashed$/],
    [404, 'not found', /^AI 服务找不到接口（404）/],
    [404, errorBody('The model `qwen-max` does not exist'), /^AI 服务找不到接口（404）/],
    [
      400,
      errorBody("This model's maximum context length is 8192 tokens. However, your messages resulted in 9000 tokens. Please reduce the length of the messages."),
      /^AI 服务返回错误（400）：This model's maximum context length/,
    ],
  ];
  for (const [status, body, expected] of cases) assert.match(await failureOf('image-other', status, body, [IMAGE]), expected);
});

test('客户端：没发图片时，错误里提到 image 也不说成图片被拒', async () => {
  for (const images of [undefined, []]) {
    assert.equal(
      await failureOf('no-image-sent', 400, errorBody('image is not supported'), images),
      'AI 服务返回错误（400）：image is not supported',
    );
  }
});

test('客户端：超长报错里提到 multimodal / image tokens 时不当成图片被拒', async () => {
  for (const message of [
    'The decoder prompt (length 9000) is longer than the maximum model length of 8192. Make sure that `max_model_len` is no smaller than the number of text tokens plus multimodal tokens.',
    "This model's maximum context length is 8192 tokens, including image tokens.",
  ]) {
    assert.doesNotMatch(await failureOf('image-too-long', 400, errorBody(message), [IMAGE]), /不接受图片/, message);
  }
});

test('客户端：模型名里带 vision 且不存在时仍报找不到', async () => {
  const message = await failureOf('gpt-4-vision-preview', 404, errorBody('The model `gpt-4-vision-preview` does not exist'), [IMAGE]);
  assert.match(message, /找不到接口（404），检查接口地址与模型名称/);
});

// ---- 流式回调 ----

test('客户端 chat：服务按流式返回时回调一次 onStreamed，整段返回时不回调', async () => {
  const run = async (body: string): Promise<number> => {
    let streamed = 0;
    const { fetch } = scripted([200, body]);
    await createOpenAiCompatibleClient(configOf('streamed'), fetch).chat!({
      messages: [],
      tools: [],
      onText: () => undefined,
      onStreamed: () => (streamed += 1),
    });
    return streamed;
  };
  assert.equal(await run(sse({ choices: [{ delta: { content: '甲' } }] }, { choices: [{ delta: { content: '乙' } }] })), 1);
  assert.equal(await run(OK), 0);
});

// ---- 模型列表 ----

/** 模型列表用的假 fetch。 */
function getFetch(status: number, body: string): { fetch: AiGetFetch; calls: Array<{ url: string; init: Parameters<AiGetFetch>[1] }> } {
  const calls: Array<{ url: string; init: Parameters<AiGetFetch>[1] }> = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return { ok: status >= 200 && status < 300, status, text: async () => body };
    },
  };
}

const SERVICE = { baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test' };

test('modelsUrl：接口地址写成哪种形式都指向同一个列表', () => {
  for (const baseUrl of ['https://a.com/v1', ' https://a.com/v1/ ', 'https://a.com/v1/chat/completions', 'https://a.com/v1/chat/completions/']) {
    assert.equal(modelsUrl(baseUrl), 'https://a.com/v1/models', baseUrl);
  }
});

test('listAiModels：GET 读取，去重排序，丢掉没有名称的项', async () => {
  const { fetch, calls } = getFetch(200, JSON.stringify({ data: [{ id: 'b' }, { id: 'a' }, { id: 'b' }, { id: ' ' }, {}, null, { id: 3 }] }));
  const { signal } = new AbortController();
  assert.deepEqual(await listAiModels(SERVICE, fetch, signal), ['a', 'b']);
  assert.equal(calls[0]!.url, 'https://api.example.com/v1/models');
  assert.equal(calls[0]!.init.method, 'GET');
  assert.equal(calls[0]!.init.headers['Authorization'], 'Bearer sk-test');
  assert.equal(calls[0]!.init.signal, signal);
  assert.equal('body' in calls[0]!.init, false);
});

test('listAiModels：没有密钥时不带 Authorization，空列表返回空数组', async () => {
  const { fetch, calls } = getFetch(200, '{"data":[]}');
  assert.deepEqual(await listAiModels({ ...SERVICE, apiKey: '' }, fetch), []);
  assert.equal('Authorization' in calls[0]!.init.headers, false);
});

test('listAiModels：地址不对时不发请求；服务出错时给出可读说明', async () => {
  const idle = getFetch(200, '{}');
  await assert.rejects(listAiModels({ ...SERVICE, baseUrl: '' }, idle.fetch), /未填写 AI 接口地址/);
  assert.equal(idle.calls.length, 0);
  const cases: Array<[number, string, RegExp]> = [
    [404, 'not found', /不提供模型列表/],
    [401, '', /拒绝访问（401）/],
    [500, '{"error":"down"}', /（500）：down/],
    [200, '<html>', /不是 JSON/],
    [200, '{"models":[]}', /不提供模型列表/],
    [200, 'null', /不提供模型列表/],
  ];
  for (const [status, body, expected] of cases) await assert.rejects(listAiModels(SERVICE, getFetch(status, body).fetch), expected, `${status} ${body}`);
});

// ---- 连接测试 ----

/** 只记下请求的假客户端。 */
function probeClient(chat: AiClient['chat'], complete: AiClient['complete'] = async () => 'pong'): { client: AiClient; completes: number[] } {
  const completes: number[] = [];
  return {
    completes,
    client: {
      complete: async (request) => {
        completes.push(request.messages.length);
        return complete(request);
      },
      ...(chat === undefined ? {} : { chat }),
    },
  };
}

test('probeAiClient：调用了函数、按流式返回时两项都可用', async () => {
  const requests: AiChatRequest[] = [];
  const { signal } = new AbortController();
  const { client, completes } = probeClient(async (request) => {
    requests.push(request);
    request.onStreamed?.();
    return { content: '', toolCalls: [{ id: '1', name: request.tools[0]!.name, arguments: '{}' }] };
  });
  assert.deepEqual(await probeAiClient(client, signal), { tools: true, streaming: true });
  assert.equal(requests[0]?.signal, signal);
  assert.equal(typeof requests[0]?.onText, 'function', '按流式请求');
  assert.deepEqual(completes, []);
});

test('probeAiClient：服务接受函数但模型没调用时 tools 为 null，整段返回时 streaming 为 false', async () => {
  const { client } = probeClient(async () => ({ content: '你好', toolCalls: [] }));
  assert.deepEqual(await probeAiClient(client), { tools: null, streaming: false });
});

test('probeAiClient：不支持函数调用时再发一句普通对话，确认其余配置可用', async () => {
  const refuse = async (): Promise<never> => {
    throw new AiToolsUnsupportedError('no tools');
  };
  const { client, completes } = probeClient(refuse);
  assert.deepEqual(await probeAiClient(client), { tools: false, streaming: false });
  assert.equal(completes.length, 1);

  const broken = probeClient(refuse, async () => {
    throw new Error('密钥不对');
  });
  await assert.rejects(probeAiClient(broken.client), /密钥不对/);
});

test('probeAiClient：没有 chat 的实现只测普通对话；其余错误直接抛出', async () => {
  const plain = probeClient(undefined);
  assert.deepEqual(await probeAiClient(plain.client), { tools: false, streaming: false });
  const failing = probeClient(async () => {
    throw new Error('拒绝访问');
  });
  await assert.rejects(probeAiClient(failing.client), /拒绝访问/);
  assert.deepEqual(failing.completes, [], '不再多发一次');
});
