//! 局域网同步（I-14）的最小 HTTP 服务：只做传输，不解释业务数据。
//!
//! 边界：
//! - 原生层负责：监听**通配地址** `0.0.0.0`（对外广播/展示的是选中网卡的局域网 IPv4）、
//!   只接受局域网来源、最小 HTTP/1.1 解析、请求体 5MB / 响应体 20MB 上限、请求排队与
//!   10 秒处理窗口；
//! - 绑定通配地址是为了避开「指定网卡绑定失败 / 切换网络后端口不可用」导致的启动失败；
//!   安全性由逐请求的来源地址校验保证，而不是靠绑定地址；
//! - 配对码、令牌、范围与数据导出导入全部在 TS（`apps/web/src/lan-sync*.ts`）：
//!   收到允许的请求后编号入队，前端 `lan_sync_poll` 取走，`lan_sync_respond` 回写；
//! - 协议与两端对照见 `apps/mobile/docs/lan-sync.contract.md`。

use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// 请求体上限：与 TS 的 `MAX_REQUEST_BYTES` 一致。
pub const MAX_BODY_BYTES: usize = 5 * 1024 * 1024;
/// 响应体上限：导出可能比请求大，单独给 20MB。
pub const MAX_RESPONSE_BYTES: usize = 20 * 1024 * 1024;
/// 一个请求最多等 TS 处理多久；超时回 504 并清掉队列项。
pub const RESPONSE_TIMEOUT: Duration = Duration::from_secs(10);
/// 允许同时在队列里排队的请求数；满了直接 503。
const MAX_PENDING: usize = 32;
/// 请求头上限，防止慢速灌入撑爆内存。
const HEADER_LIMIT: usize = 16 * 1024;
/// 读请求的超时：客户端连上却不发数据时及时放手。
const READ_TIMEOUT: Duration = Duration::from_secs(5);
/// 整个请求（头 + 体）必须在这段时间内读完：防止慢速逐字节灌入长期占住线程。
const REQUEST_DEADLINE: Duration = Duration::from_secs(15);
/// 同时处理的连接上限：每个连接一个线程，满了直接 503。
const MAX_CONNECTIONS: usize = 16;
/// 同一来源配对失败达到次数后，在窗口期内拒绝它的配对请求。
const PAIR_FAILURE_LIMIT: u32 = 10;
const PAIR_FAILURE_WINDOW_MS: u64 = 10 * 60 * 1000;
/// accept 轮询间隔（非阻塞监听 + 运行标志）。
const ACCEPT_POLL: Duration = Duration::from_millis(50);
/// accept 报错后的停顿：错误持续出现时不空转、不刷日志。
const ACCEPT_ERROR_BACKOFF: Duration = Duration::from_millis(500);

/// 监听地址，返回给 TS 拼配对码与提示文案。
///
/// `host` 是**对外广播的选中网卡地址**，不是 socket 实际绑定的通配地址；
/// `listening` 只在 socket 已 bind 且 accept 线程已启动后为 true。
#[derive(Debug, Clone, serde::Serialize)]
pub struct LanSyncListen {
    pub host: String,
    pub port: u16,
    pub listening: bool,
}

/// 一条转发给 TS 的请求。字段与 `apps/web/src/lib/native.ts` 的 `LanSyncRequest`
/// 和 Android `LanRequest` 逐字对应（camelCase 序列化）。
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanSyncRequest {
    pub id: u64,
    pub method: String,
    pub path: String,
    pub query: String,
    pub authorization: Option<String>,
    pub body: String,
    pub received_at: u64,
    /// `mcp-` 开头的请求头，键为小写；只有外部 AI 会带
    #[serde(skip_serializing_if = "HashMap::is_empty")]
    pub headers: HashMap<String, String>,
}

/// 谁能连进来、能访问什么：局域网同步与外部 AI 访问共用同一套监听。
#[derive(Clone)]
pub(crate) enum Gate {
    Sync,
    Mcp(McpGate),
}

/// 外部 AI 访问的准入规则：令牌在排队之前就核对。
#[derive(Clone)]
pub(crate) struct McpGate {
    pub token: String,
    /// 是否接受局域网来源；否则只接受本机
    pub lan: bool,
    /// 有新请求入队，提醒界面来取
    pub on_request: Arc<dyn Fn() + Send + Sync>,
}

/// 外部 AI 访问最多等 TS 处理多久。常见客户端 60 秒放弃，转接程序 30 秒。
const MCP_RESPONSE_TIMEOUT: Duration = Duration::from_secs(28);

impl Gate {
    fn accepts(&self, ip: IpAddr) -> bool {
        match self {
            Gate::Sync => is_lan_ip(ip) && (cfg!(debug_assertions) || !ip.is_loopback()),
            Gate::Mcp(gate) => ip.is_loopback() || (gate.lan && is_lan_ip(ip)),
        }
    }

    fn endpoint(&self, method: &str, path: &str) -> Endpoint {
        match self {
            Gate::Sync => endpoint(method, path),
            Gate::Mcp(_) if path != "/mcp" => Endpoint::Unknown,
            Gate::Mcp(_) if method != "POST" => Endpoint::MethodNotAllowed,
            Gate::Mcp(_) => Endpoint::Match,
        }
    }

    fn timeout(&self) -> Duration {
        match self {
            Gate::Sync => RESPONSE_TIMEOUT,
            Gate::Mcp(_) => MCP_RESPONSE_TIMEOUT,
        }
    }
}

/// 比较耗时不随内容变化，免得按响应时间逐字猜出令牌。
fn bearer_matches(authorization: Option<&str>, token: &str) -> bool {
    let Some((scheme, given)) = authorization.and_then(|value| value.split_once(' ')) else {
        return false;
    };
    let given = given.trim().as_bytes();
    let token = token.as_bytes();
    scheme.eq_ignore_ascii_case("bearer")
        && !token.is_empty()
        && given.len() == token.len()
        && given.iter().zip(token).fold(0u8, |diff, (left, right)| diff | (left ^ right)) == 0
}

/// TS 回写的响应。
#[derive(Debug, Clone, PartialEq)]
struct Reply {
    status: u16,
    body: String,
}

