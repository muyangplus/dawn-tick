//! 数据目录、存储位置与数据库地址。

use super::*;
use std::fs::create_dir_all;
use std::path::PathBuf;

/// 便携版的程序名：打包脚本把可执行文件重命名为 DawnTick.exe。
pub(crate) const PORTABLE_EXE_NAME: &str = "DawnTick.exe";
/// 数据库文件名。
pub(crate) const DATABASE_FILE_NAME: &str = "dawn-tick.db";
/// 自定义存储位置的引导文件（数据库此时还没打开，只能另存一份小 JSON）。
pub(crate) const STORAGE_FILE_NAME: &str = "storage.json";
/// 已保存、等重启时执行的换位置请求。
pub(crate) const STORAGE_MOVE_FILE_NAME: &str = "storage-move.json";
/// 安装版的程序目录名：%LOCALAPPDATA%\DawnTick。
pub(crate) const INSTALL_DIR_NAME: &str = "DawnTick";

pub(crate) fn exe_dir() -> Option<PathBuf> {
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.to_path_buf()))
}

/// 安装版的程序目录：%LOCALAPPDATA%\DawnTick。
pub(crate) fn install_dir() -> Option<PathBuf> {
    std::env::var("LOCALAPPDATA")
        .ok()
        .map(|base| PathBuf::from(base).join(INSTALL_DIR_NAME))
}

/// 安装版的数据目录：%APPDATA%\com.dawntick.app；引导文件也放这里。
pub(crate) fn roaming_dir() -> PathBuf {
    std::env::var("APPDATA")
        .map(|base| PathBuf::from(base).join("com.dawntick.app"))
        .unwrap_or_else(|_| PathBuf::from("com.dawntick.app"))
}

pub(crate) fn same_path(left: &std::path::Path, right: &std::path::Path) -> bool {
    left.to_string_lossy().eq_ignore_ascii_case(&right.to_string_lossy())
}

/// 便携版判定：程序名是 DawnTick.exe 且不在安装目录下。
/// 开发构建（dawn-tick-desktop.exe）与安装版都按安装版处理，数据留在 %APPDATA%。
pub(crate) fn portable_layout(exe: &std::path::Path, install: Option<&std::path::Path>) -> bool {
    let named = exe
        .file_name()
        .map(|name| name.to_string_lossy().eq_ignore_ascii_case(PORTABLE_EXE_NAME))
        .unwrap_or(false);
    if !named {
        return false;
    }
    match (
        exe.parent().filter(|dir| !dir.as_os_str().is_empty()),
        install,
    ) {
        (Some(dir), Some(root)) => !same_path(dir, root),
        (Some(_), None) => true,
        _ => false,
    }
}

pub(crate) fn is_portable_layout() -> bool {
    match std::env::current_exe() {
        Ok(exe) => portable_layout(&exe, install_dir().as_deref()),
        Err(_) => false,
    }
}

/// 默认数据目录：便携版取程序所在目录（拷走即可带走全部数据），安装版取 %APPDATA%。
pub(crate) fn default_data_dir() -> PathBuf {
    if is_portable_layout() {
        if let Some(dir) = exe_dir() {
            return dir;
        }
    }
    roaming_dir()
}

#[derive(serde::Serialize, serde::Deserialize, Default)]
pub(crate) struct StorageConfig {
    #[serde(default)]
    pub(crate) path: String,
}

pub(crate) fn storage_config_file() -> PathBuf {
    roaming_dir().join(STORAGE_FILE_NAME)
}

/// 用户填的自定义存储位置；没填过返回 None。
pub(crate) fn custom_storage_path() -> Option<String> {
    let config = read_json::<StorageConfig>(&storage_config_file())?;
    let text = config.path.trim().to_string();
    if text.is_empty() {
        None
    } else {
        Some(text)
    }
}

/// 换位置时数据怎么处理。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum MoveData {
    /// 把当前数据带过去；目标不能已有数据库
    #[default]
    Carry,
    /// 目标已有数据库：直接用它，当前数据留在原位置
    Use,
    /// 目标已有数据库：改名留存后换成当前数据
    Replace,
}

