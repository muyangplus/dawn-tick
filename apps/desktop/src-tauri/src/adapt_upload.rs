//! 学校适配信息的提交：正式安装包在这里附上来源验证，自己编译的不带，也能提交。
//!
//! 地址写死，不提供通用的签名能力；约定见 `docs/design/adapt.contract.md`。
//! 密钥只在发布流程的打包步骤里给出，不写日志。

use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};
use std::time::Duration;
use tauri_plugin_http::reqwest;

use crate::copy;

const ENDPOINT: &str = "https://www.muyangplus.top/give/dawn-tick/school";
const MAX_BODY_BYTES: usize = 64 * 1024;
const MAX_REPLY_BYTES: usize = 4 * 1024;

/// 发布流程给出的三项，缺一项就不带验证。
struct Origin<'a> {
    /// `<版本>/<平台>`
    from: &'a str,
    key: [u8; 32],
    header: &'a str,
}

fn embedded_origin() -> Option<Origin<'static>> {
    origin_from(
        option_env!("DT_GIVE_FROM"),
        option_env!("DT_GIVE_KEY"),
        option_env!("DT_GIVE_HEADER"),
    )
}

fn origin_from<'a>(from: Option<&'a str>, key: Option<&str>, header: Option<&'a str>) -> Option<Origin<'a>> {
    let from = from.filter(|value| !value.is_empty())?;
    let header = header.filter(|value| !value.is_empty())?;
    Some(Origin { from, key: decode_key(key?)?, header })
}

fn decode_key(hex: &str) -> Option<[u8; 32]> {
    if hex.len() != 64 || !hex.is_ascii() {
        return None;
    }
    let mut out = [0u8; 32];
    for (index, slot) in out.iter_mut().enumerate() {
        *slot = u8::from_str_radix(&hex[index * 2..index * 2 + 2], 16).ok()?;
    }
    Some(out)
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// 验证头的值：来源、时间、随机数、签名，以分号相连。
fn signed_value(origin: &Origin, time: i64, nonce: &str, body: &[u8]) -> String {
    let digest = to_hex(&Sha256::digest(body));
    let text = format!("give1\ndawn-tick/school\n{}\n{time}\n{nonce}\n{digest}", origin.from);
    let mut mac = Hmac::<Sha256>::new_from_slice(&origin.key).expect("HMAC 接受任意长度的密钥");
    mac.update(text.as_bytes());
    let sign = to_hex(&mac.finalize().into_bytes());
    format!("{};{time};{nonce};{sign}", origin.from)
}

fn fresh_nonce() -> Result<String, String> {
    let mut bytes = [0u8; 16];
    getrandom::getrandom(&mut bytes).map_err(copy::adapt::send_failed)?;
    Ok(to_hex(&bytes))
}

#[derive(serde::Serialize)]
pub struct AdaptReply {
    status: u16,
    body: String,
}

/// 提交一份适配信息；`now` 是界面刚取到的服务器时间（秒）。
#[tauri::command]
pub async fn submit_adapt_pack(body: String, now: i64) -> Result<AdaptReply, String> {
    if body.len() > MAX_BODY_BYTES {
        return Err(copy::adapt::TOO_LARGE.to_string());
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(copy::adapt::send_failed)?;
    let mut request = client.post(ENDPOINT).header("Content-Type", "application/json");
    if let Some(origin) = embedded_origin() {
        let value = signed_value(&origin, now, &fresh_nonce()?, body.as_bytes());
        request = request.header(origin.header, value);
    }
    let mut response = request.body(body).send().await.map_err(copy::adapt::send_failed)?;
    let status = response.status().as_u16();
    let mut reply = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(copy::adapt::send_failed)? {
        reply.extend_from_slice(&chunk);
        if reply.len() > MAX_REPLY_BYTES {
            reply.truncate(MAX_REPLY_BYTES);
            break;
        }
    }
    Ok(AdaptReply { status, body: String::from_utf8_lossy(&reply).into_owned() })
}

#[cfg(test)]
mod tests {
    use super::*;

    const RELEASE_KEY: &str = "42f98439aeab09d9743f55ccd192eb6c6c0250ba1b095c89d8cc346a4075688d";
    const BETA_KEY: &str = "bcb9ccf719356ec6dc2bf054ceef95b31c8b08f58cd2aa312a16c5bd5709fee6";
    const HEADER: &str = "X-Example";
    const TIME: i64 = 1_798_261_200;
    const NONCE: &str = "00000000000000000000000000000001";
    const BODY: &[u8] = br#"{"version":1}"#;

    #[test]
    fn signed_value_matches_shared_vectors() {
        let cases = [
            ("0.17.0/windows", RELEASE_KEY, "7d2fa0fbb7ffd8a729fd14b897f10fe4792b1c0bdd4d1242bec0a6a4e6251d75"),
            ("0.17.0-beta.1/windows", BETA_KEY, "be7b7a41a568b6bb2259a371cb5f86d70b5acb40d3d8ca6e243c9d781971b057"),
        ];
        for (from, key, sign) in cases {
            let origin = origin_from(Some(from), Some(key), Some(HEADER)).expect("三项齐全");
            assert_eq!(origin.header, HEADER);
            assert_eq!(signed_value(&origin, TIME, NONCE, BODY), format!("{from};{TIME};{NONCE};{sign}"));
        }
    }

    #[test]
    fn origin_needs_all_three_values() {
        let from = Some("0.17.0/windows");
        let key = Some(RELEASE_KEY);
        let header = Some(HEADER);
        assert!(origin_from(from, key, header).is_some());
        assert!(origin_from(None, key, header).is_none());
        assert!(origin_from(from, None, header).is_none());
        assert!(origin_from(from, key, None).is_none());
        // 发布流程没给值时环境变量可能是空串
        assert!(origin_from(Some(""), key, header).is_none());
        assert!(origin_from(from, Some(""), header).is_none());
        assert!(origin_from(from, key, Some("")).is_none());
    }

    #[test]
    fn malformed_key_is_rejected() {
        let too_long = format!("{RELEASE_KEY}00");
        let not_hex = format!("zz{}", &RELEASE_KEY[2..]);
        let not_ascii = format!("é{}", &RELEASE_KEY[2..]);
        for key in [&RELEASE_KEY[..63], &RELEASE_KEY[..62], &too_long, &not_hex, &not_ascii] {
            assert!(origin_from(Some("0.17.0/windows"), Some(key), Some(HEADER)).is_none(), "{key}");
        }
    }

    #[test]
    fn default_build_has_no_origin() {
        assert!(embedded_origin().is_none());
    }

    #[test]
    fn nonce_is_fresh_hex() {
        let first = fresh_nonce().unwrap();
        assert_eq!(first.len(), 32);
        assert!(first.bytes().all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)));
        assert_ne!(first, fresh_nonce().unwrap());
    }
}
