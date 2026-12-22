//! 便携版自动更新：解压 zip 到数据目录、生成「退出后覆盖 exe 并重启」的脚本。
//!
//! 便携版没有安装程序，只能由外部进程替换正在运行的 exe。流程：
//! 1. 前端下载 zip 并通过 SHA-256 校验后调用 `prepare_portable_update`；
//! 2. 这里校验 zip 必须含 `DawnTick.exe`、拒绝路径穿越，解压到 `<数据目录>/update-staging/`；
//! 3. 在 `%TEMP%` 生成批处理脚本：新 exe 复制到目标目录 → 等旧进程释放 exe → 改名顶替 → `start`
//!    → 删除脚本与暂存目录；替换失败时重新启动原来的 exe。脚本以无窗口的独立进程启动，路径经环境变量传入；
//! 4. 前端随后调用 `exit_for_update` 退出应用（不能先重启旧进程，否则旧二进制会重新占用文件）。
//!
//! 安全边界：zip 只允许来自临时目录或数据目录（与 `updater::run_installer` 同一白名单思路），
//! 包内只取 `DawnTick.exe` 覆盖当前程序，不执行包内其它文件。

use std::fs::File;
use std::path::{Component, Path, PathBuf};

/// 便携包里的程序名：发布流程把可执行文件重命名为它再打包。
pub const PORTABLE_EXE_NAME: &str = "DawnTick.exe";
/// 解压目录名：数据目录下的子目录，每次更新清空重建。
const STAGING_DIR_NAME: &str = "update-staging";
/// 等旧进程释放 exe 的最长轮次（每轮约 1 秒）：自动退出失败时给用户留手动退出的时间。
const WAIT_ROUNDS: u32 = 300;
/// 新 exe 复制到目标目录的最多轮次（每轮约 1 秒）：也覆盖了旧进程退出所需的时间。
const COPY_ROUNDS: u32 = 10;

/// zip 条目名 → 安全相对路径：拒绝绝对路径、盘符、`..` 与空名。
pub fn entry_relative_path(name: &str) -> Result<PathBuf, String> {
    let text = name.trim();
    if text.is_empty() {
        return Err(crate::copy::update::PORTABLE_EMPTY_NAME.to_string());
    }
    // 统一分隔符后再拆组件：Windows 上 `/` 与 `\` 混用也必须全部识别
    let normalized = text.replace('\\', "/");
    let bytes = normalized.as_bytes();
    if normalized.starts_with('/')
        || (bytes.len() >= 2 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic())
    {
        return Err(crate::copy::update::portable_bad_path(name));
    }
    let mut safe = PathBuf::new();
    for component in Path::new(&normalized).components() {
        match component {
            Component::Normal(part) => safe.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(crate::copy::update::portable_bad_path(name));
            }
        }
    }
    if safe.as_os_str().is_empty() {
        return Err(crate::copy::update::portable_bad_path(name));
    }
    Ok(safe)
}

/// 解压便携包到 `staging`（先清空重建），返回解出来的 `DawnTick.exe` 路径。
///
/// 先整体校验条目再落盘：缺 exe 或存在穿越条目时不在磁盘上留下半成品。
pub fn extract_portable_zip(zip_path: &Path, staging: &Path) -> Result<PathBuf, String> {
    if staging.exists() {
        std::fs::remove_dir_all(staging).map_err(crate::copy::update::clear_staging_failed)?;
    }
    std::fs::create_dir_all(staging).map_err(crate::copy::update::create_staging_failed)?;

    let file = File::open(zip_path).map_err(crate::copy::update::portable_open_failed)?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(crate::copy::update::portable_not_zip)?;

    let mut planned: Vec<(usize, PathBuf, bool)> = Vec::new();
    let mut exe_entry: Option<PathBuf> = None;
    for index in 0..archive.len() {
        let entry = archive
            .by_index(index)
            .map_err(crate::copy::update::portable_entry_failed)?;
        let relative = entry_relative_path(entry.name())?;
        let is_dir = entry.is_dir();
        if !is_dir {
            let named_exe = relative
                .file_name()
                .map(|name| name.to_string_lossy().eq_ignore_ascii_case(PORTABLE_EXE_NAME))
                .unwrap_or(false);
            if named_exe {
                exe_entry = Some(relative.clone());
            }
        }
        planned.push((index, relative, is_dir));
    }
    let exe_entry = exe_entry.ok_or_else(|| crate::copy::update::portable_missing_exe(PORTABLE_EXE_NAME))?;

    for (index, relative, is_dir) in planned {
        let mut entry = archive
            .by_index(index)
            .map_err(crate::copy::update::portable_entry_failed)?;
        let target = staging.join(&relative);
        if is_dir {
            std::fs::create_dir_all(&target).map_err(crate::copy::update::create_dir_failed)?;
            continue;
        }
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(crate::copy::update::create_dir_failed)?;
        }
        let mut output = File::create(&target).map_err(crate::copy::update::write_staged_failed)?;
        std::io::copy(&mut entry, &mut output)
            .map_err(crate::copy::update::extract_failed)?;
    }

    let exe = staging.join(&exe_entry);
    if !exe.is_file() {
        return Err(crate::copy::update::extracted_exe_missing(PORTABLE_EXE_NAME));
    }
    Ok(exe)
}

