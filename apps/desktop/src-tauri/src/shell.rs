//! 交给系统打开：外部链接、日志目录。

use super::*;
use std::fs::create_dir_all;

/// 允许交给外部程序的链接：只有 http 与 https，且不含换行与引号。
pub(crate) fn external_url_is_allowed(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) {
        return false;
    }
    !url.chars().any(|item| item == '\r' || item == '\n' || item == '"')
}

/// 交给 shell 打开一个目标（链接或目录）。
#[cfg(windows)]
pub(crate) fn shell_open(target: &str, what: &str) -> Result<(), String> {
    shell_open_with(target, None, what)
}

/// 同 `shell_open`，可带命令行参数。
#[cfg(windows)]
pub(crate) fn shell_open_with(target: &str, parameters: Option<&str>, what: &str) -> Result<(), String> {
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let wide = |text: &str| -> Vec<u16> { text.encode_utf16().chain(std::iter::once(0)).collect() };
    let verb = wide("open");
    let file = wide(target);
    let parameters = parameters.map(wide);
    let result = unsafe {
        ShellExecuteW(
            0,
            verb.as_ptr(),
            file.as_ptr(),
            parameters.as_ref().map_or(std::ptr::null(), |text| text.as_ptr()),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if (result as isize) <= 32 {
        return Err(copy::shell::open_failed(what, result as isize));
    }
    Ok(())
}

/// 用系统默认浏览器打开链接；应用自身不加载该页面。
#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    if !external_url_is_allowed(&url) {
        return Err(copy::shell::HTTP_ONLY.to_string());
    }
    #[cfg(windows)]
    {
        shell_open(&url, copy::shell::OPEN_BROWSER)?;
        log_info("link", format!("已在默认浏览器打开链接 url={}", redact_url(&url)));
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err(copy::common::UNSUPPORTED_PLATFORM.to_string())
    }
}

/// 标准 Base64 解码；长度或字符不合法时返回 None。
pub(crate) fn decode_base64(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut buffer: u32 = 0;
    let mut bits = 0u32;
    for byte in text.bytes() {
        if byte == b'=' || byte.is_ascii_whitespace() {
            continue;
        }
        let value = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        } as u32;
        buffer = (buffer << 6) | value;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
            buffer &= (1 << bits) - 1;
        }
    }
    if bits >= 6 {
        return None;
    }
    Some(out)
}

/// 在资源管理器里打开日志目录，返回目录路径。
#[tauri::command]
pub fn open_log_dir() -> Result<String, String> {
    let dir = log_file_dir().ok_or_else(|| "无法定位日志目录".to_string())?;
    create_dir_all(&dir).map_err(|error| format!("创建日志目录失败: {error}"))?;
    #[cfg(windows)]
    {
        shell_open(&dir.to_string_lossy(), copy::shell::OPEN_LOG_DIR)?;
        log_debug("log", format!("已打开日志目录 dir={}", dir.display()));
    }
    Ok(dir.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn external_link_scheme_is_restricted() {
        assert!(external_url_is_allowed("https://github.com/muyangplus/dawn-tick-presets"));
        assert!(external_url_is_allowed("HTTP://example.com/issue/new?template=request-school.yml"));
        assert!(!external_url_is_allowed("file:///C:/Windows/System32"));
        assert!(!external_url_is_allowed("javascript:alert(1)"));
        assert!(!external_url_is_allowed("C:\\Windows\\System32\\calc.exe"));
        assert!(!external_url_is_allowed("https://example.com/\r\ncalc"));
        assert!(!external_url_is_allowed("https://example.com/\"quoted\""));
    }

    /// 标准 Base64 解码：导出整包时按二进制写盘用。
    #[test]
    fn base64_decode_roundtrip() {
        assert_eq!(decode_base64("aGVsbG8="), Some(b"hello".to_vec()));
        assert_eq!(
            decode_base64("5Lit5paH"),
            Some("中文".as_bytes().to_vec())
        );
        assert_eq!(decode_base64(""), Some(Vec::new()));
        assert_eq!(decode_base64("aGVs bG8=\n"), Some(b"hello".to_vec()));
        assert_eq!(decode_base64("不是base64"), None);
        assert_eq!(decode_base64("aGVsbG8"), Some(b"hello".to_vec()), "缺 padding 也能解");
    }
}