/// 换位置请求。`path` 为空表示回到默认位置。
/// 真正的搬运放在下次启动、数据库打开之前：保存后到重启前的修改也会一起带走，
/// 且搬运成功后才改 storage.json，失败就留在原位置。
#[derive(serde::Serialize, serde::Deserialize)]
pub(crate) struct PendingMove {
    #[serde(default)]
    pub(crate) path: String,
    #[serde(default)]
    pub(crate) data: MoveData,
    /// 保存请求时正在用的目录：重启后若因不可用回退到了别处，不能把别处的库当成当前数据搬走
    #[serde(default)]
    pub(crate) from: String,
}

pub(crate) fn storage_move_file() -> PathBuf {
    roaming_dir().join(STORAGE_MOVE_FILE_NAME)
}

fn pending_move() -> Option<PendingMove> {
    read_json(&storage_move_file())
}

fn clear_pending_move() -> Result<(), String> {
    match std::fs::remove_file(storage_move_file()) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(copy::storage::save_failed(error)),
        _ => Ok(()),
    }
}

/// 写引导文件；空路径表示默认位置，删掉引导文件。
fn write_storage_config(path: &str) -> Result<(), String> {
    let file = storage_config_file();
    if path.is_empty() {
        return match std::fs::remove_file(&file) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(copy::storage::save_failed(error)),
            _ => Ok(()),
        };
    }
    if write_json(&file, &StorageConfig { path: path.to_string() }) {
        Ok(())
    } else {
        Err(copy::storage::CONFIG_WRITE_FAILED.to_string())
    }
}

/// 换位置请求指向的目录。
fn move_target(path: &str) -> PathBuf {
    if path.is_empty() {
        default_data_dir()
    } else {
        resolve_storage_path(path)
    }
}

/// 是否同一个目录：先按真实路径比（尾部分隔符、`..`、链接），取不到再按文字比。
fn same_dir(left: &std::path::Path, right: &std::path::Path) -> bool {
    match (left.canonicalize(), right.canonicalize()) {
        (Ok(left), Ok(right)) => same_path(&left, &right),
        _ => same_path(left, right),
    }
}

/// 相对路径以程序所在目录为基准。
pub(crate) fn resolve_storage_path(text: &str) -> PathBuf {
    let path = std::path::Path::new(text);
    if path.is_absolute() {
        return path.to_path_buf();
    }
    match exe_dir() {
        Some(dir) => dir.join(path),
        None => path.to_path_buf(),
    }
}

/// 建目录并写探针，确认这个位置真能写进去。
pub(crate) fn ensure_writable_dir(dir: &std::path::Path) -> Result<(), String> {
    create_dir_all(dir).map_err(copy::storage::create_dir_failed)?;
    let probe = dir.join("dawntick-storage-probe.tmp");
    std::fs::write(&probe, b"probe").map_err(copy::storage::write_failed)?;
    let _ = std::fs::remove_file(&probe);
    Ok(())
}

/// 在默认目录与自定义位置之间做选择；自定义位置不可用时退回默认并带上提示。
pub(crate) fn choose_data_dir(default: PathBuf, custom: Option<String>) -> (PathBuf, Option<String>) {
    let Some(text) = custom else {
        return (default, None);
    };
    let candidate = resolve_storage_path(&text);
    match ensure_writable_dir(&candidate) {
        Ok(()) => (candidate, None),
        Err(error) => (
            default,
            Some(copy::storage::custom_unavailable(&error)),
        ),
    }
}

/// 实际使用的数据目录；自定义位置不可用时退回默认并带上提示。
pub(crate) fn resolve_data_dir() -> (PathBuf, Option<String>) {
    choose_data_dir(default_data_dir(), custom_storage_path())
}

#[cfg(not(test))]
static ACTIVE_DIR: std::sync::RwLock<Option<PathBuf>> = std::sync::RwLock::new(None);

/// 本次运行实际使用的数据目录：首次解析后固定，只有启动时的换位置（数据库打开之前）会改它。
/// 每次重新解析会在自定义目录中途变得不可写（U 盘拔出）时静默换回默认目录，与已打开的数据库分家。
pub(crate) fn data_dir() -> PathBuf {
    #[cfg(not(test))]
    {
        if let Some(dir) = ACTIVE_DIR.read().unwrap_or_else(|error| error.into_inner()).as_ref() {
            return dir.clone();
        }
        let resolved = resolve_data_dir().0;
        ACTIVE_DIR
            .write()
            .unwrap_or_else(|error| error.into_inner())
            .get_or_insert(resolved)
            .clone()
    }
    // 单测会在同一进程里换环境变量指向不同目录：不缓存
    #[cfg(test)]
    {
        resolve_data_dir().0
    }
}

