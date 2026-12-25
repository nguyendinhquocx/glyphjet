// settings.rs — tauri-plugin-store read/write.
// Schema theo ARCHITECTURE 4.3: hotkey, launch_on_startup, popup_position, last_type, last_category.
// Đợt 2 (SPEC-2026-12-14 Task 9) thêm pin_on_open + last_picker_view — MỖI
// field mới có serde default riêng để settings cũ thiếu field vẫn load
// nguyên vẹn (thêm field trần làm hỏng cả struct và mất toàn bộ settings).

use serde::{Deserialize, Deserializer, Serialize};
use std::collections::BTreeMap;
use tauri::{AppHandle, Runtime};
use tauri_plugin_store::StoreExt;

const STORE_FILE: &str = "settings.json";

fn default_pin_on_open() -> bool {
    true
}

fn default_last_picker_view() -> String {
    "glyphs".to_string()
}

fn default_page_x_ratio() -> f32 {
    0.5
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LastPdf {
    pub path: String,
    pub page: u32,
    pub scroll_ratio: f32,
    #[serde(default)]
    pub page_ratio: f32,
    #[serde(default = "default_page_x_ratio")]
    pub page_x_ratio: f32,
    pub zoom: f32,
    #[serde(default)]
    pub at: u64,
}

fn normalize_last_pdf(mut pdf: LastPdf) -> Option<LastPdf> {
    if pdf.path.trim().is_empty()
        || pdf.page == 0
        || !pdf.scroll_ratio.is_finite()
        || !(0.0..=1.0).contains(&pdf.scroll_ratio)
        || !pdf.zoom.is_finite()
        || pdf.zoom <= 0.0
    {
        return None;
    }
    pdf.page_ratio = if pdf.page_ratio.is_finite() {
        pdf.page_ratio.clamp(0.0, 1.0)
    } else {
        0.0
    };
    pdf.page_x_ratio = if pdf.page_x_ratio.is_finite() {
        pdf.page_x_ratio.clamp(0.0, 1.0)
    } else {
        0.5
    };
    Some(pdf)
}

fn deserialize_last_pdf_tolerant<'de, D>(deserializer: D) -> Result<Option<LastPdf>, D::Error>
where
    D: Deserializer<'de>,
{
    match Option::<LastPdf>::deserialize(deserializer) {
        Ok(Some(pdf)) => Ok(normalize_last_pdf(pdf)),
        Ok(None) | Err(_) => Ok(None),
    }
}

/// J27: tiến độ theo từng file — lọc entry hỏng từng phần (không drop cả map), giữ nguyên phần hợp lệ.
fn deserialize_pdf_progress_tolerant<'de, D>(deserializer: D) -> Result<BTreeMap<String, LastPdf>, D::Error>
where
    D: Deserializer<'de>,
{
    let raw = match BTreeMap::<String, serde_json::Value>::deserialize(deserializer) {
        Ok(map) => map,
        Err(_) => return Ok(BTreeMap::new()),
    };
    Ok(raw
        .into_iter()
        .filter_map(|(key, value)| {
            let pdf = serde_json::from_value::<LastPdf>(value).ok()?;
            normalize_last_pdf(pdf).map(|pdf| (key, pdf))
        })
        .collect())
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Settings {
    pub hotkey: String,
    pub launch_on_startup: bool,
    pub popup_position: String,
    pub last_type: String,
    pub last_category: String,
    #[serde(default = "default_pin_on_open")]
    pub pin_on_open: bool,
    #[serde(default = "default_last_picker_view")]
    pub last_picker_view: String,
    #[serde(default, deserialize_with = "deserialize_last_pdf_tolerant")]
    pub last_pdf: Option<LastPdf>,
    /// J27: tiến độ theo từng file (LRU cap 12 ở TS; Rust chỉ lọc entry hỏng).
    #[serde(default, deserialize_with = "deserialize_pdf_progress_tolerant")]
    pub pdf_progress: BTreeMap<String, LastPdf>,
    /// Field lạ (của phiên bản khác) phải sống sót qua round-trip:
    /// thiếu flatten thì Rust bỏ chúng và lần save đầu tiên xoá sạch.
    #[serde(flatten)]
    pub extra: BTreeMap<String, serde_json::Value>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            hotkey: "Alt+;".to_string(),
            launch_on_startup: true,
            popup_position: "center".to_string(),
            last_type: "emoji".to_string(),
            last_category: "smileys".to_string(),
            pin_on_open: true,
            last_picker_view: "glyphs".to_string(),
            last_pdf: None,
            pdf_progress: BTreeMap::new(),
            extra: BTreeMap::new(),
        }
    }
}

