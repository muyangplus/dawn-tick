//! MCP 本机程序：启动用户在设置里填写的程序，按行收发 JSON-RPC。
//!
//! 边界：
//! - 不经 shell：程序与参数分开传，`.cmd` / `.bat` 的转义由标准库处理；
//! - 晓刻以管理员身份运行时拒绝启动，避免把提升后的权限带给第三方程序；
//! - Windows 上进程放进作业对象，停用或晓刻退出时连同子进程一起结束；
//! - 参数、环境变量与收发内容都不进日志；协议语义在 `packages/core/src/ai/mcp.ts`。

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

/// 同时运行的程序数上限。
const MAX_SESSIONS: usize = 8;
/// 单行上限：与 core 的 `MCP_RESPONSE_LIMIT` 同量级，超出视为程序异常。
const MAX_LINE_BYTES: u64 = 16 * 1024 * 1024;
/// 退出原因里带上的 stderr 尾部长度。
const STDERR_TAIL_CHARS: usize = 400;
/// 单次等待上限，避免调用方长时间占住线程。
const MAX_TIMEOUT_MS: u64 = 120_000;

#[derive(Default)]
struct Inbox {
    waiting: HashSet<i64>,
    responses: HashMap<i64, String>,
    stderr: String,
    closed: bool,
}

struct Session {
    stdin: Mutex<ChildStdin>,
    child: Mutex<Child>,
    inbox: Mutex<Inbox>,
    arrived: Condvar,
    #[cfg(windows)]
    _job: Option<job::Job>,
}

