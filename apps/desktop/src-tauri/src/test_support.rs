//! 多个模块的测试共用的临时目录、数据库文件与环境变量。

use std::path::PathBuf;

/// 找一个可写的临时目录：优先系统临时目录，受限环境（只允许写工作区）退回 target 下。
pub(crate) fn scratch_dir(name: &str) -> PathBuf {
    let candidates = [
        std::env::temp_dir().join(name),
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join(name),
    ];
    for candidate in candidates {
        let _ = std::fs::remove_dir_all(&candidate);
        if std::fs::create_dir_all(&candidate).is_ok() {
            return candidate;
        }
    }
    panic!("找不到可写的临时目录");
}

/// 建一个正常的 SQLite 库，供自检与恢复的测试当样本。
#[cfg(desktop)]
pub(crate) fn write_sqlite_file(path: &std::path::Path, sql: &str) {
    use sqlx::Connection as _;
    tauri::async_runtime::block_on(async {
        let options = sqlx::sqlite::SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true);
        let mut conn = sqlx::SqliteConnection::connect_with(&options).await.expect("建库");
        sqlx::query(sql).execute(&mut conn).await.expect("执行 SQL");
        conn.close().await.expect("关闭样本库");
    });
}

/// 临时改环境变量：持锁期间其余要改同名变量的测试排队，结束时还原。
#[cfg(desktop)]
pub(crate) struct EnvGuard {
    previous: Vec<(&'static str, Option<std::ffi::OsString>)>,
    _lock: std::sync::MutexGuard<'static, ()>,
}

#[cfg(desktop)]
impl EnvGuard {
    pub(crate) fn set(values: &[(&'static str, &std::path::Path)]) -> Self {
        static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let lock = LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let previous = values.iter().map(|(key, _)| (*key, std::env::var_os(key))).collect();
        for (key, value) in values {
            std::env::set_var(key, value);
        }
        Self { previous, _lock: lock }
    }
}

#[cfg(desktop)]
impl Drop for EnvGuard {
    fn drop(&mut self) {
        for (key, value) in &self.previous {
            match value {
                Some(value) => std::env::set_var(key, value),
                None => std::env::remove_var(key),
            }
        }
    }
}