#[derive(Clone)]
struct Shared {
    running: Arc<AtomicBool>,
    queue: Arc<Mutex<VecDeque<LanSyncRequest>>>,
    waiters: Arc<Mutex<HashMap<u64, Sender<Reply>>>>,
    next_id: Arc<AtomicU64>,
    /// 正在处理的连接数
    active: Arc<std::sync::atomic::AtomicUsize>,
    /// 来源 IP → (配对失败次数, 首次失败时刻)
    pair_failures: Arc<Mutex<HashMap<IpAddr, (u32, u64)>>>,
    gate: Gate,
}

impl Shared {
    fn new(gate: Gate) -> Self {
        Self {
            running: Arc::new(AtomicBool::new(true)),
            queue: Arc::new(Mutex::new(VecDeque::new())),
            waiters: Arc::new(Mutex::new(HashMap::new())),
            next_id: Arc::new(AtomicU64::new(0)),
            active: Arc::new(std::sync::atomic::AtomicUsize::new(0)),
            pair_failures: Arc::new(Mutex::new(HashMap::new())),
            gate,
        }
    }

    fn pair_blocked(&self, ip: IpAddr, now: u64) -> bool {
        let mut failures = self.pair_failures.lock().unwrap_or_else(|error| error.into_inner());
        match failures.get(&ip) {
            Some((_, first)) if now.saturating_sub(*first) > PAIR_FAILURE_WINDOW_MS => {
                failures.remove(&ip);
                false
            }
            Some((count, _)) => *count >= PAIR_FAILURE_LIMIT,
            None => false,
        }
    }

    fn record_pair_failure(&self, ip: IpAddr, now: u64) {
        let mut failures = self.pair_failures.lock().unwrap_or_else(|error| error.into_inner());
        let entry = failures.entry(ip).or_insert((0, now));
        entry.0 += 1;
    }

    fn lock_queue(&self) -> std::sync::MutexGuard<'_, VecDeque<LanSyncRequest>> {
        self.queue.lock().unwrap_or_else(|error| error.into_inner())
    }

    fn lock_waiters(&self) -> std::sync::MutexGuard<'_, HashMap<u64, Sender<Reply>>> {
        self.waiters.lock().unwrap_or_else(|error| error.into_inner())
    }
}

/// 一次服务实例：监听线程 + 请求队列 + 等待中的连接。
pub struct LanSyncServer {
    host: String,
    port: u16,
    shared: Shared,
    accept: Option<std::thread::JoinHandle<()>>,
}

impl LanSyncServer {
    /// 绑定通配地址 `0.0.0.0` 的随机端口并开始接受连接；`advertise` 是对外展示的网卡地址。
    ///
    /// 绑定通配地址而不是具体网卡：某些系统/网卡组合下指定地址绑定会失败，
    /// 切换网络（VPN、热点）后也可能不可用；来源安全仍由 `handle_connection` 逐请求校验。
    fn start_on(advertise: Ipv4Addr) -> Result<Self, String> {
        if !is_lan_ipv4(advertise) {
            return Err(crate::copy::lan_sync::ADVERTISE_NOT_LAN.to_string());
        }
        Self::listen(Ipv4Addr::UNSPECIFIED, 0, advertise, Gate::Sync)
    }

    pub(crate) fn listen(bind: Ipv4Addr, port: u16, advertise: Ipv4Addr, gate: Gate) -> Result<Self, String> {
        let listener = TcpListener::bind((bind, port))
            .map_err(crate::copy::lan_sync::listen_failed)?;
        let port = listener
            .local_addr()
            .map_err(crate::copy::lan_sync::read_port_failed)?
            .port();
        listener
            .set_nonblocking(true)
            .map_err(crate::copy::lan_sync::nonblocking_failed)?;
        let shared = Shared::new(gate);
        let accept_shared = shared.clone();
        let accept = std::thread::spawn(move || accept_loop(listener, accept_shared));
        Ok(Self {
            host: advertise.to_string(),
            port,
            shared,
            accept: Some(accept),
        })
    }

    pub(crate) fn listen_info(&self) -> LanSyncListen {
        LanSyncListen {
            host: self.host.clone(),
            port: self.port,
            listening: true,
        }
    }

    /// 对外展示的网卡地址；切换网络时用来判断是否要重启监听。
    fn advertise_ip(&self) -> Option<Ipv4Addr> {
        self.host.parse().ok()
    }

    /// 取一条待处理请求；队列空时 None。
    pub(crate) fn poll(&self) -> Option<LanSyncRequest> {
        self.shared.lock_queue().pop_front()
    }

    /// 回写 TS 的处理结果；请求已超时或不存在时报错（前端只记日志）。
    pub(crate) fn respond(&self, id: u64, status: u16, body: String) -> Result<(), String> {
        if !(100..=599).contains(&status) {
            return Err(format!("HTTP 状态码不合法：{status}"));
        }
        if body.len() > MAX_RESPONSE_BYTES {
            return Err("响应体超过 20 MB 上限".to_string());
        }
        let sender = self.shared.lock_waiters().remove(&id);
        match sender {
            Some(sender) => sender
                .send(Reply { status, body })
                .map_err(|_| "请求已超时".to_string()),
            None => Err("请求已超时或不存在".to_string()),
        }
    }

    /// 停止监听：唤醒等待中的连接、清空队列，并等 accept 线程退出。
    pub(crate) fn stop(mut self) {
        self.shared.running.store(false, Ordering::SeqCst);
        if let Some(handle) = self.accept.take() {
            let _ = handle.join();
        }
        self.shared.lock_waiters().clear();
        self.shared.lock_queue().clear();
    }

    #[cfg(test)]
    fn address(&self) -> String {
        format!("{}:{}", self.host, self.port)
    }
}

