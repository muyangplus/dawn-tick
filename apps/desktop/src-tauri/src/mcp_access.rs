//! 外部 AI 访问：让其他 AI 软件通过 MCP 读写晓刻的数据。
//!
//! - 监听与排队复用 `lan_sync`；本模块只决定绑定地址、准入规则与命令；
//! - 不开局域网时只绑定 127.0.0.1；端口固定，外部软件的配置才不会失效；
//! - 协议、可用工具与写入确认都在界面层（`apps/web/src/mcp-access/`）；
//! - 只会启动本机程序的 AI 软件用 `--mcp-relay` 启动晓刻：不打开窗口与数据库，
//!   只把标准输入输出转成对正在运行的晓刻的 HTTP 请求。

use std::collections::HashMap;
use std::io::{BufRead, Write};
use std::net::Ipv4Addr;
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

use crate::lan_sync::{auto_lan_ipv4, Gate, LanSyncRequest, LanSyncServer, McpGate};

/// 有新请求待取；与 `apps/web/src/lib/native.ts` 的 `MCP_ACCESS_EVENT` 一致。
const REQUEST_EVENT: &str = "mcp-access-request";
const RELAY_ARG: &str = "--mcp-relay";
const URL_ENV: &str = "DAWNTICK_MCP_URL";
const TOKEN_ENV: &str = "DAWNTICK_MCP_TOKEN";
/// 令牌由界面层随机生成，短于这个长度说明传错了
const MIN_TOKEN_LEN: usize = 32;
const RELAY_TIMEOUT_MS: u64 = 30_000;
/// 转接程序同时在等的请求数
const RELAY_MAX_CALLS: usize = 8;

static SERVER: Mutex<Option<LanSyncServer>> = Mutex::new(None);

fn lock_server() -> std::sync::MutexGuard<'static, Option<LanSyncServer>> {
    SERVER.lock().unwrap_or_else(|error| error.into_inner())
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpAccessListen {
    pub port: u16,
    /// 局域网地址；没开局域网或没连网络时为空
    pub lan_host: Option<String>,
    /// 晓刻的程序路径，写进外部软件的配置
    pub program: Option<String>,
}

/// 按给定设置重新开始监听；已在监听的先停掉。
#[tauri::command]
pub async fn mcp_access_start(app: AppHandle, port: u16, lan: bool, token: String) -> Result<McpAccessListen, String> {
    tauri::async_runtime::spawn_blocking(move || {
        start(
            port,
            lan,
            token,
            Arc::new(move || {
                if let Err(error) = app.emit_to(crate::MAIN_WINDOW, REQUEST_EVENT, ()) {
                    crate::log_warn("app", format!("外部 AI 请求通知发送失败 error={error}"));
                }
            }),
        )
    })
    .await
    .map_err(crate::copy::common::background_task_failed)?
}

fn start(port: u16, lan: bool, token: String, on_request: Arc<dyn Fn() + Send + Sync>) -> Result<McpAccessListen, String> {
    if token.len() < MIN_TOKEN_LEN {
        return Err(crate::copy::mcp_access::TOKEN_TOO_SHORT.to_string());
    }
    let mut guard = lock_server();
    if let Some(previous) = guard.take() {
        previous.stop();
    }
    let bind = if lan { Ipv4Addr::UNSPECIFIED } else { Ipv4Addr::LOCALHOST };
    let server = LanSyncServer::listen(bind, port, Ipv4Addr::LOCALHOST, Gate::Mcp(McpGate { token, lan, on_request }))?;
    let port = server.listen_info().port;
    *guard = Some(server);
    crate::log_info("app", format!("外部 AI 访问已开启 port={port} lan={lan}"));
    Ok(McpAccessListen {
        port,
        lan_host: if lan { auto_lan_ipv4().map(|address| address.to_string()) } else { None },
        program: std::env::current_exe().ok().map(|path| path.display().to_string()),
    })
}

/// 停止要等监听线程退出，不占主线程。
#[tauri::command]
pub async fn mcp_access_stop() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        if let Some(server) = lock_server().take() {
            server.stop();
            crate::log_info("app", "外部 AI 访问已停止");
        }
    })
    .await
    .map_err(crate::copy::common::background_task_failed)
}

#[tauri::command]
pub fn mcp_access_poll() -> Option<LanSyncRequest> {
    lock_server().as_ref().and_then(|server| server.poll())
}

#[tauri::command]
pub fn mcp_access_respond(id: u64, status: u16, body: String) -> Result<(), String> {
    lock_server()
        .as_ref()
        .ok_or_else(|| crate::copy::mcp_access::NOT_RUNNING.to_string())?
        .respond(id, status, body)
}

