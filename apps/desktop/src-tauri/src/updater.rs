//! 启动安装包（自动更新 I-03 的最后一步）。
//!
//! 安全边界：只允许运行 `stage_update` 写进更新暂存目录、且 SHA-256 与期望一致的 `.exe` / `.msi`，
//! 防止任意可执行文件被前端一句话拉起。NSIS 安装包以被动模式运行：
//! 只显示进度条，装完重新打开应用；`.msi` 仍显示自己的安装界面。

use std::path::Path;

/// 允许启动的安装包扩展名（大小写不敏感）。
const INSTALLER_EXTENSIONS: [&str; 2] = ["exe", "msi"];

/// NSIS 安装包（Tauri 模板）的更新参数：被动模式、按更新处理、装完重新打开应用。
const NSIS_UPDATE_ARGS: &str = "/P /UPDATE /R";

/// 按安装包类型给出启动参数；`.msi` 由 msiexec 接手，不带参数。
fn installer_args(target: &Path) -> Option<&'static str> {
    let nsis = target
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"));
    nsis.then_some(NSIS_UPDATE_ARGS)
}

/// 启动安装包：不等待进程结束，应用随后由前端调用 `exit_for_update` 退出。
#[cfg(windows)]
fn launch(target: &Path) -> Result<(), String> {
    crate::shell_open_with(
        &target.to_string_lossy(),
        installer_args(target),
        crate::copy::shell::START_INSTALLER,
    )
}

/// 非 Windows 平台的兜底：直接执行（本仓库实际发布只有 Windows 安装包）。
#[cfg(not(windows))]
fn launch(target: &Path) -> Result<(), String> {
    std::process::Command::new(target)
        .args(installer_args(target).unwrap_or_default().split_whitespace())
        .spawn()
        .map(|_| ())
        .map_err(crate::copy::update::installer_failed)
}

/// 运行已暂存的安装包（自动更新的最后一步）。
///
/// 只接受 `stage_update` 写进更新暂存目录的文件，启动前按期望 SHA-256 再核对一次：
/// 下载校验之后、启动之前文件被替换也会被拦下。返回实际启动的路径。
#[tauri::command]
pub fn run_installer(name: String, sha256: String) -> Result<String, String> {
    let target = crate::fs_commands::resolve_staged(&crate::fs_commands::updates_dir(), &name, &sha256, &INSTALLER_EXTENSIONS)?;
    let shown = target.to_string_lossy().to_string();
    launch(&target)?;
    crate::log_info("update", format!("安装程序已启动 path={shown}"));
    Ok(shown)
}

/// 核对上次留下的更新包：不在暂存目录、类型不对或内容变了都算不可用。
#[tauri::command]
pub async fn check_staged_update(name: String, sha256: String) -> Result<bool, String> {
    // 要读完整个安装包算哈希：放到阻塞线程池
    tauri::async_runtime::spawn_blocking(move || {
        crate::fs_commands::resolve_staged(&crate::fs_commands::updates_dir(), &name, &sha256, &["exe", "msi", "zip"]).is_ok()
    })
    .await
    .map_err(crate::copy::common::background_task_failed)
}

/// 删除留下的更新包。安装程序可能还没退出而占用文件，删不掉时下次启动再清。
#[tauri::command]
pub async fn clear_staged_updates() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| clear_updates(&crate::fs_commands::updates_dir()))
        .await
        .map_err(crate::copy::common::background_task_failed)
}

/// 只删目录里由 `stage_update` 写下的文件，不碰子目录。
fn clear_updates(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        match std::fs::remove_file(&path) {
            Ok(()) => crate::log_info("update", format!("已清理更新包 name={}", entry.file_name().to_string_lossy())),
            Err(error) => crate::log_warn("update", format!("更新包暂时删不掉，下次启动再清 error={error}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn scratch(name: &str) -> PathBuf {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("test-tmp")
            .join(format!("{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn only_nsis_installers_get_update_args() {
        assert_eq!(installer_args(Path::new("DawnTick-update.exe")), Some(NSIS_UPDATE_ARGS));
        assert_eq!(installer_args(Path::new("DawnTick-update.EXE")), Some(NSIS_UPDATE_ARGS));
        assert_eq!(installer_args(Path::new("DawnTick-update.msi")), None);
        assert_eq!(installer_args(Path::new("DawnTick-update")), None);
    }

    #[test]
    fn clear_updates_removes_files_and_keeps_subdirectories() {
        let dir = scratch("dt-clear-updates");
        let nested = dir.join("nested");
        std::fs::create_dir_all(&nested).expect("建测试目录");
        std::fs::write(dir.join("setup.exe"), b"abc").unwrap();
        std::fs::write(dir.join("portable.zip"), b"abc").unwrap();
        std::fs::write(nested.join("keep.txt"), b"abc").unwrap();
        clear_updates(&dir);
        assert!(!dir.join("setup.exe").exists());
        assert!(!dir.join("portable.zip").exists());
        assert!(nested.join("keep.txt").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn clear_updates_accepts_missing_directory() {
        let dir = scratch("dt-clear-missing");
        clear_updates(&dir);
        assert!(!dir.exists());
    }
}