fn accept_loop(listener: TcpListener, shared: Shared) {
    while shared.running.load(Ordering::SeqCst) {
        match listener.accept() {
            Ok((mut stream, remote)) => {
                // Windows 上接受到的 socket 沿用监听 socket 的非阻塞属性，读写超时随之失效：
                // 请求体晚到一个包就读失败，大响应写一半就断
                if let Err(error) = stream.set_nonblocking(false) {
                    crate::log_warn("sync", format!("连接切回阻塞模式失败，已放弃 error={error}"));
                    continue;
                }
                if shared.active.load(Ordering::SeqCst) >= MAX_CONNECTIONS {
                    let _ = stream.set_write_timeout(Some(READ_TIMEOUT));
                    write_json(&mut stream, 503, &error_body("busy", crate::copy::lan_sync::BUSY_CONNECTIONS));
                    continue;
                }
                shared.active.fetch_add(1, Ordering::SeqCst);
                let child = shared.clone();
                std::thread::spawn(move || {
                    let counter = child.active.clone();
                    handle_connection(stream, remote, child);
                    counter.fetch_sub(1, Ordering::SeqCst);
                });
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(ACCEPT_POLL);
            }
            // 对端在 accept 之前重置连接等偶发错误：记下来继续监听，只有 stop() 才结束循环
            Err(error) => {
                crate::log_warn("sync", format!("接受局域网连接失败，继续监听 error={error}"));
                std::thread::sleep(ACCEPT_ERROR_BACKOFF);
            }
        }
    }
}

fn handle_connection(mut stream: TcpStream, remote: SocketAddr, shared: Shared) {
    let _ = stream.set_read_timeout(Some(READ_TIMEOUT));
    let _ = stream.set_write_timeout(Some(READ_TIMEOUT));
    if !shared.gate.accepts(remote.ip()) {
        write_json(&mut stream, 403, &error_body("forbidden", crate::copy::lan_sync::LAN_ONLY));
        return;
    }
    let request = match read_request(&mut stream) {
        Ok(request) => request,
        Err((status, message)) => {
            write_json(&mut stream, status, &error_body(code_for(status), &message));
            return;
        }
    };
    let local_port = stream.local_addr().map(|addr| addr.port()).unwrap_or(0);
    if let Err(message) = check_request_origin(&request, local_port, &shared.gate) {
        write_json(&mut stream, 403, &error_body("forbidden", message));
        return;
    }
    let pairing = request.path == "/pair";
    if pairing && shared.pair_blocked(remote.ip(), now_ms()) {
        write_json(&mut stream, 429, &error_body("too_many_attempts", crate::copy::lan_sync::TOO_MANY_ATTEMPTS));
        return;
    }
    match shared.gate.endpoint(&request.method, &request.path) {
        Endpoint::Match => {}
        Endpoint::MethodNotAllowed => {
            write_json(&mut stream, 405, &error_body("method_not_allowed", crate::copy::lan_sync::METHOD_NOT_ALLOWED));
            return;
        }
        Endpoint::Unknown => {
            write_json(&mut stream, 404, &error_body("not_found", crate::copy::lan_sync::NOT_FOUND));
            return;
        }
    }
    if let Gate::Mcp(gate) = &shared.gate {
        if !bearer_matches(request.authorization.as_deref(), &gate.token) {
            write_json(&mut stream, 401, &error_body("unauthorized", crate::copy::mcp_access::BAD_TOKEN));
            return;
        }
    }

    let id = shared.next_id.fetch_add(1, Ordering::SeqCst) + 1;
    let (sender, receiver) = channel::<Reply>();
    // 先登记等待者再入队：TS 可能在入队后立刻轮询并回写
    shared.lock_waiters().insert(id, sender);
    {
        let mut queue = shared.lock_queue();
        if queue.len() >= MAX_PENDING {
            drop(queue);
            shared.lock_waiters().remove(&id);
            write_json(&mut stream, 503, &error_body("busy", crate::copy::lan_sync::BUSY_QUEUE));
            return;
        }
        queue.push_back(LanSyncRequest {
            id,
            method: request.method,
            path: request.path,
            query: request.query,
            // 令牌已在这里核对过，不再往外传
            authorization: request.authorization.filter(|_| matches!(shared.gate, Gate::Sync)),
            body: request.body,
            received_at: now_ms(),
            headers: request.headers,
        });
    }
    if let Gate::Mcp(gate) = &shared.gate {
        (gate.on_request)();
    }

    match receiver.recv_timeout(shared.gate.timeout()) {
        Ok(reply) => {
            if pairing && (reply.status == 401 || reply.status == 403) {
                shared.record_pair_failure(remote.ip(), now_ms());
            }
            write_json(&mut stream, reply.status, &reply.body)
        }
        Err(_) => {
            shared.lock_waiters().remove(&id);
            shared.lock_queue().retain(|item| item.id != id);
            let message = match shared.gate {
                Gate::Sync => crate::copy::lan_sync::HANDLER_TIMEOUT,
                Gate::Mcp(_) => crate::copy::mcp_access::HANDLER_TIMEOUT,
            };
            write_json(&mut stream, 504, &error_body("timeout", message));
        }
    }
}

/// 入口白名单：只接受这几个路径，别的一律 404/405。
enum Endpoint {
    Match,
    MethodNotAllowed,
    Unknown,
}

fn endpoint(method: &str, path: &str) -> Endpoint {
    let expected = match path {
        "/ping" => "GET",
        "/pair" => "POST",
        "/pair/refresh" => "POST",
        "/pair/revoke" => "POST",
        "/export" => "GET",
        "/import" => "POST",
        _ => return Endpoint::Unknown,
    };
    if method == expected {
        Endpoint::Match
    } else {
        Endpoint::MethodNotAllowed
    }
}

struct ParsedRequest {
    method: String,
    path: String,
    query: String,
    authorization: Option<String>,
    origin: Option<String>,
    host: Option<String>,
    headers: HashMap<String, String>,
    body: String,
}