/// 换位置成功后切到新目录；日志目录跟着重新解析。
fn activate_data_dir(_dir: &std::path::Path) {
    #[cfg(not(test))]
    {
        *ACTIVE_DIR.write().unwrap_or_else(|error| error.into_inner()) = Some(_dir.to_path_buf());
    }
    reset_log_dirs();
}

pub(crate) fn database_file(dir: &std::path::Path) -> PathBuf {
    dir.join(DATABASE_FILE_NAME)
}

/// 数据库地址：绝对路径，位于数据目录内。
pub(crate) fn database_url_string() -> String {
    let file = database_file(&data_dir());
    format!("sqlite:{}", file.to_string_lossy().replace('\\', "/"))
}

#[tauri::command]
pub fn database_url() -> String {
    database_url_string()
}

/// 存储位置信息，供设置页展示与回填。
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StorageInfo {
    /// 重启后使用的数据目录（改了存储位置后，重启前与 active_dir 不同）
    pub(crate) dir: String,
    /// 本次运行实际在用的数据目录
    pub(crate) active_dir: String,
    /// 没设置自定义位置时使用的目录
    pub(crate) default_dir: String,
    /// 用户填的自定义位置（原样返回，便于回填输入框）
    pub(crate) custom_path: String,
    /// 便携版：程序名 DawnTick.exe 且不在安装目录下
    pub(crate) portable: bool,
    /// 引导文件路径
    pub(crate) config_file: String,
    /// 数据目录当前是否可写
    pub(crate) writable: bool,
    /// 自定义位置不可用时的提示
    pub(crate) fallback_reason: Option<String>,
    /// 数据库文件
    pub(crate) db_file: String,
    pub(crate) db_exists: bool,
    pub(crate) db_bytes: u64,
    /// 数据库旁边的 -wal / -shm / -journal 文件
    pub(crate) sidecars: Vec<String>,
    /// 日志目录
    pub(crate) log_dir: String,
    /// 目标位置已有数据库、还没选怎么处理：此时什么都没保存
    pub(crate) needs_choice: bool,
}

pub(crate) fn storage_info_of(dir: &std::path::Path, fallback_reason: Option<String>) -> StorageInfo {
    let file = database_file(dir);
    let meta = std::fs::metadata(&file).ok();
    let mut sidecars = Vec::new();
    for suffix in ["-wal", "-shm", "-journal"] {
        let side = dir.join(format!("{DATABASE_FILE_NAME}{suffix}"));
        if side.exists() {
            sidecars.push(format!("{DATABASE_FILE_NAME}{suffix}"));
        }
    }
    StorageInfo {
        dir: dir.to_string_lossy().to_string(),
        active_dir: data_dir().to_string_lossy().to_string(),
        default_dir: default_data_dir().to_string_lossy().to_string(),
        custom_path: pending_move()
            .map(|request| request.path)
            .or_else(custom_storage_path)
            .unwrap_or_default(),
        portable: is_portable_layout(),
        config_file: storage_config_file().to_string_lossy().to_string(),
        writable: ensure_writable_dir(dir).is_ok(),
        fallback_reason,
        db_file: file.to_string_lossy().to_string(),
        db_exists: meta.is_some(),
        db_bytes: meta.map(|meta| meta.len()).unwrap_or(0),
        sidecars,
        log_dir: log_file_dir()
            .map(|dir| dir.to_string_lossy().to_string())
            .unwrap_or_default(),
        needs_choice: false,
    }
}

#[tauri::command]
pub fn storage_info() -> StorageInfo {
    if let Some(request) = pending_move() {
        return storage_info_of(&move_target(&request.path), None);
    }
    let (dir, fallback) = resolve_data_dir();
    storage_info_of(&dir, fallback)
}

