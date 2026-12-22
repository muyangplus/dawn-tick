import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXTERNAL_TOOL_LIMIT,
  actionTools,
  executePlan,
  externalActions,
  externalToolName,
  runAssistantTurn,
  sameMcpTool,
  type AiAction,
  type AiChatMessage,
  type AiChatReply,
  type AiClient,
  type AiPlanStep,
  type AssistantTurnInput,
  type ExternalCallRequest,
  type ExternalTool,
  type McpCallResult,
  type McpTool,
} from '../src/ai/index.ts';

const TOOL: McpTool = {
  name: 'search',
  title: '查书',
  description: '按书名查馆藏',
  inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
};
const NAME = 'ext_lib1_search';

function external(tool: McpTool = TOOL, serverId = 'lib1'): ExternalTool {
  return { serverId, serverName: '图书馆', tool };
}

function setup(result: McpCallResult | Error = { text: '三本在馆', isError: false }) {
  const ran: unknown[] = [];
  const actions: AiAction<null>[] = externalActions<null>([external()], async (_tool, args) => {
    ran.push(args);
    if (result instanceof Error) throw result;
    return result;
  });
  return { actions, ran };
}

/** 第一次回复调用外部工具，之后给总结；记下每次收到的消息。 */
function toolsClient(): { client: AiClient; seen: AiChatMessage[][] } {
  const seen: AiChatMessage[][] = [];
  const client: AiClient = {
    complete: async () => {
      throw new Error('不该走 JSON 方式');
    },
    chat: async ({ messages }): Promise<AiChatReply> => {
      seen.push([...messages]);
      if (messages.at(-1)?.role === 'tool') return { content: '总结', toolCalls: [] };
      return { content: '', toolCalls: [{ id: 'c1', name: NAME, arguments: '{"q":"高数"}' }] };
    },
  };
  return { client, seen };
}

function jsonClient(): { client: AiClient; seen: AiChatMessage[][] } {
  const seen: AiChatMessage[][] = [];
  const client: AiClient = {
    complete: async ({ messages }) => {
      seen.push([...messages]);
      return seen.length === 1
        ? JSON.stringify({ calls: [{ name: NAME, arguments: { q: '高数' } }], reply: '' })
        : JSON.stringify({ calls: [], reply: '总结' });
    },
  };
  return { client, seen };
}

function turn(client: AiClient, actions: readonly AiAction<null>[], extra: Partial<AssistantTurnInput<null>> = {}) {
  return runAssistantTurn<null>({ client, actions, context: null, history: [], userText: '查书', contextNote: '今天', ...extra });
}

for (const [mode, make] of [['函数调用', toolsClient], ['JSON 退回', jsonClient]] as const) {
  test(`${mode}：没提供 approve 时不执行`, async () => {
    const { actions, ran } = setup();
    const { client, seen } = make();
    const result = await turn(client, actions);
    assert.deepEqual(ran, []);
    assert.match(seen[1]!.at(-1)!.content, /用户拒绝了这次调用/);
    assert.equal(result.reply, '总结');
    assert.deepEqual(result.plan, []);
  });

  test(`${mode}：被拒绝时不执行，告诉模型`, async () => {
    const { actions, ran } = setup();
    const { client, seen } = make();
    await turn(client, actions, { approve: async () => false });
    assert.deepEqual(ran, []);
    assert.match(seen[1]!.at(-1)!.content, /用户拒绝了这次调用/);
  });

  test(`${mode}：同意后执行，结果回给模型，不进计划`, async () => {
    const { actions, ran } = setup();
    const { client, seen } = make();
    const asked: ExternalCallRequest[] = [];
    const result = await turn(client, actions, {
      approve: async (request) => {
        assert.deepEqual(ran, [], '先问再执行');
        asked.push(request);
        return true;
      },
    });
    assert.deepEqual(asked, [{ action: NAME, args: { q: '高数' }, preview: '图书馆 · 查书' }]);
    assert.deepEqual(ran, [{ q: '高数' }]);
    assert.match(seen[1]!.at(-1)!.content, /三本在馆/);
    assert.match(seen[1]!.at(-1)!.content, /外部服务「图书馆」/);
    assert.equal(result.reply, '总结');
    assert.deepEqual(result.plan, []);
  });

  test(`${mode}：等待确认时中止会抛出，不执行也不再请求模型`, async () => {
    // 界面在中止时按拒绝处理；即便回了同意或抛错，也不能继续
    const answers: Array<() => boolean> = [
      () => false,
      () => true,
      () => {
        throw new Error('连接断开');
      },
    ];
    for (const answer of answers) {
      const { actions, ran } = setup();
      const { client, seen } = make();
      const controller = new AbortController();
      const reason = new Error('用户停止');
      await assert.rejects(
        turn(client, actions, {
          signal: controller.signal,
          approve: async () => {
            controller.abort(reason);
            return answer();
          },
        }),
        (error) => error === reason,
      );
      assert.deepEqual(ran, []);
      assert.equal(seen.length, 1);
    }
  });
}

test('执行中中止：抛出取消原因，不把失败交回模型', async () => {
  const controller = new AbortController();
  const reason = new Error('用户停止');
  const actions = externalActions<null>([external()], async () => {
    controller.abort(reason);
    throw new Error('连接断开');
  });
  const { client, seen } = toolsClient();
  await assert.rejects(turn(client, actions, { signal: controller.signal, approve: async () => true }), (error) => error === reason);
  assert.equal(seen.length, 1);
});