/// 脚本读取路径用的环境变量。路径不写进脚本正文：cmd.exe 按系统 OEM 代码页读批处理，
/// 中文路径写进去会乱码；变量值只展开一次，路径里的 `%` 也不会被二次解释。
const ENV_SOURCE: &str = "DAWNTICK_UPDATE_SRC";
const ENV_TARGET: &str = "DAWNTICK_UPDATE_DST";
const ENV_STAGING: &str = "DAWNTICK_UPDATE_STAGING";

/// 替换脚本用到的环境变量：暂存的新 exe、当前 exe、暂存目录。
pub fn update_env<'a>(exe: &'a Path, staged_exe: &'a Path, staging: &'a Path) -> [(&'static str, &'a Path); 3] {
    [(ENV_SOURCE, staged_exe), (ENV_TARGET, exe), (ENV_STAGING, staging)]
}

/// 生成替换脚本：新 exe 先落到目标目录 → 等旧进程退出 → 改名顶替 → 启动 → 清理。
///
/// - 正文只含 ASCII，路径全部取自 `update_env` 的变量，且都在引号里（`&`、括号、空格不会断开命令）；
/// - 先复制成 `<exe>.new` 再改名：磁盘满或复制中断时当前 exe 保持完整；
/// - 替换失败时重新启动原来的 exe，不让应用退出后就此消失。
pub fn update_script() -> String {
    format!(
        "@echo off\r\n\
setlocal EnableExtensions DisableDelayedExpansion\r\n\
rem copy next to the target first, so a failed copy never damages the current exe\r\n\
for /l %%i in (1,1,{COPY_ROUNDS}) do (\r\n\
  copy /b /y \"%{ENV_SOURCE}%\" \"%{ENV_TARGET}%.new\" >nul 2>nul && goto copied\r\n\
  ping -n 2 127.0.0.1 >nul\r\n\
)\r\n\
goto failed\r\n\
:copied\r\n\
rem the running exe is locked until the old process exits: retry once per second\r\n\
for /l %%i in (1,1,{WAIT_ROUNDS}) do (\r\n\
  move /y \"%{ENV_TARGET}%.new\" \"%{ENV_TARGET}%\" >nul 2>nul && goto replaced\r\n\
  ping -n 2 127.0.0.1 >nul\r\n\
)\r\n\
goto failed\r\n\
:replaced\r\n\
start \"\" \"%{ENV_TARGET}%\"\r\n\
goto cleanup\r\n\
:failed\r\n\
rem keep running the old version\r\n\
del /q \"%{ENV_TARGET}%.new\" >nul 2>nul\r\n\
start \"\" \"%{ENV_TARGET}%\"\r\n\
:cleanup\r\n\
rmdir /s /q \"%{ENV_STAGING}%\" >nul 2>nul\r\n\
(goto) 2>nul & del \"%~f0\"\r\n"
    )
}

/// 脚本名里的随机段：进程号 + 纳秒时间戳，避免与上一次残留的脚本重名。
fn random_suffix() -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or(0);
    format!("{:x}{:x}", std::process::id(), nanos)
}

/// 暂存目录：数据目录下的 `update-staging`。
pub fn staging_dir(data_dir: &Path) -> PathBuf {
    data_dir.join(STAGING_DIR_NAME)
}

/// 以独立、无窗口的进程启动脚本：本进程退出不会带走它。
#[cfg(windows)]
fn launch_script(script: &Path, env: &[(&str, &Path)]) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    /// `CREATE_NO_WINDOW`：不弹控制台窗口。
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    // GUI 程序没有控制台，继承的标准句柄可能是无效句柄；必须显式给 null 句柄，
    // 否则 CreateProcess 会以 ERROR_INVALID_HANDLE（os error 6）失败（用户实际报错）。
    let failed = |error: std::io::Error| crate::copy::update::script_launch_failed(error, script.to_string_lossy());
    let (Some(dir), Some(name)) = (script.parent(), script.file_name()) else {
        return Err(failed(std::io::ErrorKind::InvalidInput.into()));
    };
    let mut command = std::process::Command::new("cmd.exe");
    // 用工作目录 + 纯 ASCII 文件名定位脚本：临时目录（用户名）里的 `&`、`%` 不进命令行
    command
        .arg("/D")
        .arg("/C")
        .arg(format!(".\\{}", name.to_string_lossy()))
        .current_dir(dir)
        .envs(env.iter().copied())
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .creation_flags(CREATE_NO_WINDOW);
    command
        .spawn()
        .map(|_| ())
        .map_err(failed)
}