/// 只服务本应用的原生客户端（桌面 / Android 都走原生 HTTP，不带 Origin）：
/// - 带 `Origin` 的是浏览器网页发起的跨域请求，一律拒绝（同一局域网的任意网页都能打过来）；
/// - `Host` 必须是 IPv4 字面量加本服务端口：DNS 重绑定用的是域名，过不了这一关；
///   不要求等于广播的那块网卡，多网卡、手输地址都不受影响。
fn check_request_origin(request: &ParsedRequest, local_port: u16, gate: &Gate) -> Result<(), &'static str> {
    if request.origin.is_some() {
        return Err(crate::copy::lan_sync::BROWSER_ORIGIN);
    }
    let Some(host) = request.host.as_deref() else {
        return Err(crate::copy::lan_sync::MISSING_HOST);
    };
    let Some((ip, port)) = host.rsplit_once(':') else {
        return Err(crate::copy::lan_sync::HOST_NO_PORT);
    };
    // localhost 总是解析到本机，不能用来重绑定
    let local_name = matches!(gate, Gate::Mcp(_)) && ip.eq_ignore_ascii_case("localhost");
    if !local_name && ip.parse::<Ipv4Addr>().is_err() {
        return Err(crate::copy::lan_sync::HOST_NOT_IP);
    }
    if port.parse::<u16>().ok() != Some(local_port) {
        return Err(crate::copy::lan_sync::HOST_BAD_PORT);
    }
    Ok(())
}

#[derive(Debug)]
struct Head {
    method: String,
    path: String,
    query: String,
    authorization: Option<String>,
    origin: Option<String>,
    host: Option<String>,
    headers: HashMap<String, String>,
    content_length: usize,
}

fn read_request(stream: &mut TcpStream) -> Result<ParsedRequest, (u16, String)> {
    let started = std::time::Instant::now();
    let mut buffer = Vec::new();
    let mut chunk = [0u8; 1024];
    let header_end = loop {
        if let Some(position) = find_header_end(&buffer) {
            break position;
        }
        if started.elapsed() > REQUEST_DEADLINE {
            return Err((408, crate::copy::lan_sync::SLOW_REQUEST.to_string()));
        }
        if buffer.len() > HEADER_LIMIT {
            return Err((431, crate::copy::lan_sync::HEADERS_TOO_LARGE.to_string()));
        }
        match stream.read(&mut chunk) {
            Ok(0) => return Err((400, crate::copy::lan_sync::REQUEST_INCOMPLETE.to_string())),
            Ok(read) => buffer.extend_from_slice(&chunk[..read]),
            Err(error) => return Err((400, crate::copy::lan_sync::read_request_failed(error))),
        }
    };
    let head_text = std::str::from_utf8(&buffer[..header_end])
        .map_err(|_| (400, crate::copy::lan_sync::HEAD_NOT_UTF8.to_string()))?;
    let head = parse_head(head_text)?;
    let body_start = header_end + 4;
    let mut body = buffer[body_start..].to_vec();
    if body.len() > head.content_length {
        body.truncate(head.content_length);
    }
    while body.len() < head.content_length {
        if started.elapsed() > REQUEST_DEADLINE {
            return Err((408, crate::copy::lan_sync::SLOW_REQUEST.to_string()));
        }
        match stream.read(&mut chunk) {
            Ok(0) => return Err((400, crate::copy::lan_sync::BODY_INCOMPLETE.to_string())),
            Ok(read) => body.extend_from_slice(&chunk[..read]),
            Err(error) => return Err((400, crate::copy::lan_sync::read_body_failed(error))),
        }
    }
    let body = String::from_utf8(body).map_err(|_| (400, crate::copy::lan_sync::BODY_NOT_UTF8.to_string()))?;
    Ok(ParsedRequest {
        method: head.method,
        path: head.path,
        query: head.query,
        authorization: head.authorization,
        origin: head.origin,
        host: head.host,
        headers: head.headers,
        body,
    })
}

fn find_header_end(buffer: &[u8]) -> Option<usize> {
    buffer.windows(4).position(|window| window == b"\r\n\r\n")
}

fn parse_head(text: &str) -> Result<Head, (u16, String)> {
    let mut lines = text.split("\r\n");
    let request_line = lines.next().unwrap_or_default();
    let mut parts = request_line.split_whitespace();
    let method = parts
        .next()
        .ok_or_else(|| (400, crate::copy::lan_sync::MISSING_METHOD.to_string()))?
        .to_string();
    let target = parts
        .next()
        .ok_or_else(|| (400, crate::copy::lan_sync::MISSING_PATH.to_string()))?;
    let version = parts.next().unwrap_or_default();
    if !version.starts_with("HTTP/") {
        return Err((400, crate::copy::lan_sync::NOT_HTTP.to_string()));
    }
    if !matches!(method.as_str(), "GET" | "POST" | "OPTIONS") {
        return Err((405, crate::copy::lan_sync::UNSUPPORTED_METHOD.to_string()));
    }
    let (path, query) = match target.split_once('?') {
        Some((path, query)) => (path, query),
        None => (target, ""),
    };
    if !path.starts_with('/') {
        return Err((400, crate::copy::lan_sync::BAD_PATH.to_string()));
    }
    let mut authorization = None;
    let mut origin = None;
    let mut host = None;
    let mut headers = HashMap::new();
    let mut content_length = 0usize;
    for line in lines {
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        let name = name.trim();
        let value = value.trim();
        if name.eq_ignore_ascii_case("authorization") {
            authorization = Some(value.to_string());
        } else if name.eq_ignore_ascii_case("origin") {
            origin = Some(value.to_string());
        } else if name.eq_ignore_ascii_case("host") {
            host = Some(value.to_string());
        } else if name.eq_ignore_ascii_case("content-length") {
            let parsed: usize = value
                .parse()
                .map_err(|_| (400, crate::copy::lan_sync::BAD_CONTENT_LENGTH.to_string()))?;
            if parsed > MAX_BODY_BYTES {
                return Err((413, crate::copy::lan_sync::BODY_TOO_LARGE.to_string()));
            }
            content_length = parsed;
        } else if name.to_ascii_lowercase().starts_with("mcp-") {
            headers.insert(name.to_ascii_lowercase(), value.to_string());
        }
    }
    Ok(Head {
        method,
        path: path.to_string(),
        query: query.to_string(),
        authorization,
        origin,
        host,
        headers,
        content_length,
    })
}

fn error_body(code: &str, message: &str) -> String {
    serde_json::json!({ "error": { "code": code, "message": message } }).to_string()
}