static SESSIONS: Mutex<Option<HashMap<u32, Arc<Session>>>> = Mutex::new(None);
static NEXT_ID: AtomicU32 = AtomicU32::new(1);

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Session {
    fn write_line(&self, line: &str) -> Result<(), String> {
        let mut stdin = lock(&self.stdin);
        stdin
            .write_all(line.as_bytes())
            .and_then(|_| stdin.write_all(b"\n"))
            .and_then(|_| stdin.flush())
            .map_err(crate::copy::mcp::write_failed)
    }

    fn close(&self) {
        lock(&self.inbox).closed = true;
        self.arrived.notify_all();
    }

    fn exit_reason(&self) -> String {
        // stderr 由另一个线程读，进程刚退出时稍等它读完
        std::thread::sleep(Duration::from_millis(100));
        crate::copy::mcp::exited(lock(&self.inbox).stderr.trim())
    }

    /// 处理程序发来的一行：等待中的响应留下，程序反向发来的请求当场回绝，其余丢弃。
    fn receive(&self, line: String) {
        let Ok(message) = serde_json::from_str::<serde_json::Value>(&line) else {
            return;
        };
        let Some(id) = message.get("id").filter(|id| !id.is_null()) else {
            return;
        };
        if let Some(method) = message.get("method") {
            let reply = if method == "ping" {
                serde_json::json!({ "jsonrpc": "2.0", "id": id, "result": {} })
            } else {
                serde_json::json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": "Method not found" } })
            };
            let _ = self.write_line(&reply.to_string());
            return;
        }
        if let Some(id) = id.as_i64() {
            let mut inbox = lock(&self.inbox);
            if inbox.waiting.contains(&id) {
                inbox.responses.insert(id, line);
                self.arrived.notify_all();
            }
        }
    }

    fn request(&self, line: &str, id: i64, timeout: Duration) -> Result<String, String> {
        lock(&self.inbox).waiting.insert(id);
        let result = self.write_line(line).and_then(|_| self.wait(id, timeout));
        let closed = {
            let mut inbox = lock(&self.inbox);
            inbox.waiting.remove(&id);
            inbox.responses.remove(&id);
            inbox.closed
        };
        match result {
            Err(_) if closed => Err(self.exit_reason()),
            other => other,
        }
    }

    fn wait(&self, id: i64, timeout: Duration) -> Result<String, String> {
        let deadline = Instant::now() + timeout;
        let mut inbox = lock(&self.inbox);
        loop {
            if let Some(line) = inbox.responses.remove(&id) {
                return Ok(line);
            }
            if inbox.closed {
                return Err(crate::copy::mcp::NOT_RUNNING.to_string());
            }
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err(crate::copy::mcp::NO_RESPONSE.to_string());
            }
            inbox = self
                .arrived
                .wait_timeout(inbox, left)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
    }

    fn kill(&self) {
        #[cfg(windows)]
        if let Some(job) = &self._job {
            job.terminate();
        }
        let mut child = lock(&self.child);
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn read_stdout(session: &Session, stdout: impl Read) {
    let mut reader = BufReader::new(stdout);
    loop {
        let mut bytes = Vec::new();
        match reader.by_ref().take(MAX_LINE_BYTES).read_until(b'\n', &mut bytes) {
            Ok(0) | Err(_) => break,
            Ok(_) if bytes.last() != Some(&b'\n') && bytes.len() as u64 == MAX_LINE_BYTES => break,
            Ok(_) => {
                if let Ok(line) = String::from_utf8(bytes) {
                    session.receive(line.trim().to_string());
                }
            }
        }
    }
    session.close();
}

fn read_stderr(session: &Session, mut stderr: impl Read) {
    let mut buffer = [0u8; 2048];
    while let Ok(read) = stderr.read(&mut buffer) {
        if read == 0 {
            break;
        }
        let mut inbox = lock(&session.inbox);
        inbox.stderr.push_str(&String::from_utf8_lossy(&buffer[..read]));
        let excess = inbox.stderr.chars().count().saturating_sub(STDERR_TAIL_CHARS);
        if excess > 0 {
            inbox.stderr = inbox.stderr.chars().skip(excess).collect();
        }
    }
}

/// 在给定目录里按扩展名找程序；`npx` 这类入口在 Windows 上其实是 `npx.cmd`。
fn find_in_dirs(program: &str, dirs: impl Iterator<Item = PathBuf>, extensions: &[&str]) -> Option<PathBuf> {
    dirs.filter(|dir| dir.is_absolute()).find_map(|dir| {
        extensions
            .iter()
            .map(|extension| dir.join(format!("{program}{extension}")))
            .find(|candidate| candidate.is_file())
    })
}

/// 解析程序：绝对路径直接用，纯名字只在 PATH 里找；相对路径不接受（含当前目录）。
fn resolve_program(program: &str) -> Result<PathBuf, String> {
    let program = program.trim().trim_matches('"');
    if program.is_empty() {
        return Err(crate::copy::mcp::PROGRAM_MISSING.to_string());
    }
    let not_found = || crate::copy::mcp::program_not_found(program);
    let path = Path::new(program);
    if path.is_absolute() {
        return if path.is_file() { Ok(path.to_path_buf()) } else { Err(not_found()) };
    }
    if program.contains(['/', '\\', ':']) {
        return Err(not_found());
    }
    let extensions: &[&str] = if !cfg!(windows) || path.extension().is_some() {
        &[""]
    } else {
        &[".exe", ".cmd", ".bat"]
    };
    let paths = std::env::var_os("PATH").unwrap_or_default();
    find_in_dirs(program, std::env::split_paths(&paths), extensions).ok_or_else(not_found)
}

fn start(program: &str, args: &[String], env: &HashMap<String, String>) -> Result<u32, String> {
    let program = resolve_program(program)?;
    // 先占住注册表再启动：并发启动也不会超过上限
    let mut guard = lock(&SESSIONS);
    let sessions = guard.get_or_insert_with(HashMap::new);
    sessions.retain(|_, session| !lock(&session.inbox).closed);
    if sessions.len() >= MAX_SESSIONS {
        return Err(crate::copy::mcp::TOO_MANY.to_string());
    }

    let mut command = Command::new(program);
    command
        .args(args)
        .envs(env)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // 不停在晓刻的安装目录：占住目录会妨碍更新
    if let Some(home) = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
        if Path::new(&home).is_dir() {
            command.current_dir(home);
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command.spawn().map_err(crate::copy::mcp::start_failed)?;
    #[cfg(windows)]
    let job = job::Job::assign(&child);
    let (Some(stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
        let _ = child.kill();
        return Err(crate::copy::mcp::NOT_RUNNING.to_string());
    };
    let session = Arc::new(Session {
        stdin: Mutex::new(stdin),
        child: Mutex::new(child),
        inbox: Mutex::new(Inbox::default()),
        arrived: Condvar::new(),
        #[cfg(windows)]
        _job: job,
    });
    let out = Arc::clone(&session);
    std::thread::spawn(move || {
        read_stdout(&out, stdout);
        // 关了输出就不再可用：收掉进程，不留僵尸
        out.kill();
    });
    let err = Arc::clone(&session);
    std::thread::spawn(move || read_stderr(&err, stderr));

    let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    sessions.insert(id, session);
    Ok(id)
}

fn send(session: u32, line: &str, id: Option<i64>, timeout_ms: u64) -> Result<Option<String>, String> {
    if line.contains(['\n', '\r']) {
        return Err(crate::copy::mcp::BAD_LINE.to_string());
    }
    let found = lock(&SESSIONS).as_ref().and_then(|sessions| sessions.get(&session).cloned());
    let Some(session) = found else {
        return Err(crate::copy::mcp::NOT_RUNNING.to_string());
    };
    match id {
        Some(id) => session
            .request(line, id, Duration::from_millis(timeout_ms.min(MAX_TIMEOUT_MS)))
            .map(Some),
        None => session.write_line(line).map(|_| None),
    }
}

fn stop(session: u32) {
    let removed = lock(&SESSIONS).as_mut().and_then(|sessions| sessions.remove(&session));
    if let Some(session) = removed {
        session.close();
        session.kill();
    }
}

/// 结束全部程序：页面重新载入后旧会话编号已丢失，没人再用也没人停。
pub(crate) fn stop_all() {
    let sessions = lock(&SESSIONS).take().unwrap_or_default();
    for session in sessions.into_values() {
        session.close();
        session.kill();
    }
}

async fn blocking<T: Send + 'static>(task: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(crate::copy::mcp::start_failed)?
}

/// 启动本机程序，返回会话编号。
#[tauri::command]
pub async fn mcp_stdio_start(program: String, args: Vec<String>, env: HashMap<String, String>) -> Result<u32, String> {
    blocking(move || {
        #[cfg(windows)]
        if crate::is_elevated() {
            return Err(crate::copy::mcp::ELEVATED.to_string());
        }
        let result = start(&program, &args, &env);
        match &result {
            Ok(id) => crate::log_info("app", format!("MCP 本机程序已启动 session={id}")),
            Err(_) => crate::log_warn("app", "MCP 本机程序启动失败"),
        }
        result
    })
    .await
}

/// 写一行；带 `id` 时等到同 id 的响应再返回。
#[tauri::command]
pub async fn mcp_stdio_send(session: u32, line: String, id: Option<i64>, timeout_ms: u64) -> Result<Option<String>, String> {
    blocking(move || send(session, &line, id, timeout_ms)).await
}

/// 结束程序；已经结束的会话静默忽略。
#[tauri::command]
pub async fn mcp_stdio_stop(session: u32) -> Result<(), String> {
    blocking(move || {
        stop(session);
        Ok(())
    })
    .await
}

#[cfg(windows)]
mod job {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
        TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    /// 句柄关闭（含晓刻崩溃退出）时系统结束作业里的全部进程。
    pub struct Job(HANDLE);

    impl Job {
        pub fn assign(child: &std::process::Child) -> Option<Self> {
            unsafe {
                let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if handle == 0 {
                    return None;
                }
                let job = Job(handle);
                let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let ok = SetInformationJobObject(
                    handle,
                    JobObjectExtendedLimitInformation,
                    &limits as *const _ as *const _,
                    std::mem::size_of_val(&limits) as u32,
                );
                if ok == 0 || AssignProcessToJobObject(handle, child.as_raw_handle() as HANDLE) == 0 {
                    crate::log_warn("app", "MCP 本机程序未能放进作业对象，退出时只结束主进程");
                    return None;
                }
                Some(job)
            }
        }

        pub fn terminate(&self) {
            unsafe {
                TerminateJobObject(self.0, 1);
            }
        }
    }

    impl Drop for Job {
        fn drop(&mut self) {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 临时目录：用例结束时删掉。
    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("dawntick-mcp-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        fn file(&self, name: &str) -> PathBuf {
            let path = self.0.join(name);
            std::fs::write(&path, "").unwrap();
            path
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn resolve_program_rejects_relative_paths() {
        for program in ["./sh", "../sh", "bin/sh", "bin\\sh", "C:sh.exe", ".\\sh.exe"] {
            assert_eq!(resolve_program(program), Err(crate::copy::mcp::program_not_found(program)), "{program}");
        }
        for program in ["", "  ", "\"\""] {
            assert_eq!(resolve_program(program), Err(crate::copy::mcp::PROGRAM_MISSING.to_string()));
        }
        assert!(resolve_program("dawntick-no-such-program").is_err());
    }

    #[test]
    fn resolve_program_accepts_absolute_file_only() {
        let dir = TempDir::new("resolve");
        let file = dir.file("tool.exe");
        let quoted = format!(" \"{}\" ", file.display());
        assert_eq!(resolve_program(&quoted), Ok(file));
        assert!(resolve_program(&dir.0.display().to_string()).is_err());
        assert!(resolve_program(&dir.0.join("none.exe").display().to_string()).is_err());
    }

    #[test]
    fn find_in_dirs_follows_dir_then_extension_order() {
        let first = TempDir::new("find-a");
        let second = TempDir::new("find-b");
        let cmd = first.file("npx.cmd");
        // 不带扩展名的同名脚本在 Windows 上启动不了，不能选中
        first.file("npx");
        let exe = second.file("npx.exe");
        let extensions = [".exe", ".cmd", ".bat"];
        let dirs = || vec![first.0.clone(), second.0.clone()].into_iter();
        assert_eq!(find_in_dirs("npx", dirs(), &extensions), Some(cmd));
        let both = first.file("npx.exe");
        assert_eq!(find_in_dirs("npx", dirs(), &extensions), Some(both));
        assert_eq!(find_in_dirs("npx", std::iter::once(second.0.clone()), &extensions), Some(exe));
        assert_eq!(find_in_dirs("uvx", dirs(), &extensions), None);
        // 目录不算程序，PATH 里的相对目录跳过
        std::fs::create_dir(first.0.join("node.exe")).unwrap();
        assert_eq!(find_in_dirs("node", dirs(), &extensions), None);
        assert_eq!(find_in_dirs("Cargo", std::iter::once(PathBuf::from(".")), &[".toml"]), None);
    }

    #[test]
    fn send_rejects_line_breaks_and_unknown_session() {
        for line in ["{}\n{}", "{}\r", "\n"] {
            assert_eq!(send(u32::MAX, line, Some(1), 10), Err(crate::copy::mcp::BAD_LINE.to_string()));
        }
        assert_eq!(send(u32::MAX, "{}", Some(1), 10), Err(crate::copy::mcp::NOT_RUNNING.to_string()));
        stop(u32::MAX);
    }

    #[cfg(unix)]
    mod process {
        use super::super::*;

        /// 用例共用全局会话表，同时跑会碰到会话数上限。
        static SERIAL: Mutex<()> = Mutex::new(());
        const LONG: u64 = 10_000;

        /// `/bin/sh -c` 脚本当假服务，丢弃时停止。
        struct Server {
            id: u32,
            _serial: MutexGuard<'static, ()>,
        }

        impl Server {
            fn sh(script: &str) -> Self {
                Self::with(script, &[], &HashMap::new())
            }

            fn with(script: &str, extra: &[&str], env: &HashMap<String, String>) -> Self {
                let serial = lock(&SERIAL);
                let mut args = vec!["-c".to_string(), script.to_string(), "sh".to_string()];
                args.extend(extra.iter().map(|arg| arg.to_string()));
                Self { id: start("/bin/sh", &args, env).unwrap(), _serial: serial }
            }

            fn request(&self, line: &str, id: i64, timeout_ms: u64) -> Result<String, String> {
                send(self.id, line, Some(id), timeout_ms).map(|line| line.expect("带 id 的请求有响应"))
            }
        }

        impl Drop for Server {
            fn drop(&mut self) {
                stop(self.id);
            }
        }

        fn json(line: &str) -> serde_json::Value {
            serde_json::from_str(line).unwrap()
        }

        #[test]
        fn round_trip_with_args_and_env() {
            let env = HashMap::from([("DT_TOKEN".to_string(), "a b".to_string())]);
            // 参数原样传入，不经 shell 解释
            let server = Server::with(
                r#"while read -r line; do printf '{"id":1,"result":["%s","%s"]}\n' "$1" "$DT_TOKEN"; done"#,
                &["$(id); *"],
                &env,
            );
            let reply = server.request(r#"{"id":1,"method":"x"}"#, 1, LONG).unwrap();
            assert_eq!(json(&reply)["result"], serde_json::json!(["$(id); *", "a b"]));
            assert_eq!(json(&server.request("{}", 1, LONG).unwrap())["id"], 1);
        }

        #[test]
        fn notification_returns_without_waiting() {
            let server = Server::sh(r#"read -r a; read -r b; printf '{"id":1,"result":%s}\n' "$a""#);
            assert_eq!(send(server.id, r#"{"note":true}"#, None, 0), Ok(None));
            assert_eq!(json(&server.request("{}", 1, LONG).unwrap())["result"]["note"], true);
        }

        #[test]
        fn ignores_unrelated_lines() {
            let server = Server::sh(
                r#"read -r line
echo '启动日志'
echo ''
echo '{"method":"notifications/progress"}'
echo '{"id":null,"result":0}'
echo '{"id":99,"result":0}'
echo '{"id":"1","result":0}'
echo '{"id":1,"result":"对"}'
read -r line"#,
            );
            assert_eq!(json(&server.request("{}", 1, LONG).unwrap())["result"], "对");
        }

        #[test]
        fn concurrent_requests_get_their_own_response() {
            let server = Server::sh(
                r#"read -r a; read -r b
echo '{"id":2,"result":"二"}'
echo '{"id":1,"result":"一"}'
read -r c"#,
            );
            std::thread::scope(|scope| {
                let one = scope.spawn(|| server.request("{}", 1, LONG).unwrap());
                let two = scope.spawn(|| server.request("{}", 2, LONG).unwrap());
                assert_eq!(json(&one.join().unwrap())["result"], "一");
                assert_eq!(json(&two.join().unwrap())["result"], "二");
            });
        }

        #[test]
        fn answers_ping_and_refuses_reverse_requests() {
            // 反向请求与等待中的请求同 id，也不能当成响应
            let server = Server::sh(
                r#"read -r line
echo '{"id":1,"method":"ping"}'; read -r pong
echo '{"id":"s-1","method":"sampling/createMessage","params":{}}'; read -r refused
printf '{"id":1,"result":[%s,%s]}\n' "$pong" "$refused"
read -r line"#,
            );
            let reply = json(&server.request("{}", 1, LONG).unwrap());
            assert_eq!(reply["result"][0], serde_json::json!({ "jsonrpc": "2.0", "id": 1, "result": {} }));
            assert_eq!(reply["result"][1]["id"], "s-1");
            assert_eq!(reply["result"][1]["error"]["code"], -32601);
        }

        #[test]
        fn timeout_keeps_session_and_drops_late_response() {
            let server = Server::sh(
                r#"read -r a; read -r b
echo '{"id":1,"result":"迟到"}'
echo '{"id":2,"result":"按时"}'
read -r c"#,
            );
            let begun = Instant::now();
            assert_eq!(server.request("{}", 1, 150), Err(crate::copy::mcp::NO_RESPONSE.to_string()));
            assert!(begun.elapsed() >= Duration::from_millis(150));
            assert_eq!(json(&server.request("{}", 2, LONG).unwrap())["result"], "按时");
            let session = lock(&SESSIONS).as_ref().unwrap()[&server.id].clone();
            let inbox = lock(&session.inbox);
            assert!(inbox.responses.is_empty() && inbox.waiting.is_empty());
        }

        #[test]
        fn exit_reports_stderr_tail() {
            let server = Server::sh("read -r line; echo '缺少依赖 foo' >&2; exit 3");
            let error = server.request("{}", 1, LONG).unwrap_err();
            assert_eq!(error, crate::copy::mcp::exited("缺少依赖 foo"));
            // 退出后再发立即报错，不等到超时
            let begun = Instant::now();
            assert_eq!(server.request("{}", 2, LONG), Err(crate::copy::mcp::exited("缺少依赖 foo")));
            assert!(begun.elapsed() < Duration::from_secs(5));
        }

        #[test]
        fn exit_reason_keeps_only_the_tail() {
            let server = Server::sh("read -r line; printf '%01000d' 0 >&2; printf END >&2; exit 1");
            let error = server.request("{}", 1, LONG).unwrap_err();
            let detail = error.strip_prefix(&crate::copy::mcp::exited("x").replace('x', "")).unwrap();
            assert_eq!(detail.chars().count(), STDERR_TAIL_CHARS);
            assert!(detail.ends_with("0END"));
        }

        #[test]
        fn stop_ends_process_and_waiting_request() {
            let server = Server::sh("exec sleep 60");
            let session = lock(&SESSIONS).as_ref().unwrap()[&server.id].clone();
            std::thread::scope(|scope| {
                let waiting = scope.spawn(|| server.request("{}", 1, 30_000));
                while lock(&session.inbox).waiting.is_empty() {
                    std::thread::sleep(Duration::from_millis(5));
                }
                let begun = Instant::now();
                stop(server.id);
                assert!(waiting.join().unwrap().is_err());
                assert!(begun.elapsed() < Duration::from_secs(10));
            });
            assert!(lock(&session.child).try_wait().unwrap().is_some(), "进程已结束并回收");
            assert_eq!(server.request("{}", 2, LONG), Err(crate::copy::mcp::NOT_RUNNING.to_string()));
            stop(server.id);
        }

        #[test]
        fn limits_running_programs_and_reclaims_exited_ones() {
            let first = Server::sh("read -r line");
            let sleep = || start("/bin/sh", &["-c".to_string(), "exec sleep 60".to_string()], &HashMap::new());
            let mut others: Vec<u32> = (1..MAX_SESSIONS).map(|_| sleep().unwrap()).collect();
            assert_eq!(sleep(), Err(crate::copy::mcp::TOO_MANY.to_string()));
            // 第一个读到一行就退出，名额让出来
            assert!(first.request("{}", 1, LONG).is_err());
            others.push(sleep().unwrap());
            others.into_iter().for_each(stop);
        }

        #[test]
        fn stop_all_ends_every_program_and_allows_new_ones() {
            let first = Server::sh("exec sleep 60");
            // first 已占着 SERIAL，第二个直接启动，不能再建 Server
            let sleep = ["-c".to_string(), "exec sleep 60".to_string()];
            let second = start("/bin/sh", &sleep, &HashMap::new()).unwrap();
            let ids = [first.id, second];
            let sessions: Vec<Arc<Session>> = {
                let guard = lock(&SESSIONS);
                let running = guard.as_ref().unwrap();
                ids.iter().map(|id| running[id].clone()).collect()
            };
            std::thread::scope(|scope| {
                let waiting = scope.spawn(|| first.request("{}", 1, 30_000));
                while lock(&sessions[0].inbox).waiting.is_empty() {
                    std::thread::sleep(Duration::from_millis(5));
                }
                let begun = Instant::now();
                stop_all();
                assert!(waiting.join().unwrap().is_err());
                assert!(begun.elapsed() < Duration::from_secs(10));
            });
            for session in &sessions {
                assert!(lock(&session.child).try_wait().unwrap().is_some(), "进程已结束并回收");
            }
            for id in ids {
                assert_eq!(send(id, "{}", Some(2), LONG), Err(crate::copy::mcp::NOT_RUNNING.to_string()));
                assert_eq!(send(id, "{}", None, 0), Err(crate::copy::mcp::NOT_RUNNING.to_string()));
            }
            // 没有程序在运行时再调用也无妨
            stop_all();

            let echo = r#"read -r line; echo '{"id":3,"result":"新"}'; read -r line"#;
            let third = start("/bin/sh", &["-c".to_string(), echo.to_string()], &HashMap::new()).unwrap();
            assert!(!ids.contains(&third), "会话编号不复用");
            let reply = send(third, "{}", Some(3), LONG);
            stop(third);
            assert_eq!(json(&reply.unwrap().unwrap())["result"], "新");
        }
    }
}