#[cfg(not(windows))]
fn launch_script(_script: &Path, _env: &[(&str, &Path)]) -> Result<(), String> {
    Err(crate::copy::update::PORTABLE_UNSUPPORTED.to_string())
}

/// 准备便携版更新：校验 zip 来源 → 解压到暂存目录 → 生成并启动替换脚本。
///
/// 返回脚本路径，前端据此提示「应用将退出并自动替换」。此时**不要**重启旧进程：
/// 旧二进制会重新占用 exe，脚本永远覆盖不了。
#[tauri::command]
pub async fn prepare_portable_update(name: String, sha256: String) -> Result<String, String> {
    // 解压整个便携包：放到阻塞线程池，界面不卡
    tauri::async_runtime::spawn_blocking(move || prepare_portable_update_blocking(name, sha256))
        .await
        .map_err(crate::copy::common::background_task_failed)?
}

fn prepare_portable_update_blocking(name: String, sha256: String) -> Result<String, String> {
    // 只接受暂存目录里、哈希一致的 zip（见 fs_commands）
    let zip_path = crate::fs_commands::resolve_staged(&crate::fs_commands::updates_dir(), &name, &sha256, &["zip"])?;
    let exe = std::env::current_exe().map_err(crate::copy::common::program_path_failed)?;
    let staging = staging_dir(&crate::data_dir());
    let staged_exe = extract_portable_zip(&zip_path, &staging)?;
    let script = std::env::temp_dir().join(format!("dawn-tick-update-{}.cmd", random_suffix()));
    std::fs::write(&script, update_script())
        .map_err(crate::copy::update::script_write_failed)?;
    launch_script(&script, &update_env(&exe, &staged_exe, &staging))?;
    crate::log_info(
        "update",
        format!(
            "便携版更新已就绪 script={} staging={} exe={}",
            script.to_string_lossy(),
            staging.to_string_lossy(),
            staged_exe.to_string_lossy()
        ),
    );
    Ok(script.to_string_lossy().to_string())
}