fn code_for(status: u16) -> &'static str {
    match status {
        403 => "forbidden",
        404 => "not_found",
        405 => "method_not_allowed",
        413 => "payload_too_large",
        431 => "bad_request",
        503 => "busy",
        504 => "timeout",
        _ => "bad_request",
    }
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        202 => "Accepted",
        204 => "No Content",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        409 => "Conflict",
        413 => "Payload Too Large",
        431 => "Request Header Fields Too Large",
        500 => "Internal Server Error",
        503 => "Service Unavailable",
        504 => "Gateway Timeout",
        _ => "OK",
    }
}

fn write_json(stream: &mut TcpStream, status: u16, body: &str) {
    let head = format!(
        "HTTP/1.1 {status} {}\r\n{}Content-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        reason(status),
        common_headers(),
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body.as_bytes());
    let _ = stream.flush();
}

/// 不再给 CORS 许可：浏览器网页不是本服务的客户端。
/// 公共响应头：不缓存。不发 CORS 头，浏览器跨源请求一律被拒。
fn common_headers() -> &'static str {
    "Cache-Control: no-store\r\n"
}

/// 只接受局域网来源：私网、链路本地与环回。
fn is_lan_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_lan_ipv4(v4),
        IpAddr::V6(v6) => v6.is_loopback(),
    }
}

pub(crate) fn is_lan_ipv4(ip: Ipv4Addr) -> bool {
    if ip.is_loopback() || ip.is_private() || ip.is_link_local() {
        return true;
    }
    let octets = ip.octets();
    // 100.64.0.0/10（运营商级 NAT）：手机热点与部分校园网会出现
    octets[0] == 100 && (64..=127).contains(&octets[1])
}

/// 找本机局域网 IPv4：借 UDP `connect` 让系统选路（不真正发包），再校验是私网地址。
///
/// 只在网卡枚举失败时兜底；优先用 `lan_network` 的候选排序。
pub(crate) fn probe_lan_ipv4() -> Option<Ipv4Addr> {
    for target in ["192.168.255.255:9", "10.255.255.255:9", "8.8.8.8:80"] {
        let Ok(socket) = UdpSocket::bind("0.0.0.0:0") else {
            continue;
        };
        if socket.connect(target).is_err() {
            continue;
        }
        if let Ok(local) = socket.local_addr() {
            if let IpAddr::V4(v4) = local.ip() {
                if is_lan_ipv4(v4) && !v4.is_loopback() {
                    return Some(v4);
                }
            }
        }
    }
    None
}

/// 校验调用方指定的监听地址；空串按「自动选择」处理。
fn parse_listen_host(raw: Option<&str>) -> Result<Option<Ipv4Addr>, String> {
    let Some(text) = raw.map(str::trim).filter(|text| !text.is_empty()) else {
        return Ok(None);
    };
    let address: Ipv4Addr = text
        .parse()
        .map_err(|_| crate::copy::lan_sync::host_not_ipv4(text))?;
    if address.is_unspecified() || !is_lan_ipv4(address) {
        return Err(crate::copy::lan_sync::HOST_NOT_LAN.to_string());
    }
    Ok(Some(address))
}

/// 自动选择：候选排序第一条局域网地址，失败时退回路由探测。
pub(crate) fn auto_lan_ipv4() -> Option<Ipv4Addr> {
    crate::lan_network::default_network(&crate::lan_network::list_networks())
        .and_then(|network| network.address.parse().ok())
        .or_else(probe_lan_ipv4)
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

/// 进程内唯一的服务实例；配对状态在 TS，不在这里。
static LAN_SYNC: Mutex<Option<LanSyncServer>> = Mutex::new(None);

fn lock_server() -> std::sync::MutexGuard<'static, Option<LanSyncServer>> {
    LAN_SYNC.lock().unwrap_or_else(|error| error.into_inner())
}

/// 开启配对服务（幂等）：返回选中网卡地址与系统分配的端口。
///
/// `host` 是用户在「切换网络」里选中的本机地址；缺省时自动选首选局域网。
/// `device_id` 是本机稳定设备 id，原样进 UDP 广播（非法值由发现层丢弃字段）。
/// socket 始终绑定通配地址，`host` 决定对外广播与展示的地址：
/// 已在监听且地址相同直接返回；地址不同则先停旧监听再按新地址重启。
#[tauri::command]
pub fn lan_sync_start(
    host: Option<String>,
    device_id: Option<String>,
) -> Result<LanSyncListen, String> {
    let requested = parse_listen_host(host.as_deref())?;
    let mut guard = lock_server();
    if let Some(server) = guard.as_ref() {
        if requested.is_none() || requested == server.advertise_ip() {
            return Ok(server.listen_info());
        }
        if let Some(previous) = guard.take() {
            crate::lan_discovery::stop_local();
            previous.stop();
        }
    }
    let bind = match requested {
        Some(address) => address,
        None => auto_lan_ipv4()
            .ok_or_else(|| crate::copy::lan_sync::NO_LAN_ADDRESS.to_string())?,
    };
    let server = LanSyncServer::start_on(bind)?;
    let info = server.listen_info();
    // 二期发现：广播目标用选中地址所属网段的广播地址（Rust 侧按子网掩码计算）
    let directed_broadcast = crate::lan_network::netmask_for(bind)
        .and_then(|netmask| crate::lan_network::broadcast_address(bind, netmask));
    let device_name = crate::lan_discovery::device_name();
    if let Err(error) = crate::lan_discovery::start_local(
        &info.host,
        info.port,
        &device_name,
        device_id.as_deref(),
        directed_broadcast,
    ) {
        crate::log_warn("sync", format!("局域网发现广播启动失败 error={error}"));
    }
    crate::log_info(
        "sync",
        format!(
            "局域网同步已开启 addr={}:{} broadcast={:?}",
            info.host, info.port, directed_broadcast
        ),
    );
    *guard = Some(server);
    Ok(info)
}

/// 停止配对服务并让内存里的令牌随 TS 状态一起失效。
#[tauri::command]
pub fn lan_sync_stop() {
    crate::lan_discovery::stop_local();
    let server = lock_server().take();
    if let Some(server) = server {
        server.stop();
        crate::log_info("sync", "局域网同步已停止");
    }
}

