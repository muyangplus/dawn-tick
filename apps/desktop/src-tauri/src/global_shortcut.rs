//! 系统级全局快捷键：在其他程序里唤出主窗口或快速加待办。
//!
//! 按键与开关都存在前端设置里，启动和改动后由前端整组下发；这里只负责注册与响应。

use super::*;

/// 快捷入口事件名，与前端 `lib/native.ts` 的 `QUICK_ACTION_EVENT` 逐字一致。负载是动作名。
#[cfg(windows)]
const QUICK_ACTION_EVENT: &str = "quick-action";
/// 只唤出窗口的动作，不通知前端。
#[cfg(windows)]
const SHOW_ACTION: &str = "show";

/// 一项绑定：`action` 为 `show` 或前端的快捷入口动作，`keys` 形如 `Ctrl+Alt+K`。
#[derive(Debug, serde::Deserialize)]
pub struct ShortcutBinding {
    pub action: String,
    pub keys: String,
}

/// 注册失败的一项，多数是按键已被其他程序占用。
#[derive(Debug, serde::Serialize)]
pub struct ShortcutFailure {
    pub action: String,
    pub error: String,
}

/// 用新的一组替换已注册的全部快捷键，返回注册失败的项；空数组即全部停用。
#[tauri::command]
pub async fn set_global_shortcuts(
    app: tauri::AppHandle,
    bindings: Vec<ShortcutBinding>,
) -> Result<Vec<ShortcutFailure>, String> {
    #[cfg(windows)]
    {
        replace_all(&app, bindings)
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        if bindings.is_empty() {
            return Ok(Vec::new());
        }
        Err(copy::common::UNSUPPORTED_PLATFORM.to_string())
    }
}

#[cfg(windows)]
fn replace_all(app: &tauri::AppHandle, bindings: Vec<ShortcutBinding>) -> Result<Vec<ShortcutFailure>, String> {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

    let manager = app.global_shortcut();
    manager.unregister_all().map_err(|error| error.to_string())?;
    let mut failures = Vec::new();
    let mut registered = 0;
    for ShortcutBinding { action, keys } in bindings {
        let target = action.clone();
        let result = manager.on_shortcut(keys.as_str(), move |app, _, event| {
            // 松开时也会回调一次
            if event.state == ShortcutState::Pressed {
                trigger(app, &target);
            }
        });
        match result {
            Ok(()) => registered += 1,
            Err(error) => {
                log_warn("app", format!("全局快捷键注册失败 action={action} keys={keys} error={error}"));
                failures.push(ShortcutFailure { action, error: error.to_string() });
            }
        }
    }
    log_info("app", format!("全局快捷键已更新 registered={registered} failed={}", failures.len()));
    Ok(failures)
}

#[cfg(windows)]
fn trigger(app: &tauri::AppHandle, action: &str) {
    use tauri::{Emitter, Manager};

    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        log_warn("app", format!("全局快捷键没有可用的主窗口 action={action}"));
        return;
    };
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
    if action == SHOW_ACTION {
        return;
    }
    if let Err(error) = app.emit_to(MAIN_WINDOW, QUICK_ACTION_EVENT, action) {
        log_error("app", format!("全局快捷键动作发送失败 action={action} error={error}"));
    }
}