/// 把现有日志带到新位置；目标已有同名文件时保留目标。
pub(crate) fn copy_log_files(from: &std::path::Path, to: &std::path::Path) {
    for name in [LOG_FILE_NAME, "startup.log"] {
        let source = from.join(name);
        let target = to.join(name);
        if source.is_file() && !target.exists() {
            if let Err(error) = std::fs::copy(&source, &target) {
                log_warn("storage", format!("日志复制到新位置失败 name={name} error={error}"));
            }
        }
    }
}

/// 把整个库写成目标路径上的单文件副本（不带 -wal / -shm）。
pub(crate) async fn vacuum_into(source: &std::path::Path, target: &std::path::Path) -> Result<(), String> {
    use sqlx::{ConnectOptions, Connection};
    let mut connection = sqlx::sqlite::SqliteConnectOptions::new()
        .filename(source)
        .read_only(true)
        .busy_timeout(std::time::Duration::from_millis(2000))
        .connect()
        .await
        .map_err(|error| error.to_string())?;
    let result = sqlx::query("VACUUM INTO ?")
        .bind(target.to_string_lossy().to_string())
        .execute(&mut connection)
        .await
        .map(|_| ())
        .map_err(|error| error.to_string());
    let _ = connection.close().await;
    result
}

/// 当前库的完整副本，先写到目标目录的临时名并自检，返回临时文件。
fn stage_database(from: &std::path::Path, to: &std::path::Path) -> Result<PathBuf, String> {
    let staged = to.join(format!("{DATABASE_FILE_NAME}.incoming"));
    if staged.exists() {
        std::fs::remove_file(&staged).map_err(copy::storage::copy_failed)?;
    }
    let result = tauri::async_runtime::block_on(vacuum_into(&database_file(from), &staged))
        .map_err(copy::storage::copy_failed)
        .and_then(|()| {
            if database_healthy(&staged) {
                Ok(())
            } else {
                Err(copy::storage::COPY_UNHEALTHY.to_string())
            }
        });
    if let Err(error) = result {
        let _ = std::fs::remove_file(&staged);
        return Err(error);
    }
    Ok(staged)
}

/// 设置或清除自定义存储位置：清空即恢复默认。重启时才搬数据并生效。
///
/// 目标已有数据库且没给 `existing` 时不保存，返回 `needs_choice` 让界面先问用户。
#[tauri::command]
pub async fn set_storage_path(path: String, existing: Option<MoveData>) -> Result<StorageInfo, String> {
    // 要试复制整个数据库：放到阻塞线程池
    tauri::async_runtime::spawn_blocking(move || set_storage_path_blocking(path, existing))
        .await
        .map_err(copy::common::background_task_failed)?
}

pub(crate) fn set_storage_path_blocking(path: String, existing: Option<MoveData>) -> Result<StorageInfo, String> {
    let text = path.trim().to_string();
    let target = move_target(&text);
    ensure_writable_dir(&target)?;
    let current = data_dir();
    if same_dir(&current, &target) {
        // 就是正在用的目录：不搬数据，顺带撤掉还没执行的换位置请求
        write_storage_config(&text)?;
        clear_pending_move()?;
        log_info("storage", format!("存储位置未变 dir={}", target.display()));
        return Ok(storage_info_of(&target, None));
    }
    let data = if database_file(&target).exists() {
        match existing {
            Some(choice @ (MoveData::Use | MoveData::Replace)) => choice,
            _ => {
                let mut info = storage_info_of(&target, None);
                info.needs_choice = true;
                return Ok(info);
            }
        }
    } else if database_file(&current).is_file() {
        MoveData::Carry
    } else {
        // 当前没有数据库可带
        MoveData::Use
    };
    if data != MoveData::Use {
        // 先试复制一份：磁盘满、库被占用在这里就报错，不等到重启后才发现
        let staged = stage_database(&current, &target)?;
        let _ = std::fs::remove_file(staged);
    }
    if !write_json(&storage_move_file(), &PendingMove { path: text, data, from: current.display().to_string() }) {
        return Err(copy::storage::CONFIG_WRITE_FAILED.to_string());
    }
    log_info("storage", format!("存储位置已保存，重启后生效 dir={} data={data:?}", target.display()));
    Ok(storage_info_of(&target, None))
}

/// 新目录的实例锁：与旧目录的锁一起持有到进程退出，避免两个实例写同一个库。
static MOVED_LOCK: std::sync::Mutex<Option<instance_lock::InstanceLock>> = std::sync::Mutex::new(None);