/// 取一条待处理请求；没有返回 null。
#[tauri::command]
pub fn lan_sync_poll() -> Option<LanSyncRequest> {
    let guard = lock_server();
    guard.as_ref().and_then(|server| server.poll())
}

/// 回写处理结果；原生层只负责写出 HTTP 响应。
#[tauri::command]
pub fn lan_sync_respond(id: u64, status: u16, body: String) -> Result<(), String> {
    let guard = lock_server();
    let server = guard
        .as_ref()
        .ok_or_else(|| "局域网同步服务没有开启".to_string())?;
    server.respond(id, status, body)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lan_ipv4_ranges() {
        assert!(is_lan_ipv4(Ipv4Addr::new(192, 168, 1, 5)));
        assert!(is_lan_ipv4(Ipv4Addr::new(10, 2, 3, 4)));
        assert!(is_lan_ipv4(Ipv4Addr::new(172, 16, 0, 1)));
        assert!(is_lan_ipv4(Ipv4Addr::new(172, 31, 255, 254)));
        assert!(!is_lan_ipv4(Ipv4Addr::new(172, 32, 0, 1)));
        assert!(is_lan_ipv4(Ipv4Addr::new(169, 254, 1, 1)));
        assert!(is_lan_ipv4(Ipv4Addr::new(127, 0, 0, 1)));
        assert!(is_lan_ipv4(Ipv4Addr::new(100, 100, 1, 1)));
        assert!(!is_lan_ipv4(Ipv4Addr::new(8, 8, 8, 8)));
        assert!(!is_lan_ip(IP_PUBLIC));
        assert!(is_lan_ip(IP_LOCAL));
    }

    const IP_PUBLIC: IpAddr = IpAddr::V4(Ipv4Addr::new(203, 0, 113, 9));
    const IP_LOCAL: IpAddr = IpAddr::V4(Ipv4Addr::new(192, 168, 1, 2));

    #[test]
    fn listen_host_validation() {
        assert_eq!(parse_listen_host(None).expect("缺省应允许"), None);
        assert_eq!(parse_listen_host(Some("  ")).expect("空串按自动"), None);
        assert_eq!(
            parse_listen_host(Some("192.168.1.23")).expect("局域网应允许"),
            Some(Ipv4Addr::new(192, 168, 1, 23))
        );
        assert_eq!(
            parse_listen_host(Some("100.100.1.1")).expect("100.64/10 应允许"),
            Some(Ipv4Addr::new(100, 100, 1, 1))
        );
        assert!(parse_listen_host(Some("8.8.8.8")).is_err());
        assert!(parse_listen_host(Some("0.0.0.0")).is_err());
        assert!(parse_listen_host(Some("::1")).is_err());
        assert!(parse_listen_host(Some("not-an-ip")).is_err());
    }

    #[test]
    fn head_parsing_extracts_query_and_auth() {
        let head = parse_head(
            "GET /export?scope=timetable,events HTTP/1.1\r\nHost: lan\r\nAuthorization: Bearer abc",
        )
        .expect("应能解析");
        assert_eq!(head.method, "GET");
        assert_eq!(head.path, "/export");
        assert_eq!(head.query, "scope=timetable,events");
        assert_eq!(head.authorization.as_deref(), Some("Bearer abc"));
        assert_eq!(head.content_length, 0);
    }

    #[test]
    fn head_parsing_rejects_bad_requests() {
        assert_eq!(
            parse_head("PUT /pair HTTP/1.1\r\nContent-Length: 2").unwrap_err().0,
            405
        );
        assert_eq!(
            parse_head("GET /export").unwrap_err().0,
            400
        );
        let oversized = format!("POST /import HTTP/1.1\r\nContent-Length: {}", MAX_BODY_BYTES + 1);
        assert_eq!(parse_head(&oversized).unwrap_err().0, 413);
        assert_eq!(
            parse_head("POST /import HTTP/1.1\r\nContent-Length: abc").unwrap_err().0,
            400
        );
    }

    #[test]
    fn endpoint_allowlist() {
        assert!(matches!(endpoint("GET", "/ping"), Endpoint::Match));
        assert!(matches!(endpoint("POST", "/pair"), Endpoint::Match));
        assert!(matches!(endpoint("POST", "/pair/refresh"), Endpoint::Match));
        assert!(matches!(endpoint("POST", "/pair/revoke"), Endpoint::Match));
        assert!(matches!(endpoint("GET", "/export"), Endpoint::Match));
        assert!(matches!(endpoint("POST", "/import"), Endpoint::Match));
        assert!(matches!(endpoint("POST", "/ping"), Endpoint::MethodNotAllowed));
        assert!(matches!(endpoint("GET", "/pair"), Endpoint::MethodNotAllowed));
        assert!(matches!(endpoint("GET", "/pair/refresh"), Endpoint::MethodNotAllowed));
        assert!(matches!(endpoint("GET", "/pair/revoke"), Endpoint::MethodNotAllowed));
        assert!(matches!(endpoint("POST", "/export"), Endpoint::MethodNotAllowed));
        assert!(matches!(endpoint("GET", "/health"), Endpoint::Unknown));
    }

    fn wait_for_request(server: &LanSyncServer) -> LanSyncRequest {
        for _ in 0..200 {
            if let Some(request) = server.poll() {
                return request;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("请求没有进入队列");
    }

    fn send(address: &str, raw: &[u8]) -> String {
        let mut stream = TcpStream::connect(address).expect("应能连上本机监听");
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .expect("应能设置读超时");
        stream.write_all(raw).expect("应能写出请求");
        let mut response = String::new();
        stream.read_to_string(&mut response).expect("应能读到响应");
        response
    }

    #[test]
    fn pair_roundtrip_over_loopback() {
        let server = LanSyncServer::start_on(Ipv4Addr::LOCALHOST).expect("应能监听环回地址");
        assert!(server.listen_info().listening, "bind 成功后必须报告 listening=true");
        let address = server.address();
        let client = std::thread::spawn(move || {
            let raw = format!(
                "POST /pair HTTP/1.1\r\nHost: {address}\r\nContent-Type: application/json\r\nContent-Length: 17\r\n\r\n{{\"code\":\"123456\"}}"
            );
            send(&address, raw.as_bytes())
        });
        let request = wait_for_request(&server);
        assert_eq!(request.method, "POST");
        assert_eq!(request.path, "/pair");
        assert_eq!(request.body, "{\"code\":\"123456\"}");
        assert_eq!(request.authorization, None);
        server
            .respond(request.id, 200, "{\"token\":\"abc\"}".to_string())
            .expect("应能回写");
        let response = client.join().expect("客户端线程应结束");
        assert!(response.starts_with("HTTP/1.1 200 OK"), "{response}");
        assert!(response.contains("{\"token\":\"abc\"}"), "{response}");
        assert!(!response.contains("Access-Control-Allow-Origin"), "不再给浏览器跨域许可：{response}");
        server.stop();
    }

    /// 手机端常把请求头和请求体分两个包发出，中间隔几百毫秒。
    #[test]
    fn body_in_later_packet_is_read() {
        let server = LanSyncServer::start_on(Ipv4Addr::LOCALHOST).expect("应能监听环回地址");
        let address = server.address();
        let client = std::thread::spawn(move || {
            let mut stream = TcpStream::connect(&address).expect("应能连上本机监听");
            stream.set_read_timeout(Some(Duration::from_secs(5))).expect("应能设置读超时");
            let head = format!("POST /import HTTP/1.1\r\nHost: {address}\r\nContent-Length: 11\r\n\r\n");
            for part in [head.as_str(), "{\"a\":", "\"课\"}"] {
                stream.write_all(part.as_bytes()).expect("应能写出请求");
                stream.flush().unwrap();
                std::thread::sleep(Duration::from_millis(300));
            }
            let mut response = String::new();
            stream.read_to_string(&mut response).expect("应能读到响应");
            response
        });
        let request = wait_for_request(&server);
        assert_eq!(request.path, "/import");
        assert_eq!(request.body, "{\"a\":\"课\"}");
        server.respond(request.id, 200, "{}".to_string()).expect("应能回写");
        let response = client.join().expect("客户端线程应结束");
        assert!(response.starts_with("HTTP/1.1 200 OK"), "{response}");
        server.stop();
    }

    #[test]
    fn options_and_unknown_path_are_answered_without_ts() {
        let server = LanSyncServer::start_on(Ipv4Addr::LOCALHOST).expect("应能监听环回地址");
        let address = server.address();
        // 浏览器预检带 Origin：直接拒绝
        let options = send(
            &address,
            format!("OPTIONS /export HTTP/1.1\r\nHost: {address}\r\nOrigin: http://evil.example\r\nAccess-Control-Request-Method: GET\r\n\r\n").as_bytes(),
        );
        assert!(options.starts_with("HTTP/1.1 403"), "{options}");
        let missing = send(&address, format!("GET /nope HTTP/1.1\r\nHost: {address}\r\n\r\n").as_bytes());
        assert!(missing.starts_with("HTTP/1.1 404"), "{missing}");
        assert!(missing.contains("\"not_found\""), "{missing}");
        assert!(server.poll().is_none(), "这些请求不应进入 TS 队列");
        server.stop();
    }

    #[test]
    fn respond_unknown_id_is_an_error() {
        let server = LanSyncServer::start_on(Ipv4Addr::LOCALHOST).expect("应能监听环回地址");
        assert!(server.respond(42, 200, "{}".to_string()).is_err());
        assert!(server.respond(1, 99, "{}".to_string()).is_err());
        server.stop();
    }

    #[test]
    fn browser_and_rebinding_requests_are_rejected() {
        let server = LanSyncServer::start_on(Ipv4Addr::LOCALHOST).expect("应能监听环回地址");
        let address = server.address();
        let port = address.rsplit_once(':').unwrap().1.to_string();
        for raw in [
            format!("GET /ping HTTP/1.1\r\nHost: {address}\r\nOrigin: http://192.168.1.9\r\n\r\n"),
            format!("GET /ping HTTP/1.1\r\nHost: rebind.example:{port}\r\n\r\n"),
            format!("GET /ping HTTP/1.1\r\nHost: 127.0.0.1:1\r\n\r\n"),
            "GET /ping HTTP/1.1\r\n\r\n".to_string(),
        ] {
            let response = send(&address, raw.as_bytes());
            assert!(response.starts_with("HTTP/1.1 403"), "{raw:?} → {response}");
        }
        assert!(server.poll().is_none(), "被拒请求不进 TS 队列");
        server.stop();
    }

    #[test]
    fn pair_failures_from_one_address_are_throttled() {
        let shared = Shared::new(Gate::Sync);
        let ip: IpAddr = Ipv4Addr::new(192, 168, 1, 9).into();
        for _ in 0..PAIR_FAILURE_LIMIT {
            assert!(!shared.pair_blocked(ip, 1_000));
            shared.record_pair_failure(ip, 1_000);
        }
        assert!(shared.pair_blocked(ip, 2_000));
        assert!(!shared.pair_blocked(ip, 1_000 + PAIR_FAILURE_WINDOW_MS + 1), "窗口过后解除");
    }

    // ---- 外部 AI 访问的准入 ----

    const MCP_TOKEN: &str = "0123456789abcdef0123456789abcdef";

    fn mcp_gate(lan: bool) -> (Gate, Arc<std::sync::atomic::AtomicUsize>) {
        let notified = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let counter = notified.clone();
        let on_request = Arc::new(move || {
            counter.fetch_add(1, Ordering::SeqCst);
        });
        (Gate::Mcp(McpGate { token: MCP_TOKEN.to_string(), lan, on_request }), notified)
    }

    fn mcp_server() -> (LanSyncServer, Arc<std::sync::atomic::AtomicUsize>) {
        let (gate, notified) = mcp_gate(false);
        let server = LanSyncServer::listen(Ipv4Addr::LOCALHOST, 0, Ipv4Addr::LOCALHOST, gate).expect("应能监听环回地址");
        (server, notified)
    }

    fn mcp_post(host: &str, extra: &str) -> String {
        format!("POST /mcp HTTP/1.1\r\nHost: {host}\r\n{extra}Content-Length: 2\r\n\r\n{{}}")
    }

    #[test]
    fn mcp_gate_accepts_lan_only_when_enabled() {
        let (local, _) = mcp_gate(false);
        let (lan, _) = mcp_gate(true);
        let loopback: IpAddr = Ipv4Addr::LOCALHOST.into();
        assert!(local.accepts(loopback) && lan.accepts(loopback));
        assert!(!local.accepts(IP_LOCAL), "没开局域网时只接受本机");
        assert!(lan.accepts(IP_LOCAL));
        assert!(!local.accepts(IP_PUBLIC) && !lan.accepts(IP_PUBLIC));
        assert_eq!(local.timeout(), Duration::from_secs(28));
        assert_eq!(Gate::Sync.timeout(), RESPONSE_TIMEOUT);
    }

    #[test]
    fn mcp_gate_only_allows_post_mcp() {
        let (gate, _) = mcp_gate(false);
        assert!(matches!(gate.endpoint("POST", "/mcp"), Endpoint::Match));
        assert!(matches!(gate.endpoint("GET", "/mcp"), Endpoint::MethodNotAllowed));
        for path in ["/", "/mcp/", "/ping", "/export", "/import", "/pair"] {
            assert!(matches!(gate.endpoint("POST", path), Endpoint::Unknown), "{path}");
        }
        assert!(matches!(Gate::Sync.endpoint("POST", "/mcp"), Endpoint::Unknown));
    }

    #[test]
    fn bearer_must_match_exactly() {
        let good = format!("Bearer {MCP_TOKEN}");
        assert!(bearer_matches(Some(&good), MCP_TOKEN));
        assert!(bearer_matches(Some(&format!("bearer  {MCP_TOKEN} ")), MCP_TOKEN));
        let upper = format!("Bearer {}", MCP_TOKEN.to_uppercase());
        let longer = format!("{good}0");
        for bad in ["", "Bearer", "Bearer ", MCP_TOKEN, "Basic abc", &good[..good.len() - 1], &longer, &upper] {
            assert!(!bearer_matches(Some(bad), MCP_TOKEN), "{bad:?}");
        }
        assert!(!bearer_matches(None, MCP_TOKEN));
        assert!(!bearer_matches(Some("Bearer "), ""), "没有令牌时一律不放行");
    }

    #[test]
    fn mcp_roundtrip_forwards_mcp_headers_without_token() {
        let (server, notified) = mcp_server();
        let address = server.address();
        let port = address.rsplit_once(':').unwrap().1.to_string();
        for host in [address.clone(), format!("localhost:{port}"), format!("LOCALHOST:{port}")] {
            let before = notified.load(Ordering::SeqCst);
            let raw = mcp_post(
                &host,
                &format!("Authorization: Bearer {MCP_TOKEN}\r\nMCP-Protocol-Version: 2026-07-28\r\nMcp-Method: tools/call\r\nMcp-Name: Search\r\nX-Other: 1\r\n"),
            );
            let target = address.clone();
            let client = std::thread::spawn(move || send(&target, raw.as_bytes()));
            let request = wait_for_request(&server);
            assert_eq!((request.method.as_str(), request.path.as_str(), request.body.as_str()), ("POST", "/mcp", "{}"));
            assert_eq!(request.authorization, None);
            let expected = [("mcp-protocol-version", "2026-07-28"), ("mcp-method", "tools/call"), ("mcp-name", "Search")];
            assert_eq!(request.headers, expected.map(|(name, value)| (name.to_string(), value.to_string())).into());
            assert!(!serde_json::to_string(&request).unwrap().contains(MCP_TOKEN), "令牌不往外传");
            server.respond(request.id, 202, String::new()).expect("应能回写");
            let response = client.join().expect("客户端线程应结束");
            assert!(response.starts_with("HTTP/1.1 202 Accepted"), "{response}");
            assert_eq!(notified.load(Ordering::SeqCst), before + 1, "每条请求通知一次");
        }
        server.stop();
    }

    #[test]
    fn mcp_rejects_before_queueing() {
        let (server, notified) = mcp_server();
        let address = server.address();
        let port = address.rsplit_once(':').unwrap().1.to_string();
        let auth = format!("Authorization: Bearer {MCP_TOKEN}\r\n");
        let cases = [
            (401, mcp_post(&address, "")),
            (401, mcp_post(&address, "Authorization: Bearer wrong\r\n")),
            (403, mcp_post(&address, &format!("{auth}Origin: http://localhost\r\n"))),
            (403, mcp_post(&format!("rebind.example:{port}"), &auth)),
            (403, mcp_post("localhost:1", &auth)),
            (403, mcp_post("localhost", &auth)),
            (404, mcp_post(&address, &auth).replace("/mcp", "/export")),
            (405, format!("GET /mcp HTTP/1.1\r\nHost: {address}\r\n{auth}\r\n")),
            (405, format!("DELETE /mcp HTTP/1.1\r\nHost: {address}\r\n{auth}\r\n")),
        ];
        for (status, raw) in cases {
            let response = send(&address, raw.as_bytes());
            assert!(response.starts_with(&format!("HTTP/1.1 {status} ")), "{raw:?} → {response}");
            assert!(!response.contains("Access-Control-Allow-Origin"), "{response}");
        }
        assert!(server.poll().is_none(), "被拒请求不进队列");
        assert_eq!(notified.load(Ordering::SeqCst), 0);
        server.stop();
    }

    #[test]
    fn sync_gate_rejects_localhost_name() {
        let server = LanSyncServer::start_on(Ipv4Addr::LOCALHOST).expect("应能监听环回地址");
        let address = server.address();
        let port = address.rsplit_once(':').unwrap().1.to_string();
        let response = send(&address, format!("GET /ping HTTP/1.1\r\nHost: localhost:{port}\r\n\r\n").as_bytes());
        assert!(response.starts_with("HTTP/1.1 403"), "{response}");
        server.stop();
    }
}
