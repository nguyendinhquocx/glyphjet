// commands.rs — Tauri IPC boundary. Frontend calls only these commands.

use crate::{clipboard, hotkey, pdf, settings::Settings, window};
use tauri::{Manager, Runtime};

/// Copy glyph text thuần (CF_UNICODETEXT) vào clipboard.
#[tauri::command]
pub fn copy_glyph<R: Runtime>(app: tauri::AppHandle<R>, text: String) -> Result<(), String> {
    clipboard::set_text(&app, &text)
}

/// Show spotlight + steal focus.
#[tauri::command]
pub fn show_popup<R: Runtime>(app: tauri::AppHandle<R>) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("spotlight") {
        window::show(&window).map_err(|e| e.to_string())
    } else {
        Err("spotlight window not found".to_string())
    }
}

/// Hide spotlight (giữ webview sống).
#[tauri::command]
pub fn hide_popup<R: Runtime>(app: tauri::AppHandle<R>) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("spotlight") {
        window::hide(&window).map_err(|e| e.to_string())
    } else {
        Err("spotlight window not found".to_string())
    }
}

/// Đọc settings (hoặc default nếu first run).
#[tauri::command]
pub fn get_settings<R: Runtime>(app: tauri::AppHandle<R>) -> Result<Settings, String> {
    Ok(crate::settings::load_or_default(&app))
}

/// Persist settings atomic.
#[tauri::command]
pub fn save_settings<R: Runtime>(
    app: tauri::AppHandle<R>,
    settings: Settings,
) -> Result<(), String> {
    crate::settings::save(&app, &settings)
}

/// Change hotkey at runtime. Returns true if registered, false if the
/// accelerator is invalid or already taken. No silent fallback.
#[tauri::command]
pub fn register_hotkey<R: Runtime>(
    app: tauri::AppHandle<R>,
    accelerator: String,
) -> Result<bool, String> {
    hotkey::register(&app, &accelerator)
}

/// Read a validated PDF as raw IPC bytes (never JSON-serialize Vec<u8>).
#[tauri::command]
pub async fn read_pdf_bytes(path: String) -> Result<tauri::ipc::Response, String> {
    pdf::read_pdf_bytes(&path).map(tauri::ipc::Response::new)
}

/// Quit the app. Only invoked by the frontend after the tray-quit handshake
/// (draft check) confirms it is safe to exit.
#[tauri::command]
pub fn quit_app<R: Runtime>(app: tauri::AppHandle<R>) {
    app.exit(0);
}

/// Open the native PDF-only picker without blocking the WebView main thread.
#[tauri::command]
pub async fn pick_pdf_file() -> Option<pdf::PickedPdf> {
    pdf::pick_pdf_file().await
}
