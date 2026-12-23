//! 托盘图标与菜单。

use super::*;

/// 托盘「更新到 x」的菜单项 id。
pub(crate) const UPDATE_ITEM: &str = "open_update";
/// 点「更新到 x」后通知前端打开更新弹窗；与 `use-auto-update.ts` 一致。
const UPDATE_EVENT: &str = "tray-update";

/// 待更新的版本；None 时菜单里没有这一项。
static UPDATE_VERSION: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

pub(crate) fn update_version() -> Option<String> {
    UPDATE_VERSION.lock().ok().and_then(|version| version.clone())
}

/// 前端发现或忽略新版本时更新托盘菜单。
#[tauri::command]
pub fn set_tray_update(app: tauri::AppHandle, version: Option<String>) -> Result<(), String> {
    if let Ok(mut current) = UPDATE_VERSION.lock() {
        *current = version.map(|value| value.trim().to_string()).filter(|value| !value.is_empty());
    }
    reminder_actions::refresh_tray(&app)
}

/// Windows 的托盘提示最多 128 个 UTF-16 单元，含结尾的 0。
const TOOLTIP_MAX_UTF16: usize = 127;

/// 应用名一行，后面接前端给的课程；超长时截断并以省略号结尾，不切开一个字符。
fn tooltip_text(detail: Option<&str>) -> String {
    let full = match detail.map(str::trim).filter(|text| !text.is_empty()) {
        Some(text) => format!("{}\n{text}", copy::tray::TOOLTIP),
        None => copy::tray::TOOLTIP.to_string(),
    };
    if full.encode_utf16().count() <= TOOLTIP_MAX_UTF16 {
        return full;
    }
    let mut used = 1;
    let mut out: String = full
        .chars()
        .take_while(|ch| {
            used += ch.len_utf16();
            used <= TOOLTIP_MAX_UTF16
        })
        .collect();
    out.push('…');
    out
}

/// 前端在课表变化、上下课与零点时更新托盘图标的提示。
#[tauri::command]
pub fn set_tray_tooltip(app: tauri::AppHandle, text: Option<String>) -> Result<(), String> {
    // 托盘没建成时没有可更新的，状态由 tray_status 报告
    let Some(tray) = app.tray_by_id(reminder_actions::TRAY_ID) else {
        return Ok(());
    };
    tray.set_tooltip(Some(tooltip_text(text.as_deref()))).map_err(|error| error.to_string())
}

/// 常驻托盘（D29）：主窗口关闭时隐藏而不退出，紧凑条由托盘控制。
#[cfg(desktop)]
pub(crate) fn setup_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    use tauri::menu::Menu;
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    use tauri::{Emitter, Manager};

    let menu: Menu<_> = reminder_actions::build_menu(app)?;

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .tooltip(copy::tray::TOOLTIP)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            // 提醒子菜单的动作先交给 R-07 模块，其余仍是原有的窗口/退出命令
            if reminder_actions::handle_menu_event(app, event.id.as_ref()) {
                return;
            }
            match event.id.as_ref() {
                "show_main" => {
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                }
                UPDATE_ITEM => {
                    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
                        let _ = window.show();
                        let _ = window.unminimize();
                        let _ = window.set_focus();
                    }
                    if let Err(error) = app.emit_to(MAIN_WINDOW, UPDATE_EVENT, ()) {
                        log_error("update", format!("托盘更新动作发送失败 error={error}"));
                    }
                }
                "show_mini" => {
                    if let Some(window) = ensure_mini(app) {
                        let _ = window.show();
                    }
                }
                "hide_mini" => {
                    if let Some(window) = app.get_webview_window("mini") {
                        let _ = window.hide();
                    }
                }
                "quit" => {
                    // 退出前补一次落盘，避免最后 500ms 内的移动/缩放随防抖一起丢掉
                    if let Some(main) = app.get_webview_window(MAIN_WINDOW) {
                        save_geometry_now(&main);
                    }
                    app.exit(0)
                }
                _ => {}
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let Some(window) = ensure_mini(tray.app_handle()) else {
                    return;
                };
                let visible = window.is_visible().unwrap_or(false);
                if visible {
                    let _ = window.hide();
                } else {
                    let _ = window.show();
                }
            }
        });

    let mut icon_source = "none".to_string();
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
        icon_source = format!("window-icon {}x{}", icon.width(), icon.height());
    }
    match builder.build(app) {
        Ok(_) => {
            log_debug("app", format!("托盘已创建 icon={icon_source}"));
            if let Ok(mut state) = TRAY_STATE.lock() {
                *state = Some((true, icon_source));
            }
            Ok(())
        }
        Err(error) => {
            log_error("app", format!("托盘创建失败 icon={icon_source} error={error}"));
            if let Ok(mut state) = TRAY_STATE.lock() {
                *state = Some((false, format!("{icon_source} / {error}")));
            }
            Err(error)
        }
    }
}

/// 托盘当前状态，供界面显示，避免靠猜。
#[tauri::command]
pub fn tray_status() -> serde_json::Value {
    let (created, detail) = TRAY_STATE
        .lock()
        .ok()
        .and_then(|state| state.clone())
        .unwrap_or((false, copy::tray::NOT_INITIALIZED.to_string()));
    serde_json::json!({ "created": created, "detail": detail })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utf16_len(text: &str) -> usize {
        text.encode_utf16().count()
    }

    /// 应用名与换行之后还剩的 UTF-16 单元。
    fn room() -> usize {
        TOOLTIP_MAX_UTF16 - utf16_len(copy::tray::TOOLTIP) - 1
    }

    #[test]
    fn tooltip_without_detail_is_app_name() {
        for detail in [None, Some(""), Some(" \n ")] {
            assert_eq!(tooltip_text(detail), copy::tray::TOOLTIP);
        }
    }

    #[test]
    fn tooltip_puts_detail_below_app_name() {
        let detail = "正在上课：高等数学，09:40 下课\n暂无后续课程";
        let expected = format!("{}\n{detail}", copy::tray::TOOLTIP);
        assert_eq!(tooltip_text(Some(detail)), expected);
        assert_eq!(tooltip_text(Some(&format!("  {detail}\n"))), expected);
    }

    #[test]
    fn tooltip_is_cut_only_past_the_limit() {
        let fits = "课".repeat(room());
        let text = tooltip_text(Some(&fits));
        assert_eq!(text, format!("{}\n{fits}", copy::tray::TOOLTIP));
        assert_eq!(utf16_len(&text), TOOLTIP_MAX_UTF16);

        let cut = tooltip_text(Some(&"课".repeat(room() + 1)));
        assert_eq!(cut, format!("{}\n{}…", copy::tray::TOOLTIP, "课".repeat(room() - 1)));
        assert_eq!(utf16_len(&cut), TOOLTIP_MAX_UTF16);
    }

    /// 占两个 UTF-16 单元的字符放不下时整个去掉。
    #[test]
    fn tooltip_keeps_surrogate_pairs_whole() {
        for prefix in ["", "a"] {
            let text = tooltip_text(Some(&format!("{prefix}{}", "😀".repeat(TOOLTIP_MAX_UTF16))));
            let kept = (room() - 1 - prefix.len()) / 2;
            assert_eq!(text, format!("{}\n{prefix}{}…", copy::tray::TOOLTIP, "😀".repeat(kept)));
            assert!(utf16_len(&text) <= TOOLTIP_MAX_UTF16);
        }
    }
}