/// Load store nếu đã có hoặc tạo nó ở first-run. get_store() không dùng được ở
/// đây vì nó chỉ trả store đã mở, làm frontend trắng ngay lần chạy đầu.
pub fn load_or_default<R: Runtime>(app: &AppHandle<R>) -> Settings {
    let store = match app.store(STORE_FILE) {
        Ok(store) => store,
        Err(error) => {
            eprintln!("[glyphjet] WARN: cannot open settings store: {error}");
            return Settings::default();
        }
    };

    match store.get("settings") {
        Some(raw) => match serde_json::from_value::<Settings>(raw) {
            Ok(settings) => settings,
            Err(error) => {
                eprintln!("[glyphjet] WARN: invalid settings; using defaults: {error}");
                Settings::default()
            }
        },
        None => Settings::default(),
    }
}

/// Persist settings. Store mở/tạo atomically qua `store()`, không phụ thuộc
/// thứ tự startup của plugin hay một store cache có sẵn.
pub fn save<R: Runtime>(app: &AppHandle<R>, settings: &Settings) -> Result<(), String> {
    let store = app.store(STORE_FILE).map_err(|error| error.to_string())?;
    store.set(
        "settings",
        serde_json::to_value(settings).map_err(|error| error.to_string())?,
    );
    store.save().map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Settings cũ (trước đợt 2) thiếu pin_on_open/last_picker_view phải
    /// load nguyên vẹn hotkey/startup/category và nhận mặc định mới.
    #[test]
    fn old_settings_without_new_fields_keep_values_and_get_defaults() {
        let raw = serde_json::json!({
            "hotkey": "Ctrl+J",
            "launch_on_startup": false,
            "popup_position": "center",
            "last_type": "symbol",
            "last_category": "math"
        });
        let settings: Settings = serde_json::from_value(raw).expect("old settings must load");
        assert_eq!(settings.hotkey, "Ctrl+J");
        assert!(!settings.launch_on_startup);
        assert_eq!(settings.last_type, "symbol");
        assert_eq!(settings.last_category, "math");
        assert!(settings.pin_on_open);
        assert_eq!(settings.last_picker_view, "glyphs");
        assert!(settings.last_pdf.is_none());
        assert!(settings.pdf_progress.is_empty());
    }

    #[test]
    fn valid_last_pdf_deserializes_without_losing_other_settings() {
        let raw = serde_json::json!({
            "hotkey": "Ctrl+J",
            "launch_on_startup": false,
            "popup_position": "center",
            "last_type": "symbol",
            "last_category": "math",
            "pin_on_open": false,
            "last_picker_view": "pdf",
            "last_pdf": {
                "path": "C:/docs/sample.pdf",
                "page": 12,
                "scroll_ratio": 0.5,
                "page_ratio": 0.7,
                "zoom": 1.5,
                "at": 1730000000000_u64
            }
        });
        let settings: Settings = serde_json::from_value(raw).expect("valid PDF state loads");
        assert_eq!(settings.hotkey, "Ctrl+J");
        assert_eq!(settings.last_picker_view, "pdf");
        let pdf = settings.last_pdf.expect("PDF progress preserved");
        assert_eq!(pdf.path, "C:/docs/sample.pdf");
        assert_eq!(pdf.page, 12);
        assert_eq!(pdf.scroll_ratio, 0.5);
        assert_eq!(pdf.page_ratio, 0.7);
        assert_eq!(pdf.zoom, 1.5);
        assert_eq!(pdf.at, 1730000000000);
    }

    #[test]
    fn legacy_pdf_fields_default_and_page_ratio_clamps() {
        let base = serde_json::json!({
            "hotkey": "Ctrl+J",
            "launch_on_startup": false,
            "popup_position": "center",
            "last_type": "symbol",
            "last_category": "math",
            "last_pdf": {
                "path": "C:/docs/legacy.pdf",
                "page": 3,
                "scroll_ratio": 0.4,
                "zoom": 1.2
            }
        });
        let legacy: Settings = serde_json::from_value(base).expect("legacy PDF fields default");
        let legacy_pdf = legacy.last_pdf.expect("legacy progress remains valid");
        assert_eq!(legacy_pdf.page_ratio, 0.0);
        assert_eq!(legacy_pdf.page_x_ratio, 0.5);
        assert_eq!(legacy_pdf.at, 0);

        let clamped: Settings = serde_json::from_value(serde_json::json!({
            "hotkey": "Ctrl+J",
            "launch_on_startup": false,
            "popup_position": "center",
            "last_type": "symbol",
            "last_category": "math",
            "last_pdf": {
                "path": "C:/docs/legacy.pdf",
                "page": 3,
                "scroll_ratio": 0.4,
                "page_ratio": 1.5,
                "zoom": 1.2
            }
        })).expect("out-of-range page ratio is tolerated");
        let clamped_pdf = clamped.last_pdf.expect("progress survives");
        assert_eq!(clamped_pdf.page_ratio, 1.0);
        assert_eq!(clamped_pdf.page_x_ratio, 0.5);
        let clamped_x: Settings = serde_json::from_value(serde_json::json!({
            "hotkey": "Ctrl+J",
            "launch_on_startup": false,
            "popup_position": "center",
            "last_type": "symbol",
            "last_category": "math",
            "last_pdf": {
                "path": "C:/docs/legacy.pdf",
                "page": 3,
                "scroll_ratio": 0.4,
                "page_ratio": 0.2,
                "page_x_ratio": 1.7,
                "zoom": 1.2
            }
        })).expect("out-of-range page x ratio is tolerated");
        assert_eq!(clamped_x.last_pdf.expect("progress survives").page_x_ratio, 1.0);
    }

    #[test]
    fn malformed_last_pdf_becomes_none_without_resetting_settings() {
        let raw = serde_json::json!({
            "hotkey": "Ctrl+J",
            "launch_on_startup": false,
            "popup_position": "center",
            "last_type": "symbol",
            "last_category": "math",
            "pin_on_open": false,
            "last_picker_view": "pdf",
            "last_pdf": {"path": "C:/docs/sample.pdf", "page": "bad"}
        });
        let settings: Settings = serde_json::from_value(raw).expect("bad PDF state is tolerated");
        assert_eq!(settings.hotkey, "Ctrl+J");
        assert!(!settings.launch_on_startup);
        assert!(!settings.pin_on_open);
        assert_eq!(settings.last_picker_view, "pdf");
        assert!(settings.last_pdf.is_none());
    }

    #[test]
    fn unknown_fields_survive_round_trip() {
        let raw = serde_json::json!({
            "hotkey": "Alt+;",
            "launch_on_startup": true,
            "popup_position": "center",
            "last_type": "emoji",
            "last_category": "smileys",
            "pin_on_open": false,
            "last_picker_view": "icons",
            "future_flag": true,
            "future_nested": {"a": [1, 2]}
        });
        let settings: Settings = serde_json::from_value(raw).expect("load with unknown fields");
        let value = serde_json::to_value(&settings).expect("serialize");
        assert_eq!(value.get("future_flag"), Some(&serde_json::json!(true)));
        assert_eq!(
            value.get("future_nested"),
            Some(&serde_json::json!({"a": [1, 2]}))
        );
        assert_eq!(value.get("pin_on_open"), Some(&serde_json::json!(false)));
        assert_eq!(
            value.get("last_picker_view"),
            Some(&serde_json::json!("icons"))
        );
    }

    #[test]
    fn settings_round_trip_preserves_new_fields() {
        let settings = Settings {
            pin_on_open: false,
            last_picker_view: "icons".to_string(),
            ..Settings::default()
        };
        let value = serde_json::to_value(&settings).expect("serialize");
        let loaded: Settings = serde_json::from_value(value).expect("deserialize");
        assert!(!loaded.pin_on_open);
        assert_eq!(loaded.last_picker_view, "icons");
        assert_eq!(loaded.hotkey, settings.hotkey);
    }
}