/// 启动时执行换位置请求，必须在打开数据库之前调用。失败时留在原位置，返回给用户看的说明。
pub(crate) fn apply_pending_move() -> Option<String> {
    let request = pending_move()?;
    let target = move_target(&request.path);
    match move_storage(&data_dir(), &target, &request) {
        Ok(()) => {
            log_info("storage", format!("存储位置已更改 dir={} data={:?}", target.display(), request.data));
            activate_data_dir(&target);
            None
        }
        Err(error) => {
            log_error("storage", format!("更改存储位置失败，仍用原位置 dir={} error={error}", target.display()));
            let _ = clear_pending_move();
            Some(copy::storage::move_failed(&error))
        }
    }
}

fn move_storage(current: &std::path::Path, target: &std::path::Path, request: &PendingMove) -> Result<(), String> {
    if request.data != MoveData::Use
        && !request.from.is_empty()
        && !same_dir(std::path::Path::new(&request.from), current)
    {
        return Err(copy::storage::source_unavailable(&request.from));
    }
    ensure_writable_dir(target)?;
    if !same_dir(current, target) {
        let lock = match instance_lock::acquire(target) {
            instance_lock::Gate::Owner(lock) => lock,
            instance_lock::Gate::Busy { reason, .. } | instance_lock::Gate::Unavailable { reason, .. } => return Err(reason),
        };
        if request.data != MoveData::Use {
            // 保存之后才冒出来的数据库没有问过用户：不动它
            if request.data == MoveData::Carry && database_file(target).exists() {
                return Err(copy::storage::TARGET_HAS_DATABASE.to_string());
            }
            if !database_file(current).is_file() {
                return Err(copy::storage::NO_CURRENT_DATABASE.to_string());
            }
            let staged = stage_database(current, target)?;
            // 目标原有的库改名为 .pre-restore-<时间戳> 留存
            let placed = replace_database_with(target, &staged, &local_stamp(now_ms()));
            let _ = std::fs::remove_file(&staged);
            placed?;
        }
        copy_log_files(current, target);
        if let Ok(mut slot) = MOVED_LOCK.lock() {
            *slot = Some(lock);
        }
    }
    write_storage_config(&request.path)?;
    clear_pending_move()
}

/// 在资源管理器里打开数据目录，返回目录路径。
#[tauri::command]
pub fn open_data_dir() -> Result<String, String> {
    let dir = data_dir();
    create_dir_all(&dir).map_err(|error| format!("创建数据目录失败: {error}"))?;
    #[cfg(windows)]
    {
        shell_open(&dir.to_string_lossy(), copy::shell::OPEN_DATA_DIR)?;
        log_debug("storage", format!("已打开数据目录 dir={}", dir.display()));
    }
    Ok(dir.to_string_lossy().to_string())
}

