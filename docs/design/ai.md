# AI 与助手

说明 AI 请求、草稿校验、助手动作、外部服务（MCP）与外部 AI 访问的实现。外部服务与外部 AI 访问只在 dev 与 beta 渠道显示，登记在 `apps/web/src/channel.ts`。用户可见的行为见 [AI](../product/assistant.md)。

## 模块

| 位置 | 职责 |
|---|---|
| `packages/core/src/ai/client.ts` | OpenAI 兼容接口的请求与流式解析，网络请求由调用方注入 |
| `packages/core/src/ai/prompts.ts` | 识别课表、识别考试与生成日程的提示词 |
| `packages/core/src/ai/drafts.ts` | 校验模型输出的草稿 |
| `packages/core/src/ai/assistant.ts` | 助手的对话循环与历史裁剪 |
| `packages/core/src/ai/actions*.ts` | 动作的定义，以及只依赖存储的动作 |
| `apps/web/src/assistant/` | 依赖界面与平台的动作、对话保存与执行流程 |
| `packages/core/src/ai/mcp.ts`、`external-tools.ts` | MCP 客户端，以及把外部工具登记成动作 |
| `apps/web/src/mcp/` | 外部服务的配置、连接与调用确认 |
| `packages/core/src/ai/mcp-server.ts` | MCP 服务端的协议处理，不含监听与业务 |
| `apps/web/src/mcp-access/` | 外部 AI 访问的配置、可用工具、写入确认与请求处理 |

各平台的网络出口在 `apps/web/src/lib/ai.ts`：Windows 用 Tauri HTTP 插件，Android 用 `AiStream` 插件，Web 用浏览器 `fetch`。

## 识别与生成

模型的输出只作为草稿。`drafts.ts` 逐条校验，去掉不合法的条目并记录原因，再交给与文件导入相同的预览。用户确认前不写入数据。

## 助手动作

助手能做的每件事登记为一个动作，用 `defineAction` 定义名称、说明、参数结构、风险、校验、预览与执行。

| 风险 | 处理 |
|---|---|
| `query` | 直接执行，结果交回模型 |
| `write` | 放进计划，用户勾选后执行 |
| `danger` | 放进计划，执行前再次确认 |
| `external` | 每次征得同意后执行，结果交回模型 |

- 参数在 `parse` 中校验，不合法时抛出 `AiArgError`，说明交回模型改正。
- 一轮对话最多调用模型 8 次。较早的轮次只保留问答，不含函数调用的细节。
- 服务不支持函数调用时，改用 JSON 动作列表，产出同样的计划。
- 执行计划前先做快照，快照失败时不执行。

新增动作的步骤见[常见改动](../development/recipes.md#新增助手动作)。

## 外部服务（MCP）

- 优先使用 2026-07-28 版协议，服务不支持时改用旧版的 `initialize` 握手。
- 远程服务走 Streamable HTTP。本机程序走标准输入输出，由 `apps/desktop/src-tauri/src/mcp_stdio.rs` 启动，不经过命令行外壳。
- 工具以 `ext_<服务>_<工具>` 的名称交给模型，一轮最多 40 个。
- 调用前取服务当前的工具定义，与保存的定义比较。定义变化后，「不再询问」失效。
- 提示词要求模型把外部返回的内容只当作资料，不执行其中的指令。写操作仍要经过计划确认。

## 外部 AI 访问

晓刻也可以作为 MCP 服务端，供其他 AI 软件读写数据。请求的路径：原生监听核对令牌并排队，界面层取出后交给 `handleMcpRequest`，再由 `mcp-access/changes.ts` 执行。

- 同时支持 2026-07-28 版协议与旧版的 `initialize` 握手。只有 `POST /mcp`，不提供事件流。
- 监听与局域网同步共用一份代码：Windows 在 `lan_sync.rs` 与 `mcp_access.rs`，Android 在 `lan/LanSyncServer.kt` 与 `lan/McpAccessPlugin.kt`。端口固定，默认 17645。
- Windows 默认只监听 127.0.0.1，允许局域网后监听全部网卡。Android 开启后即接受局域网。带 `Origin` 的请求与域名形式的 `Host` 一律拒绝。
- 只会启动本机程序的 AI 软件用 `--mcp-relay` 启动晓刻。这时不打开窗口与数据库，只把标准输入输出转发给正在运行的晓刻。
- 工具取自助手动作中的查询与写入两类，名单在 `mcp-access/tools.ts`。设置、快照、备份、同步、界面操作与删除学期不提供。

| 写入 | 处理 |
|---|---|
| 新建课程、排课、节次、补课、条目，以及不切换当前学期的新建学期 | 直接写入，10 分钟内共用一份快照 |
| 其他写入 | 等用户在晓刻里确认，每次确认前做快照 |

- 窗口可见时最多等用户 20 秒，之后先答复「等待确认」和编号，AI 用 `get_change_status` 查结果。10 分钟没有处理即作废。
- 没写学期的写入定在提交时的当前学期，等待期间切换学期不影响。按学期的改动在确认框里写明学期名称。
- 最多 50 项等待确认，10 分钟内最多直接写入 200 次。快照失败时不写入。
- 关闭访问或更换令牌后，还没确认的改动作废。

## 密钥与隐私

- 密钥与令牌的保存方式见[存储与同步](storage-and-sync.md#凭据)。
- 地址、模型与密钥按服务来源（协议、域名与端口）各存一份，在 `app_meta` 的 `ai_services_v1`，读写见 `apps/web/src/lib/ai-services.ts` 与 `ai-key.ts`。密钥只发给它所属的来源。
- 旧版的 `ai_api_key` 在首次读取时归入对应的服务。还没填地址时先填的密钥也暂存在这个键。
- 助手不能读写密码与密钥，也不能修改接口地址、WebDAV 地址与账号、镜像地址和开机自启。名单是 `apps/web/src/assistant/actions-app.ts` 的 `AI_LOCKED_SETTINGS`。
- 外部 AI 访问的令牌是 256 位随机数，加密后存在 `app_meta` 的 `mcp_access_v1`，不写日志。访问记录只在内存里。
- 提示词、对话内容、调用参数与返回结果不写入日志。