/// 退出应用，让安装程序或便携替换脚本接手；退出前保存窗口位置。
#[tauri::command]
pub fn exit_for_update(app: tauri::AppHandle) -> Result<(), String> {
    crate::log_info("update", "退出应用以完成更新");
    {
        use tauri::Manager;
        if let Some(main) = app.get_webview_window(crate::MAIN_WINDOW) {
            crate::save_geometry_now(&main);
        }
    }
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn scratch_dir(name: &str) -> PathBuf {
        // 不用系统临时目录：CI/沙箱对 %TEMP% 的写权限不稳定，测试目录放在 target 下
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("test-tmp")
            .join(format!("{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("应能建测试目录");
        dir
    }

    /// 用真实 zip 写包：测试只依赖 zip 读写，不碰发布流程。
    fn write_zip(path: &Path, entries: &[(&str, &[u8])]) -> PathBuf {
        let file = File::create(path).expect("应能建 zip");
        let mut writer = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (name, bytes) in entries {
            writer.start_file(*name, options).expect("应能写入 zip 条目");
            writer.write_all(bytes).expect("应能写 zip 内容");
        }
        writer.finish().expect("应能结束 zip");
        path.to_path_buf()
    }

    #[test]
    fn extracts_package_with_portable_exe() {
        let dir = scratch_dir("portable-extract");
        let zip = write_zip(
            &dir.join("DawnTick-update.zip"),
            &[
                ("DawnTick.exe", b"MZ-new-binary"),
                ("README-portable.txt", b"portable"),
            ],
        );
        let staging = dir.join("update-staging");
        let exe = extract_portable_zip(&zip, &staging).expect("应能解压");
        assert_eq!(exe, staging.join(PORTABLE_EXE_NAME));
        assert_eq!(std::fs::read(&exe).expect("应能读 exe"), b"MZ-new-binary");
        assert!(staging.join("README-portable.txt").is_file());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn extraction_rebuilds_stale_staging_dir() {
        let dir = scratch_dir("portable-clean-staging");
        let stale = dir.join("update-staging").join("old.txt");
        std::fs::create_dir_all(stale.parent().expect("应有父目录")).expect("应能建目录");
        std::fs::write(&stale, b"stale").expect("应能写文件");
        let zip = write_zip(&dir.join("update.zip"), &[("DawnTick.exe", b"MZ")]);
        let staging = dir.join("update-staging");
        extract_portable_zip(&zip, &staging).expect("应能解压");
        assert!(!staging.join("old.txt").exists(), "旧暂存内容应被清空");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn script_failure_restarts_old_exe() {
        let script = update_script();
        let failed = script.split(":failed\r\n").nth(1).expect("应有失败分支");
        let failed = failed.split(":cleanup").next().unwrap();
        assert!(failed.contains("start \"\" \"%DAWNTICK_UPDATE_DST%\""), "{failed}");
        assert!(!script.contains("del /q \"%DAWNTICK_UPDATE_DST%\""), "不能删掉原 exe");
    }

    #[test]
    fn script_quotes_every_path() {
        // 目录名里的 & 和空格只有在引号里才是普通字符
        for line in update_script().lines() {
            for (at, _) in line.match_indices("%DAWNTICK_UPDATE_") {
                assert_eq!(line[..at].matches('"').count() % 2, 1, "路径没加引号：{line}");
            }
        }
    }

    #[test]
    fn extraction_rejects_package_without_exe() {
        let dir = scratch_dir("portable-no-exe");
        let zip = write_zip(
            &dir.join("update.zip"),
            &[("README-portable.txt", b"portable")],
        );
        let error = extract_portable_zip(&zip, &dir.join("staging")).expect_err("缺 exe 应拒绝");
        assert!(error.contains(PORTABLE_EXE_NAME), "{error}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn extraction_rejects_path_traversal_entries() {
        let dir = scratch_dir("portable-traversal");
        let zip = write_zip(
            &dir.join("update.zip"),
            &[
                ("DawnTick.exe", b"MZ"),
                ("../evil.txt", b"pwned"),
            ],
        );
        let staging = dir.join("staging");
        let error = extract_portable_zip(&zip, &staging).expect_err("穿越条目应拒绝");
        assert!(error.contains("非法路径"), "{error}");
        assert!(
            !dir.join("evil.txt").exists(),
            "穿越目标不能写到暂存目录之外"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn entry_names_are_validated() {
        assert_eq!(
            entry_relative_path("DawnTick.exe").expect("普通文件名应允许"),
            PathBuf::from("DawnTick.exe")
        );
        assert_eq!(
            entry_relative_path("sub/README-portable.txt").expect("子目录应允许"),
            PathBuf::from("sub").join("README-portable.txt")
        );
        for name in [
            "",
            "   ",
            "../evil.txt",
            "sub/../../evil.txt",
            "/etc/passwd",
            r"C:\Windows\evil.txt",
            "..\\evil.txt",
        ] {
            assert!(
                entry_relative_path(name).is_err(),
                "{name:?} 应被拒绝"
            );
        }
    }

    #[test]
    fn script_replaces_exe_and_cleans_up() {
        let script = update_script();
        assert!(script.contains("copy /b /y \"%DAWNTICK_UPDATE_SRC%\" \"%DAWNTICK_UPDATE_DST%.new\""), "{script}");
        assert!(script.contains("move /y \"%DAWNTICK_UPDATE_DST%.new\" \"%DAWNTICK_UPDATE_DST%\""), "{script}");
        assert!(script.contains("start \"\" \"%DAWNTICK_UPDATE_DST%\""), "{script}");
        assert!(script.contains("rmdir /s /q"), "{script}");
        assert!(script.contains("del \"%~f0\""), "{script}");
        assert!(script.contains(&format!("for /l %%i in (1,1,{WAIT_ROUNDS})")), "{script}");
    }

    #[test]
    fn script_takes_paths_from_environment() {
        // 路径含中文、`%`、`&` 时都不进脚本正文，由环境变量原样带过去
        let exe = Path::new(r"D:\软件\100%&晓刻\DawnTick.exe");
        let staged = Path::new(r"D:\软件\100%&晓刻\update-staging\DawnTick.exe");
        let staging = Path::new(r"D:\软件\100%&晓刻\update-staging");
        assert!(update_script().is_ascii());
        assert_eq!(
            update_env(exe, staged, staging),
            [("DAWNTICK_UPDATE_SRC", staged), ("DAWNTICK_UPDATE_DST", exe), ("DAWNTICK_UPDATE_STAGING", staging)]
        );
    }
}