/// 由界面调用：改完存储位置后立即重启。
#[tauri::command]
pub fn relaunch_app(app: tauri::AppHandle) {
    log_info("app", "按用户请求重启应用");
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{scratch_dir, EnvGuard};
    use std::path::PathBuf;

    /// 换位置在隔离的 %APPDATA% 里跑：引导文件与默认数据目录都落在 `roaming/com.dawntick.app`。
    #[cfg(desktop)]
    fn with_storage_env(name: &str, run: impl FnOnce(&std::path::Path, PathBuf)) {
        let temp = scratch_dir(&format!("{name}-{}", std::process::id()));
        let _env = EnvGuard::set(&[("APPDATA", &temp), ("LOCALAPPDATA", &temp)]);
        let default = roaming_dir();
        std::fs::create_dir_all(&default).expect("建默认目录");
        run(&temp, default);
        let _ = std::fs::remove_dir_all(&temp);
    }

    #[cfg(desktop)]
    fn write_marker_db(dir: &std::path::Path, value: &str) {
        std::fs::create_dir_all(dir).expect("建目录");
        tauri::async_runtime::block_on(async {
            use sqlx::{ConnectOptions, Connection};
            let mut connection = sqlx::sqlite::SqliteConnectOptions::new()
                .filename(database_file(dir))
                .create_if_missing(true)
                .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal)
                .connect()
                .await
                .unwrap();
            sqlx::query("CREATE TABLE IF NOT EXISTS t (v TEXT)").execute(&mut connection).await.unwrap();
            sqlx::query("INSERT INTO t VALUES (?)").bind(value).execute(&mut connection).await.unwrap();
            let _ = connection.close().await;
        });
    }

    /// 换位置带走重启前的最新数据，目标残留的附带文件先清掉。
    #[cfg(desktop)]
    #[test]
    fn storage_move_carries_latest_database() {
        with_storage_env("dt-storage-move", |temp, default| {
            let to = temp.join("moved");
            write_marker_db(&default, "before");
            std::fs::create_dir_all(&to).unwrap();
            std::fs::write(to.join(format!("{DATABASE_FILE_NAME}-wal")), b"stale").unwrap();

            let info = set_storage_path_blocking(to.to_string_lossy().to_string(), None).expect("应能保存");
            assert!(!info.needs_choice);
            assert_eq!(data_dir(), default, "重启前仍用原位置");
            write_marker_db(&default, "after");

            assert_eq!(apply_pending_move(), None);
            assert_eq!(data_dir(), to);
            assert!(!to.join(format!("{DATABASE_FILE_NAME}-wal")).exists());
            assert_eq!(marker_values(&to), ["before", "after"]);
            assert_eq!(apply_pending_move(), None, "请求只执行一次");
        });
    }

    /// 目标已有主库：不问不动；选替换时原库改名留存。
    #[cfg(desktop)]
    #[test]
    fn storage_move_asks_before_replacing_existing_database() {
        with_storage_env("dt-storage-exists", |temp, default| {
            let to = temp.join("moved");
            write_marker_db(&default, "current");
            write_marker_db(&to, "existing");
            let path = to.to_string_lossy().to_string();

            assert!(set_storage_path_blocking(path.clone(), None).unwrap().needs_choice);
            assert_eq!(apply_pending_move(), None);
            assert_eq!(data_dir(), default, "没选之前什么都不保存");

            set_storage_path_blocking(path, Some(MoveData::Replace)).expect("应能保存");
            assert_eq!(apply_pending_move(), None);
            assert_eq!(marker_values(&to), ["current"]);
            let kept = std::fs::read_dir(&to)
                .unwrap()
                .flatten()
                .any(|item| item.file_name().to_string_lossy().starts_with("dawn-tick.db.pre-restore-"));
            assert!(kept, "原库应留存");
        });
    }

    /// 没选怎么处理目标库之前，不留下配置和换位置请求。
    #[test]
    fn storage_move_saves_nothing_until_choice() {
        with_storage_env("dt-storage-unsaved", |temp, default| {
            let to = temp.join("moved");
            write_marker_db(&default, "current");
            write_marker_db(&to, "existing");

            let info = set_storage_path_blocking(to.to_string_lossy().to_string(), None).unwrap();
            assert!(info.needs_choice);
            assert!(!storage_move_file().exists());
            assert!(!storage_config_file().exists());
            assert_eq!(marker_values(&to), ["existing"]);
            assert_eq!(marker_values(&default), ["current"]);
        });
    }

    /// 选「使用那里的数据」：目标库原样使用，原位置的库也留着。
    #[test]
    fn storage_move_use_keeps_target_database() {
        with_storage_env("dt-storage-use", |temp, default| {
            let to = temp.join("moved");
            write_marker_db(&default, "current");
            write_marker_db(&to, "existing");

            set_storage_path_blocking(to.to_string_lossy().to_string(), Some(MoveData::Use)).expect("应能保存");
            assert_eq!(apply_pending_move(), None);
            assert_eq!(data_dir(), to);
            assert_eq!(marker_values(&to), ["existing"]);
            assert_eq!(marker_values(&default), ["current"]);
        });
    }

    /// 保存之后目标目录才出现数据库：没问过用户，不覆盖，留在原位置并给出说明。
    #[test]
    fn storage_move_stays_when_database_appears_later() {
        with_storage_env("dt-storage-late", |temp, default| {
            let to = temp.join("moved");
            write_marker_db(&default, "current");
            let info = set_storage_path_blocking(to.to_string_lossy().to_string(), None).expect("应能保存");
            assert!(!info.needs_choice);
            write_marker_db(&to, "late");

            assert!(apply_pending_move().is_some(), "应有给用户看的说明");
            assert_eq!(data_dir(), default);
            assert_eq!(marker_values(&to), ["late"]);
            assert_eq!(marker_values(&default), ["current"]);
            assert_eq!(apply_pending_move(), None, "失败的请求不再重试");
        });
    }

    /// 目标目录重启时不可用：留在原位置，数据不动。
    #[test]
    fn storage_move_stays_when_target_unusable() {
        with_storage_env("dt-storage-gone", |temp, default| {
            let to = temp.join("moved");
            write_marker_db(&default, "current");
            set_storage_path_blocking(to.to_string_lossy().to_string(), None).expect("应能保存");
            let _ = std::fs::remove_dir_all(&to);
            std::fs::write(&to, b"file").unwrap();

            assert!(apply_pending_move().is_some());
            assert_eq!(data_dir(), default);
            assert_eq!(marker_values(&default), ["current"]);
            assert!(!storage_move_file().exists());
        });
    }

    /// 重启时原位置不可用、已回退到默认目录：不能把默认目录里的旧库当成当前数据搬走。
    #[cfg(desktop)]
    #[test]
    fn storage_move_stays_when_source_unavailable() {
        with_storage_env("dt-storage-source-gone", |temp, default| {
            let custom = temp.join("custom");
            let away = temp.join("away");
            let to = temp.join("moved");
            write_marker_db(&default, "stale");
            write_marker_db(&custom, "real");
            // 直接写引导文件：走一次换位置会一直持有该目录的实例锁，Windows 上锁文件开着时目录不能改名
            assert!(write_json(&storage_config_file(), &StorageConfig { path: custom.to_string_lossy().to_string() }));
            assert_eq!(data_dir(), custom);

            set_storage_path_blocking(to.to_string_lossy().to_string(), None).expect("应能保存");
            std::fs::rename(&custom, &away).unwrap();
            std::fs::write(&custom, b"file").unwrap();
            assert_eq!(data_dir(), default, "前提：原位置不可用时回退到默认目录");

            assert!(apply_pending_move().is_some(), "应有给用户看的说明");
            assert!(!database_file(&to).exists(), "不该搬任何库");
            assert_eq!(marker_values(&default), ["stale"]);

            // 原位置恢复后照旧使用原来的数据
            std::fs::remove_file(&custom).unwrap();
            std::fs::rename(&away, &custom).unwrap();
            assert_eq!(apply_pending_move(), None);
            assert_eq!(data_dir(), custom);
            assert_eq!(marker_values(&custom), ["real"]);
        });
    }

    /// 清空路径恢复默认位置：自定义目录里的最新数据要带回来。
    #[test]
    fn storage_move_back_to_default_replaces_old_copy() {
        with_storage_env("dt-storage-back", |temp, default| {
            let custom = temp.join("moved");
            write_marker_db(&default, "old");
            set_storage_path_blocking(custom.to_string_lossy().to_string(), None).expect("应能保存");
            assert_eq!(apply_pending_move(), None);
            write_marker_db(&custom, "new");

            assert!(set_storage_path_blocking(String::new(), None).unwrap().needs_choice, "默认位置还有旧库");
            set_storage_path_blocking(String::new(), Some(MoveData::Replace)).expect("应能保存");
            assert_eq!(apply_pending_move(), None);
            assert_eq!(data_dir(), default);
            assert_eq!(marker_values(&default), ["old", "new"]);
        });
    }

    /// 选回正在用的目录：撤掉还没执行的请求。
    #[test]
    fn storage_move_is_cancelled_by_choosing_current_dir() {
        with_storage_env("dt-storage-cancel", |temp, default| {
            let to = temp.join("moved");
            write_marker_db(&default, "current");
            set_storage_path_blocking(to.to_string_lossy().to_string(), None).expect("应能保存");
            assert!(storage_move_file().exists());
            set_storage_path_blocking(String::new(), None).expect("应能保存");
            assert!(!storage_move_file().exists());
            assert_eq!(apply_pending_move(), None);
            assert_eq!(data_dir(), default);
            assert!(!database_file(&to).exists());
        });
    }

    #[cfg(desktop)]
    fn marker_values(dir: &std::path::Path) -> Vec<String> {
        tauri::async_runtime::block_on(async {
            use sqlx::{ConnectOptions, Connection};
            let mut connection = sqlx::sqlite::SqliteConnectOptions::new().filename(database_file(dir)).connect().await.unwrap();
            let rows = sqlx::query_scalar("SELECT v FROM t ORDER BY rowid").fetch_all(&mut connection).await.unwrap();
            let _ = connection.close().await;
            rows
        })
    }

    /// 便携版判定：必须叫 DawnTick.exe 且不在安装目录里。
    #[cfg(windows)]
    #[test]
    fn portable_layout_needs_renamed_exe_outside_install_dir() {
        let install_root = std::path::Path::new(r"C:\Users\me\AppData\Local\DawnTick");
        let installed = std::path::Path::new(r"C:\Users\me\AppData\Local\DawnTick\DawnTick.exe");
        assert!(!portable_layout(installed, Some(install_root)), "安装目录里的同名程序按安装版处理");
        assert!(
            portable_layout(std::path::Path::new(r"D:\dt\DawnTick.exe"), Some(install_root)),
            "别的目录里的便携包按便携版处理"
        );
        assert!(
            portable_layout(std::path::Path::new(r"D:\dt\DawnTick.exe"), None),
            "拿不到安装目录时按便携版处理"
        );
        assert!(
            !portable_layout(std::path::Path::new(r"E:\repo\target\debug\dawn-tick-desktop.exe"), Some(install_root)),
            "开发构建按安装版处理"
        );
        assert!(
            !portable_layout(std::path::Path::new("DawnTick.exe"), Some(install_root)),
            "没有父目录时按安装版处理"
        );
    }

    /// 自定义位置：相对路径以程序所在目录为基准，绝对路径原样使用。
    #[cfg(windows)]
    #[test]
    fn storage_path_resolves_relative_to_exe() {
        let base = exe_dir().expect("测试进程有程序目录");
        assert_eq!(resolve_storage_path("dawn-tick-data"), base.join("dawn-tick-data"));
        assert_eq!(resolve_storage_path(r"D:\dt-data"), PathBuf::from(r"D:\dt-data"));
    }

    /// 自定义位置不可用时退回默认目录并给出提示。
    #[cfg(desktop)]
    #[test]
    fn choose_data_dir_falls_back_when_custom_unusable() {
        let temp = scratch_dir(&format!("dawntick-storage-test-{}", std::process::id()));
        let default = temp.join("default");
        let usable = temp.join("custom");
        let (picked, note) = choose_data_dir(default.clone(), Some(usable.to_string_lossy().to_string()));
        assert_eq!(picked, usable);
        assert!(note.is_none(), "可用位置不应有提示");

        // 把一个文件当目录用：创建目录必然失败
        let blocked = temp.join("blocked");
        std::fs::write(&blocked, b"file").expect("写入占位文件");
        let (picked, note) = choose_data_dir(default.clone(), Some(blocked.to_string_lossy().to_string()));
        assert_eq!(picked, default, "不可用时应退回默认目录");
        assert!(note.is_some(), "不可用时应给出提示");

        let (picked, note) = choose_data_dir(default.clone(), None);
        assert_eq!(picked, default);
        assert!(note.is_none());
        let _ = std::fs::remove_dir_all(&temp);
    }

    /// 换存储位置时带上日志，目标已有的文件不覆盖。
    #[cfg(desktop)]
    #[test]
    fn copy_log_files_keeps_existing_target() {
        let temp = scratch_dir(&format!("dawntick-copy-test-{}", std::process::id()));
        let from = temp.join("from");
        let to = temp.join("to");
        std::fs::create_dir_all(&from).expect("建源目录");
        std::fs::create_dir_all(&to).expect("建目标目录");
        std::fs::write(from.join(LOG_FILE_NAME), b"log-a").expect("写日志");
        std::fs::write(from.join("startup.log"), b"boot").expect("写启动日志");
        std::fs::write(to.join(LOG_FILE_NAME), b"keep").expect("目标已有同名文件");

        copy_log_files(&from, &to);
        assert_eq!(std::fs::read(to.join("startup.log")).expect("读回启动日志"), b"boot");
        assert_eq!(std::fs::read(to.join(LOG_FILE_NAME)).expect("读回日志"), b"keep", "目标已有文件不覆盖");
        let _ = std::fs::remove_dir_all(&temp);
    }
}