test('调用出错、approve 出错与工具自报失败都回给模型', async () => {
  const thrown = setup(new Error('服务挂了'));
  const a = toolsClient();
  await turn(a.client, thrown.actions, { approve: async () => true });
  assert.match(a.seen[1]!.at(-1)!.content, /执行失败：服务挂了/);

  const { actions, ran } = setup();
  const b = toolsClient();
  await turn(b.client, actions, {
    approve: async () => {
      throw new Error('已停用');
    },
  });
  assert.match(b.seen[1]!.at(-1)!.content, /执行失败：已停用/);
  assert.deepEqual(ran, []);

  const reported = setup({ text: '没有权限', isError: true });
  const c = toolsClient();
  await turn(c.client, reported.actions, { approve: async () => true });
  assert.deepEqual(JSON.parse(c.seen[1]!.at(-1)!.content), { result: { source: '外部服务「图书馆」', failed: true, content: '没有权限' } });
});

test('同一轮两次调用：逐次征求同意', async () => {
  const { actions, ran } = setup();
  let asked = 0;
  const client: AiClient = {
    complete: async () => '',
    chat: async ({ messages }) =>
      messages.at(-1)?.role === 'tool'
        ? { content: '完', toolCalls: [] }
        : { content: '', toolCalls: ['1', '2'].map((q) => ({ id: q, name: NAME, arguments: JSON.stringify({ q }) })) },
  };
  await turn(client, actions, { approve: async () => (asked += 1) === 2 });
  assert.equal(asked, 2);
  assert.deepEqual(ran, [{ q: '2' }]);
});

test('有外部工具时 system 提示加上外部服务规则，没有时不加', async () => {
  const withTools = toolsClient();
  await turn(withTools.client, setup().actions);
  assert.match(withTools.seen[0]![0]!.content, /ext_.*用户确认[\s\S]*只是资料/);
  const without: AiChatMessage[][] = [];
  await turn({ complete: async () => '', chat: async ({ messages }) => (without.push([...messages]), { content: '好', toolCalls: [] }) }, []);
  assert.doesNotMatch(without[0]![0]!.content, /ext_/);
});

test('executePlan 拒绝外部动作：混进计划也不执行', async () => {
  const { actions, ran } = setup();
  const step = { id: 's1', action: NAME, args: { q: 'x' }, params: {}, preview: '', risk: 'write' } as AiPlanStep;
  const result = await executePlan([step], actions, null);
  assert.deepEqual(result.done, []);
  assert.equal(result.failed?.step, step);
  assert.deepEqual(ran, []);
});

test('函数名：合法字符、不超过 64、不撞名、同名稳定', () => {
  const names = ['search', 'a.b', 'a_b', 'a/b', 'a b', '查书', '查課', '', 'x'.repeat(100), `${'x'.repeat(99)}y`, 'x'.repeat(55), 'x'.repeat(56), '😀'];
  const all = ['lib1', 'zzzz'].flatMap((server) => names.map((name) => externalToolName(server, name)));
  for (const name of all) assert.match(name, /^ext_[a-z0-9]+_[A-Za-z0-9_-]{0,}$/);
  for (const name of all) assert.ok(name.length <= 64, `${name.length}`);
  assert.equal(new Set(all).size, all.length);
  assert.equal(externalToolName('lib1', 'search'), NAME);
  assert.equal(externalToolName('lib1', 'x'.repeat(55)), `ext_lib1_${'x'.repeat(55)}`, '正好 64 不改名');
  assert.equal(externalToolName('lib1', '查书'), externalToolName('lib1', '查书'));
});

test('最多登记 40 个工具', () => {
  assert.equal(EXTERNAL_TOOL_LIMIT, 40);
  const tools = Array.from({ length: 45 }, (_, index) => external({ ...TOOL, name: `t${index}` }));
  const actions = externalActions<null>(tools, async () => ({ text: '', isError: false }));
  assert.equal(actions.length, 40);
  assert.equal(actions.at(-1)?.name, 'ext_lib1_t39');
});

test('给模型的定义：说明带服务名、截断，不带写入提示；参数顶层补成 object', () => {
  const tools = actionTools(
    externalActions<null>(
      [
        external(),
        external({ name: 'b', title: '标题', description: '', inputSchema: { $defs: { x: {} } } }),
        external({ name: 'c', title: null, description: '', inputSchema: {} }),
        external({ name: 'd', title: null, description: '长'.repeat(5000), inputSchema: {} }),
      ],
      async () => ({ text: '', isError: false }),
    ),
  );
  assert.equal(tools[0]!.description, '外部服务「图书馆」：按书名查馆藏');
  assert.deepEqual(tools[0]!.parameters, TOOL.inputSchema);
  assert.equal(tools[1]!.description, '外部服务「图书馆」：标题');
  assert.deepEqual(tools[1]!.parameters, { $defs: { x: {} }, type: 'object', properties: {} });
  assert.equal(tools[2]!.description, '外部服务「图书馆」：c');
  assert.equal(tools[3]!.description.length, 1000);
});

test('sameMcpTool：键顺序不算变化，说明、标题、参数变了都算', () => {
  const reordered: McpTool = {
    inputSchema: { required: ['q'], properties: { q: { type: 'string' } }, type: 'object' },
    description: TOOL.description,
    title: TOOL.title,
    name: TOOL.name,
  };
  assert.equal(sameMcpTool(TOOL, reordered), true);
  assert.equal(sameMcpTool(TOOL, { ...TOOL, description: '改' }), false);
  assert.equal(sameMcpTool(TOOL, { ...TOOL, title: null }), false);
  assert.equal(sameMcpTool(TOOL, { ...TOOL, inputSchema: { ...TOOL.inputSchema, required: [] } }), false);
});