// ---- 转接程序 ----

/// 这次启动是否只做转接。
pub(crate) fn relay_requested() -> bool {
    std::env::args().skip(1).any(|arg| arg == RELAY_ARG)
}

/// 逐行读标准输入，转成 HTTP 请求，再把响应写到标准输出；输入结束即返回。
pub(crate) fn run_relay() {
    let url = std::env::var(URL_ENV).unwrap_or_default();
    let token = std::env::var(TOKEN_ENV).unwrap_or_default();
    let output = Arc::new(Mutex::new(std::io::stdout()));
    let calls = Arc::new((Mutex::new(0usize), std::sync::Condvar::new()));
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        // 等待用户确认的调用会占住几十秒，不能挡住后面的请求
        let (count, freed) = &*calls;
        {
            let mut running = freed
                .wait_while(count.lock().unwrap_or_else(|error| error.into_inner()), |running| *running >= RELAY_MAX_CALLS)
                .unwrap_or_else(|error| error.into_inner());
            *running += 1;
        }
        let (url, token, output, calls) = (url.clone(), token.clone(), output.clone(), calls.clone());
        std::thread::spawn(move || {
            if let Some(reply) = relay_line(&line, &url, &token) {
                let mut out = output.lock().unwrap_or_else(|error| error.into_inner());
                let _ = writeln!(out, "{reply}");
                let _ = out.flush();
            }
            let (count, freed) = &*calls;
            *count.lock().unwrap_or_else(|error| error.into_inner()) -= 1;
            freed.notify_all();
        });
    }
    // 输入关闭后，把已经收到的请求答完再退出
    let (count, freed) = &*calls;
    drop(
        freed
            .wait_while(count.lock().unwrap_or_else(|error| error.into_inner()), |running| *running > 0)
            .unwrap_or_else(|error| error.into_inner()),
    );
}

fn relay_error(id: Value, code: i64, message: &str) -> String {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }).to_string()
}

/// 新版协议要求把方法、名称与版本同时写进请求头。
fn relay_headers(message: &Value, token: &str) -> HashMap<String, String> {
    let mut headers = HashMap::from([
        ("Authorization".to_string(), format!("Bearer {token}")),
        ("Content-Type".to_string(), "application/json".to_string()),
        ("Accept".to_string(), "application/json, text/event-stream".to_string()),
    ]);
    let version = message["params"]["_meta"]["io.modelcontextprotocol/protocolVersion"].as_str();
    if let Some(version) = version {
        headers.insert("MCP-Protocol-Version".to_string(), version.to_string());
        if let Some(method) = message["method"].as_str() {
            headers.insert("Mcp-Method".to_string(), method.to_string());
        }
        // 晓刻的工具名都是 ASCII；其他名字本来就不存在，由服务端拒绝
        if let Some(name) = message["params"]["name"].as_str().filter(|name| name.bytes().all(|byte| byte.is_ascii_graphic())) {
            headers.insert("Mcp-Name".to_string(), name.to_string());
        }
    }
    headers
}

/// 处理一行；通知没有响应，返回 `None`。
fn relay_line(line: &str, url: &str, token: &str) -> Option<String> {
    let message: Value = match serde_json::from_str(line) {
        Ok(message) => message,
        Err(_) => return Some(relay_error(Value::Null, -32700, "Parse error")),
    };
    let id = message.get("id").cloned();
    let result = crate::lan_http::perform_request("POST", url, Some(&relay_headers(&message, token)), Some(line), Some(RELAY_TIMEOUT_MS));
    let id = id?;
    Some(match result {
        Ok(response) if serde_json::from_str::<Value>(&response.body).is_ok_and(|body| body.get("jsonrpc").is_some()) => response.body,
        Ok(response) if response.status == 401 => relay_error(id, -32603, crate::copy::mcp_access::RELAY_BAD_TOKEN),
        Ok(response) if response.status == 504 => relay_error(id, -32603, crate::copy::mcp_access::HANDLER_TIMEOUT),
        Ok(response) => relay_error(id, -32603, &crate::copy::mcp_access::relay_status(response.status)),
        Err(error) => relay_error(id, -32603, &crate::copy::mcp_access::relay_unreachable(error)),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lan_sync::LanSyncListen;
    use std::time::Duration;

    const TOKEN: &str = "0123456789abcdef0123456789abcdef";
    const CALL: &str = r#"{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"get_today","_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}"#;

    /// 直接用监听，不碰全局的 `SERVER`：测试是并行跑的。
    fn listen() -> (LanSyncServer, String) {
        let gate = Gate::Mcp(McpGate { token: TOKEN.to_string(), lan: false, on_request: Arc::new(|| {}) });
        let server = LanSyncServer::listen(Ipv4Addr::LOCALHOST, 0, Ipv4Addr::LOCALHOST, gate).expect("应能监听环回地址");
        let LanSyncListen { port, .. } = server.listen_info();
        (server, format!("http://127.0.0.1:{port}/mcp"))
    }

    /// 转接一行，由 `status` 与 `body` 作答；返回收到的请求与输出。
    fn relay_with(line: &str, status: u16, body: &str) -> (LanSyncRequest, Option<String>) {
        let (server, url) = listen();
        let line = line.to_string();
        let relay = std::thread::spawn(move || relay_line(&line, &url, TOKEN));
        let request = (0..200)
            .find_map(|_| {
                let request = server.poll();
                if request.is_none() {
                    std::thread::sleep(Duration::from_millis(10));
                }
                request
            })
            .expect("请求没有进入队列");
        server.respond(request.id, status, body.to_string()).expect("应能回写");
        let output = relay.join().expect("转接线程应结束");
        server.stop();
        (request, output)
    }

    fn error_of(output: Option<String>) -> (Value, i64, String) {
        let reply: Value = serde_json::from_str(&output.expect("应有输出")).expect("输出应是 JSON");
        assert_eq!(reply["jsonrpc"], "2.0");
        (reply["id"].clone(), reply["error"]["code"].as_i64().unwrap(), reply["error"]["message"].as_str().unwrap().to_string())
    }

    #[test]
    fn short_token_is_rejected() {
        let result = start(0, false, "a".repeat(MIN_TOKEN_LEN - 1), Arc::new(|| {}));
        assert_eq!(result.unwrap_err(), crate::copy::mcp_access::TOKEN_TOO_SHORT);
    }

    #[test]
    fn relay_headers_follow_body_version() {
        let headers = relay_headers(&serde_json::from_str(CALL).unwrap(), TOKEN);
        assert_eq!(headers["Authorization"], format!("Bearer {TOKEN}"));
        assert_eq!(headers["MCP-Protocol-Version"], "2026-07-28");
        assert_eq!(headers["Mcp-Method"], "tools/call");
        assert_eq!(headers["Mcp-Name"], "get_today");
        let legacy = relay_headers(&json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "get_today" } }), TOKEN);
        assert!(legacy.keys().all(|name| !name.to_ascii_lowercase().starts_with("mcp-")), "旧版请求不带新版的头");
        let injected = json!({ "method": "tools/call", "params": { "name": "a\r\nX: 1", "_meta": { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } } });
        assert!(!relay_headers(&injected, TOKEN).contains_key("Mcp-Name"));
    }

    #[test]
    fn relay_passes_body_through() {
        let reply = r#"{"jsonrpc":"2.0","id":7,"result":{"text":"今天"}}"#;
        let (request, output) = relay_with(CALL, 200, reply);
        assert_eq!(request.body, CALL);
        assert_eq!(request.headers["mcp-method"], "tools/call");
        assert_eq!(output.as_deref(), Some(reply));
        // 协议错误的状态码不是 200，正文照样交回
        let error = r#"{"jsonrpc":"2.0","id":7,"error":{"code":-32601,"message":"x"}}"#;
        assert_eq!(relay_with(CALL, 404, error).1.as_deref(), Some(error));
    }

    #[test]
    fn relay_notification_has_no_output() {
        let line = r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#;
        let (request, output) = relay_with(line, 202, "");
        assert_eq!(request.body, line);
        assert_eq!(output, None);
        assert_eq!(relay_line(line, "http://127.0.0.1:1/mcp", TOKEN), None, "连不上也不输出");
    }

    #[test]
    fn relay_maps_failures_to_json_rpc_errors() {
        let (server, url) = listen();
        let (id, code, message) = error_of(relay_line(CALL, &url, &TOKEN.replace('0', "f")));
        assert_eq!((id, code), (json!(7), -32603));
        assert_eq!(message, crate::copy::mcp_access::RELAY_BAD_TOKEN);
        assert!(server.poll().is_none());
        server.stop();

        let (id, code, message) = error_of(relay_line(CALL, &url, TOKEN));
        assert_eq!((id, code), (json!(7), -32603));
        assert!(message.starts_with("无法连接晓刻"), "{message}");

        assert_eq!(error_of(relay_with(CALL, 504, "{}").1).2, crate::copy::mcp_access::HANDLER_TIMEOUT);
        assert_eq!(error_of(relay_with(CALL, 500, "oops").1).2, crate::copy::mcp_access::relay_status(500));

        let (id, code, _) = error_of(relay_line("{坏", &url, TOKEN));
        assert_eq!((id, code), (Value::Null, -32700));
    }
}
