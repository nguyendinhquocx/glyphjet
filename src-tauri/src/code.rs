// code.rs — narrow Rust boundary for the Code view (T2).
//
// Security shape (master spec §4): the frontend never gets a generic
// filesystem/shell. Opening reads through a real Windows handle and validates
// final path + file type from that same handle; assets are resolved only
// inside the opened document's final root; HTTPS images are fetched only
// after an explicit click, to pre-validated public addresses pinned via
// reqwest's resolve_to_addrs (no proxy, no redirect, no cookies/referrer).

use std::collections::HashMap;
use std::fs::File;
use std::io::{Cursor, Read};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::FromRawHandle;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{CloseHandle, GENERIC_READ, HANDLE};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, GetDriveTypeW, GetFileInformationByHandle, GetFinalPathNameByHandleW,
    BY_HANDLE_FILE_INFORMATION, FILE_FLAGS_AND_ATTRIBUTES, FILE_SHARE_READ, FILE_SHARE_WRITE,
    OPEN_EXISTING,
};

pub const MAX_TEXT_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;
const MAX_IMAGE_PIXELS: u64 = 16_000_000;

// FILE_ATTRIBUTE_REPARSE_POINT / FILE_ATTRIBUTE_DIRECTORY
const ATTR_REPARSE: u32 = 0x0000_0400;
const ATTR_DIRECTORY: u32 = 0x0000_0010;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedCode {
    pub token: String,
    pub text: String,
    pub file_name: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeAsset {
    pub mime: String,
    pub data_base64: String,
}

#[derive(Serialize)]
pub struct PickedCode {
    pub path: String,
    pub name: String,
}

// ---- Document token store (session only; replaced on every new open) ----

fn doc_roots() -> &'static Mutex<HashMap<String, PathBuf>> {
    static STORE: OnceLock<Mutex<HashMap<String, PathBuf>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn mint_token() -> String {
    // OS CSPRNG via BCryptGenRandom (system-preferred RNG, flag 0x2).
    let mut buf = [0u8; 16];
    let generated = unsafe {
        windows::Win32::Security::Cryptography::BCryptGenRandom(
            None,
            &mut buf,
            windows::Win32::Security::Cryptography::BCRYPTGENRANDOM_FLAGS(0x0000_0002),
        )
    };
    if generated.is_ok() {
        return buf.iter().map(|b| format!("{b:02x}")).collect();
    }
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let mut h1 = DefaultHasher::new();
    (n, nanos, std::process::id()).hash(&mut h1);
    let mut h2 = DefaultHasher::new();
    (nanos.rotate_left(23), n ^ 0x9e37_79b9_7f4a_7c15, std::process::id()).hash(&mut h2);
    format!("{:016x}{:016x}", h1.finish(), h2.finish())
}

// ---- Pure validation helpers (unit-tested) ----

/// A user-submitted open path must be an absolute drive-local path.
/// UNC, device/verbatim, drive-relative, relative and ADS forms are rejected.
pub fn validate_local_path(input: &str) -> Result<PathBuf, String> {
    if input.is_empty() || input.contains('\0') || input.starts_with("\\\\") {
        return Err("invalid_path".to_string());
    }
    // Any colon beyond the drive colon means ADS (file.txt:stream) or a
    // terminal suffix (file.txt:42); both are rejected here.
    if input.len() < 3 || input.as_bytes().get(1) != Some(&b':') || input[2..].contains(':') {
        return Err("invalid_path".to_string());
    }
    let bytes = input.as_bytes();
    if !bytes[0].is_ascii_alphabetic() || !(bytes[2] == b'\\' || bytes[2] == b'/') {
        return Err("invalid_path".to_string());
    }
    let path = Path::new(input);
    match path.components().next() {
        Some(Component::Prefix(_)) => {}
        _ => return Err("invalid_path".to_string()),
    }
    if !path.is_absolute() {
        return Err("invalid_path".to_string());
    }
    Ok(path.to_path_buf())
}

/// Percent-decode exactly once (UTF-8). Invalid escapes stay literal so a
/// double-encoded traversal (%252e%252e) remains a harmless filename.
fn percent_decode_once(value: &str) -> Result<String, String> {
    let bytes = value.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
            if let Ok(byte) = u8::from_str_radix(hex, 16) {
                out.push(byte);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).map_err(|_| "invalid_ref".to_string())
}

/// A Markdown-relative asset reference: no scheme, no absolute/drive form,
/// no query/fragment, no parent traversal. The reference is percent-decoded
/// exactly once, then component validation runs on the decoded form, so
/// %2e%2e%2f traversal is rejected like a literal ../ .
pub fn validate_asset_ref(reference: &str) -> Result<PathBuf, String> {
    let reference = percent_decode_once(reference)?;
    let reference = reference.as_str();
    if reference.is_empty()
        || reference.contains('\0')
        || reference.contains(':')
        || reference.contains('?')
        || reference.contains('#')
        || reference.starts_with('/')
        || reference.starts_with('\\')
    {
        return Err("invalid_ref".to_string());
    }
    let mut out = PathBuf::new();
    for component in Path::new(reference).components() {
        match component {
            Component::Normal(part) => out.push(part),
            Component::CurDir => {}
            _ => return Err("invalid_ref".to_string()),
        }
    }
    if out.as_os_str().is_empty() {
        return Err("invalid_ref".to_string());
    }
    Ok(out)
}

fn comparable_path(path: &Path) -> String {
    path.to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

pub fn final_within_root(root: &Path, final_path: &Path) -> bool {
    let root_text = comparable_path(root);
    let final_text = comparable_path(final_path);
    final_text == root_text || final_text.starts_with(&format!("{root_text}\\"))
}

pub fn decode_text(bytes: &[u8]) -> Result<String, String> {
    let text = if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        std::str::from_utf8(&bytes[3..])
            .map_err(|_| "invalid_encoding".to_string())?
            .to_string()
    } else if bytes.starts_with(&[0xFF, 0xFE]) {
        decode_utf16(&bytes[2..], true)?
    } else if bytes.starts_with(&[0xFE, 0xFF]) {
        decode_utf16(&bytes[2..], false)?
    } else {
        std::str::from_utf8(bytes)
            .map_err(|_| "invalid_encoding".to_string())?
            .to_string()
    };
    if text.contains('\0') {
        return Err("binary_file".to_string());
    }
    Ok(text)
}

fn decode_utf16(bytes: &[u8], little_endian: bool) -> Result<String, String> {
    if bytes.len() % 2 != 0 {
        return Err("invalid_encoding".to_string());
    }
    let units: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|pair| {
            if little_endian {
                u16::from_le_bytes([pair[0], pair[1]])
            } else {
                u16::from_be_bytes([pair[0], pair[1]])
            }
        })
        .collect();
    String::from_utf16(&units).map_err(|_| "invalid_encoding".to_string())
}

/// Sniff raster MIME from magic bytes, then check pixel dimensions from the
/// header only (no full decode) via the image crate.
pub fn validate_raster(bytes: &[u8]) -> Result<&'static str, String> {
    let mime = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        "image/jpeg"
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        "image/gif"
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else {
        return Err("invalid_image".to_string());
    };
    let (width, height) = image::ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| "invalid_image".to_string())?
        .into_dimensions()
        .map_err(|_| "invalid_image".to_string())?;
    if width == 0 || height == 0 || u64::from(width) * u64::from(height) > MAX_IMAGE_PIXELS {
        return Err("image_too_large".to_string());
    }
    Ok(mime)
}

fn is_global_v4(v4: Ipv4Addr) -> bool {
    let o = v4.octets();
    if v4.is_loopback()
        || v4.is_private()
        || v4.is_link_local()
        || v4.is_multicast()
        || v4.is_broadcast()
        || v4.is_documentation()
        || v4.is_unspecified()
    {
        return false;
    }
    if o[0] == 0 {
        return false; // 0.0.0.0/8 "this host"
    }
    if o[0] == 100 && (64..=127).contains(&o[1]) {
        return false; // CGNAT 100.64.0.0/10
    }
    if o[0] == 192 && o[1] == 0 && o[2] == 0 {
        return false; // 192.0.0.0/24 special registry
    }
    if o[0] == 198 && (o[1] == 18 || o[1] == 19) {
        return false; // benchmarking 198.18.0.0/15
    }
    if o[0] >= 240 {
        return false; // reserved
    }
    true
}

/// True only for globally routable public addresses. IPv4-mapped/compatible
/// IPv6 forms are judged by their embedded IPv4 address.
pub fn is_global_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_global_v4(v4),
        IpAddr::V6(v6) => {
            let segments = v6.segments();
            // Translation/Teredo/6to4 prefixes embed an IPv4 address that is
            // not the literal destination; fail closed for all of them.
            if segments[0] == 0x0064 && segments[1] == 0xff9b {
                return false; // NAT64 (well-known 64:ff9b::/96 and local-use)
            }
            if segments[0] == 0x2001 && segments[1] == 0x0000 {
                return false; // Teredo 2001::/32
            }
            if segments[0] == 0x2002 {
                return false; // 6to4 2002::/16
            }
            if let Some(v4) = v6.to_ipv4() {
                return is_global_v4(v4);
            }
            let segments = v6.segments();
            let is_discard = segments[0] == 0x0100 && segments[1] == 0 && segments[2] == 0 && segments[3] == 0;
            let is_link_local = segments[0] & 0xffc0 == 0xfe80; // fe80::/10
            let is_documentation = segments[0] == 0x2001 && segments[1] == 0x0db8; // 2001:db8::/32
            !(v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || v6.is_unique_local()
                || is_link_local
                || is_documentation
                || is_discard)
        }
    }
}

// ---- Handle-based reading ----

fn final_path_of(handle: HANDLE) -> Result<String, String> {
    let mut buffer = vec![0u16; 1024];
    for _ in 0..4 {
        let written = unsafe { GetFinalPathNameByHandleW(handle, &mut buffer, Default::default()) };
        if written == 0 {
            return Err("read_failed".to_string());
        }
        let written = written as usize;
        if written < buffer.len() {
            return Ok(String::from_utf16_lossy(&buffer[..written]));
        }
        buffer.resize(written + 1, 0);
    }
    Err("read_failed".to_string())
}

/// The final path's drive must be a local volume. A mapped network drive
/// presents as a drive letter at input time, so the check runs on the final
/// path taken from the opened handle: UNC finals and DRIVE_REMOTE/UNKNOWN
/// are rejected fail-closed.
fn final_is_local_volume(final_path: &str) -> bool {
    let stripped = final_path.strip_prefix(r"\\?\").unwrap_or(final_path);
    let bytes = stripped.as_bytes();
    if bytes.len() < 3 || !bytes[0].is_ascii_alphabetic() || bytes[1] != b':' || bytes[2] != b'\\' {
        return false;
    }
    let root = format!("{}\\", &stripped[..2]);
    let wide: Vec<u16> = root.encode_utf16().chain(std::iter::once(0)).collect();
    let drive_type = unsafe { GetDriveTypeW(PCWSTR(wide.as_ptr())) };
    // DRIVE_REMOVABLE=2, DRIVE_FIXED=3, DRIVE_CDROM=5, DRIVE_RAMDISK=6 are local.
    matches!(drive_type, 2 | 3 | 5 | 6)
}

/// Open a regular local file and return (file, final_path_without_prefix).
/// The final path and file type are read from the opened handle; reparse
/// points and directories are rejected.
fn open_regular_file(path: &Path) -> Result<(File, PathBuf), String> {
    let wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let handle = unsafe {
        CreateFileW(
            PCWSTR(wide.as_ptr()),
            GENERIC_READ.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            None,
            OPEN_EXISTING,
            FILE_FLAGS_AND_ATTRIBUTES(0x0200_0000), // FILE_FLAG_SEQUENTIAL_SCAN
            None,
        )
    }
    .map_err(|error| {
        if matches!(error.code().0 as u32, 2 | 3 | 0x8007_0002 | 0x8007_0003) {
            "not_found".to_string()
        } else {
            "read_failed".to_string()
        }
    })?;

    let checked = (|| -> Result<(File, PathBuf), String> {
        let final_text = final_path_of(handle)?;
        if !final_is_local_volume(&final_text) {
            return Err("not_local_volume".to_string());
        }
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        unsafe { GetFileInformationByHandle(handle, &mut info) }
            .map_err(|_| "read_failed".to_string())?;
        if info.dwFileAttributes & ATTR_REPARSE != 0 {
            return Err("reparse_point".to_string());
        }
        if info.dwFileAttributes & ATTR_DIRECTORY != 0 {
            return Err("invalid_path".to_string());
        }
        let stripped = final_text.strip_prefix(r"\\?\").unwrap_or(&final_text);
        let file = unsafe { File::from_raw_handle(handle.0) };
        Ok((file, PathBuf::from(stripped)))
    })();
    if checked.is_err() {
        let _ = unsafe { CloseHandle(handle) };
    }
    checked
}

fn read_capped(file: &mut File, cap: usize) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    let mut chunk = [0u8; 64 * 1024];
    loop {
        let read = file.read(&mut chunk).map_err(|_| "read_failed".to_string())?;
        if read == 0 {
            break;
        }
        if bytes.len() + read > cap {
            return Err("too_large".to_string());
        }
        bytes.extend_from_slice(&chunk[..read]);
    }
    Ok(bytes)
}

// ---- Internal operations (unit-tested) ----

/// Resolve only explicit candidates without reading contents or replacing the
/// active document capability. Unknown access errors fail closed: we cannot
/// claim a unique match if another candidate could not be checked.
fn resolve_wrapped_code_path_internal(candidates: &[String]) -> Result<String, String> {
    if candidates.is_empty() || candidates.len() > 16 {
        return Err("invalid_path".to_string());
    }
    let mut chosen: Option<(String, PathBuf)> = None;
    for candidate in candidates {
        if candidate.len() > 32_768 {
            return Err("invalid_path".to_string());
        }
        let path = validate_local_path(candidate)?;
        match open_regular_file(&path) {
            Ok((_file, final_path)) => {
                if let Some((_, existing)) = &chosen {
                    if !existing.to_string_lossy().eq_ignore_ascii_case(&final_path.to_string_lossy()) {
                        return Err("ambiguous_path".to_string());
                    }
                } else {
                    chosen = Some((candidate.clone(), final_path));
                }
            }
            Err(error) if error == "not_found" => continue,
            Err(error) => return Err(error),
        }
    }
    chosen.map(|(path, _)| path).ok_or_else(|| "not_found".to_string())
}

fn open_code_source_internal(path_text: &str) -> Result<OpenedCode, String> {
    let path = validate_local_path(path_text)?;
    let (mut file, final_path) = open_regular_file(&path)?;
    let bytes = read_capped(&mut file, MAX_TEXT_BYTES)?;
    let text = decode_text(&bytes)?;
    let root = final_path
        .parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| "invalid_path".to_string())?;
    let file_name = final_path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .ok_or_else(|| "invalid_path".to_string())?;
    let token = mint_token();
    {
        let mut roots = doc_roots().lock().map_err(|_| "read_failed".to_string())?;
        roots.clear();
        roots.insert(token.clone(), root);
    }
    // A new document invalidates every previous token (spec §4).
    Ok(OpenedCode {
        token: token.clone(),
        text,
        file_name,
    })
}

fn read_asset_internal(root: &Path, relative: &Path) -> Result<CodeAsset, String> {
    let candidate = root.join(relative);
    let (mut file, final_path) = open_regular_file(&candidate)?;
    if !final_within_root(root, &final_path) {
        return Err("outside_root".to_string());
    }
    let bytes = read_capped(&mut file, MAX_IMAGE_BYTES)?;
    let mime = validate_raster(&bytes)?;
    Ok(CodeAsset {
        mime: mime.to_string(),
        data_base64: BASE64.encode(&bytes),
    })
}

// ---- Draft export (T3): snapshot -> staging -> publish new directory ----

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportAssetInput {
    pub ref_name: String,
    pub data_base64: String,
}

#[derive(Debug, Deserialize)]
pub struct ExportRequest {
    pub text: String,
    pub format: String,
    pub assets: Vec<ExportAssetInput>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct ExportedCode {
    pub path: String,
}

/// Extract image destinations from Markdown `![alt](dest)` occurrences.
#[allow(dead_code)]
struct ImageDestRange {
    start: usize,
    end: usize,
    dest: String,
}

fn fenced_ranges(text: &str) -> Vec<(usize, usize)> {
    let mut ranges = Vec::new();
    let mut open: Option<usize> = None;
    let mut offset = 0;
    for line in text.split_inclusive('\n') {
        if line.trim_start().starts_with("```") {
            match open.take() {
                Some(start) => ranges.push((start, offset + line.len())),
                None => open = Some(offset),
            }
        }
        offset += line.len();
    }
    if let Some(start) = open {
        ranges.push((start, text.len()));
    }
    ranges
}

fn in_ranges(ranges: &[(usize, usize)], pos: usize) -> bool {
    ranges.iter().any(|(s, e)| pos >= *s && pos < *e)
}

fn scan_image_dests(text: &str) -> Vec<ImageDestRange> {
    let fences = fenced_ranges(text);
    let mut out = Vec::new();
    let mut from = 0;
    while let Some(rel) = text[from..].find("![") {
        let bang = from + rel;
        if in_ranges(&fences, bang) {
            from = bang + 2;
            continue;
        }
        let after_alt = bang + 2;
        let Some(close_rel) = text[after_alt..].find("](") else {
            break;
        };
        let dest_start = after_alt + close_rel + 2;
        let tail = &text[dest_start..];
        if tail.is_empty() {
            break;
        }
        if let Some(angle) = tail.strip_prefix('<') {
            match angle.find('>') {
                Some(end) => {
                    out.push(ImageDestRange {
                        start: dest_start + 1,
                        end: dest_start + 1 + end,
                        dest: angle[..end].to_string(),
                    });
                    from = dest_start + 1 + end + 1;
                }
                None => break,
            }
        } else {
            let end = tail
                .find(|c: char| c.is_whitespace() || c == ')')
                .unwrap_or(tail.len());
            out.push(ImageDestRange {
                start: dest_start,
                end: dest_start + end,
                dest: tail[..end].to_string(),
            });
            from = dest_start + end;
        }
        if from >= text.len() {
            break;
        }
    }
    out
}

#[cfg(test)]
fn scan_image_refs(text: &str) -> Vec<String> {
    scan_image_dests(text).into_iter().map(|d| d.dest).collect()
}

/// Reference-style/shortcut images (`![alt][ref]`, `![alt]`) are not seen by
/// the inline scanner; reject them before publish instead of silently
/// shipping a dangling reference.
fn has_reference_style_image(text: &str) -> bool {
    let fences = fenced_ranges(text);
    let mut from = 0;
    while let Some(rel) = text[from..].find("![") {
        let bang = from + rel;
        if in_ranges(&fences, bang) {
            from = bang + 2;
            continue;
        }
        let after_alt = bang + 2;
        let Some(close_rel) = text[after_alt..].find(']') else {
            return false;
        };
        let after_close = after_alt + close_rel + 1;
        if !text[after_close..].starts_with('(') {
            return true;
        }
        from = after_close;
    }
    false
}

fn validate_export_asset_name(name: &str) -> Result<(), String> {
    // Only the flat internal naming the frontend generates (pasted-<n>.<ext>)
    // is accepted: ASCII word chars, no separators, no trailing dot/space,
    // no Windows reserved device basenames.
    if name.is_empty() || name.len() > 64 {
        return Err("invalid_ref".to_string());
    }
    if !name
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    {
        return Err("invalid_ref".to_string());
    }
    if name.ends_with('.') {
        return Err("invalid_ref".to_string());
    }
    let base = name.split('.').next().unwrap_or("");
    let upper = base.to_ascii_uppercase();
    let is_reserved = matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (upper.len() == 4
            && (upper.starts_with("COM") || upper.starts_with("LPT"))
            && matches!(upper.as_bytes()[3], b'1'..=b'9'));
    if is_reserved {
        return Err("invalid_ref".to_string());
    }
    let lower = name.to_lowercase();
    if !(lower.ends_with(".png")
        || lower.ends_with(".jpg")
        || lower.ends_with(".jpeg")
        || lower.ends_with(".gif")
        || lower.ends_with(".webp"))
    {
        return Err("invalid_ref".to_string());
    }
    Ok(())
}

fn export_draft_internal(base: &Path, request: &ExportRequest) -> Result<ExportedCode, String> {
    if request.format != "md" && request.format != "txt" {
        return Err("bad_format".to_string());
    }
    if request.text.as_bytes().len() > MAX_TEXT_BYTES {
        return Err("too_large".to_string());
    }
    if request.format == "txt" && !request.assets.is_empty() {
        return Err("images_require_markdown".to_string());
    }
    if request.assets.len() > 64 {
        return Err("too_many_images".to_string());
    }

    let mut decoded: Vec<(String, Vec<u8>)> = Vec::new();
    let mut total = 0usize;
    for asset in &request.assets {
        validate_export_asset_name(&asset.ref_name)?;
        if decoded.iter().any(|(name, _)| name.eq_ignore_ascii_case(&asset.ref_name)) {
            return Err("duplicate_asset".to_string());
        }
        let bytes = BASE64
            .decode(&asset.data_base64)
            .map_err(|_| "invalid_image".to_string())?;
        if bytes.len() > MAX_IMAGE_BYTES {
            return Err("too_large".to_string());
        }
        validate_raster(&bytes)?;
        total += bytes.len();
        if total > 32 * 1024 * 1024 {
            return Err("too_large".to_string());
        }
        decoded.push((asset.ref_name.clone(), bytes));
    }

    let mut output_text = request.text.clone();
    if request.format == "md" {
        if has_reference_style_image(&request.text) {
            return Err("unsupported_ref".to_string());
        }
        let dests = scan_image_dests(&request.text);
        for dest in &dests {
            let trimmed = dest.dest.trim();
            if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
                continue;
            }
            if decoded.iter().any(|(name, _)| name == trimmed) {
                continue;
            }
            if trimmed.contains(':') || trimmed.starts_with('/') || trimmed.starts_with("\\") {
                return Err("blocked_ref".to_string());
            }
            return Err("unresolved_ref".to_string());
        }
        // Rewrite by inserting the assets/ prefix at each mapped image
        // destination range only: titles, plain links and fenced code keep
        // their exact bytes.
        let mut rewritten = String::with_capacity(request.text.len() + dests.len() * 8);
        let mut last = 0;
        for dest in &dests {
            if decoded.iter().any(|(name, _)| name == &dest.dest) {
                rewritten.push_str(&request.text[last..dest.start]);
                rewritten.push_str("assets/");
                last = dest.start;
            }
        }
        rewritten.push_str(&request.text[last..]);
        output_text = rewritten;
    }

    let exports_dir = base.join("scratch").join("exports");
    std::fs::create_dir_all(&exports_dir).map_err(|_| "publish_failed".to_string())?;

    // Write into a fresh staging directory on the same volume, then publish
    // by renaming to a brand-new final directory. Existing exports are never
    // overwritten; on any failure only our own staging directory is removed.
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    for attempt in 0..100u64 {
        let stamp = format!("{nanos}-{attempt}");
        let staging = exports_dir.join(format!(".staging-{stamp}"));
        if std::fs::create_dir(&staging).is_err() {
            continue;
        }
        let write_result = (|| -> Result<(), String> {
            let file_name = format!("draft.{}", request.format);
            std::fs::write(staging.join(&file_name), output_text.as_bytes())
                .map_err(|_| "publish_failed".to_string())?;
            if !decoded.is_empty() {
                let assets_dir = staging.join("assets");
                std::fs::create_dir(&assets_dir).map_err(|_| "publish_failed".to_string())?;
                for (name, bytes) in &decoded {
                    std::fs::write(assets_dir.join(name), bytes)
                        .map_err(|_| "publish_failed".to_string())?;
                }
            }
            Ok(())
        })();
        if write_result.is_err() {
            if let Err(cleanup_error) = std::fs::remove_dir_all(&staging) {
                eprintln!("[glyphjet] WARN: staging cleanup failed: {cleanup_error}");
            }
            return Err("publish_failed".to_string());
        }
        let final_dir = exports_dir.join(format!("draft-{stamp}"));
        if final_dir.exists() {
            if let Err(cleanup_error) = std::fs::remove_dir_all(&staging) {
                eprintln!("[glyphjet] WARN: staging cleanup failed: {cleanup_error}");
            }
            continue;
        }
        match std::fs::rename(&staging, &final_dir) {
            Ok(()) => {
                let path = final_dir.join(format!("draft.{}", request.format));
                return Ok(ExportedCode {
                    path: path.to_string_lossy().into_owned(),
                });
            }
            Err(_) => {
                if let Err(cleanup_error) = std::fs::remove_dir_all(&staging) {
                    eprintln!("[glyphjet] WARN: staging cleanup failed: {cleanup_error}");
                }
                return Err("publish_failed".to_string());
            }
        }
    }
    Err("publish_failed".to_string())
}

// ---- Commands ----

#[tauri::command]
pub async fn resolve_wrapped_code_path(candidates: Vec<String>) -> Result<String, String> {
    match tauri::async_runtime::spawn_blocking(move || resolve_wrapped_code_path_internal(&candidates)).await {
        Ok(result) => result,
        Err(_) => Err("read_failed".to_string()),
    }
}

#[tauri::command]
pub async fn open_code_source(path: String) -> Result<OpenedCode, String> {
    match tauri::async_runtime::spawn_blocking(move || open_code_source_internal(&path)).await {
        Ok(result) => result,
        Err(_) => Err("read_failed".to_string()),
    }
}

#[tauri::command]
pub async fn read_code_asset(token: String, relative_ref: String) -> Result<CodeAsset, String> {
    let relative = validate_asset_ref(&relative_ref)?;
    let root = doc_roots()
        .lock()
        .map_err(|_| "read_failed".to_string())?
        .get(&token)
        .cloned()
        .ok_or_else(|| "invalid_token".to_string())?;
    match tauri::async_runtime::spawn_blocking(move || read_asset_internal(&root, &relative)).await {
        Ok(result) => result,
        Err(_) => Err("read_failed".to_string()),
    }
}

#[tauri::command]
pub async fn pick_code_file() -> Option<PickedCode> {
    let file = rfd::AsyncFileDialog::new()
        .set_title("Mở file")
        .pick_file()
        .await?;
    Some(PickedCode {
        path: file.path().to_string_lossy().into_owned(),
        name: file.file_name(),
    })
}

/// Click-triggered HTTPS image fetch. DNS is resolved and validated first;
/// the connection is then pinned to those exact public addresses while the
/// URL host stays intact for TLS/SNI and certificate verification.
#[tauri::command]
pub async fn fetch_code_image(url: String) -> Result<CodeAsset, String> {
    let parsed = reqwest::Url::parse(&url).map_err(|_| "bad_url".to_string())?;
    if parsed.scheme() != "https" {
        return Err("unsupported_scheme".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("bad_url".to_string());
    }
    let host = parsed.host_str().ok_or_else(|| "bad_url".to_string())?.to_string();
    let port = parsed.port().unwrap_or(443);

    let addrs: Vec<SocketAddr> = if let Ok(ip) = host.parse::<IpAddr>() {
        if !is_global_ip(ip) {
            return Err("non_public_address".to_string());
        }
        vec![SocketAddr::new(ip, port)]
    } else {
        let resolved: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), port))
            .await
            .map_err(|_| "dns_failed".to_string())?
            .collect();
        if resolved.is_empty() {
            return Err("dns_failed".to_string());
        }
        if resolved.iter().any(|addr| !is_global_ip(addr.ip())) {
            return Err("non_public_address".to_string());
        }
        resolved
    };

    let client = reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .referer(false)
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(15))
        .resolve_to_addrs(&host, &addrs)
        .build()
        .map_err(|_| "http_failed".to_string())?;

    let mut response = client
        .get(parsed)
        .send()
        .await
        .map_err(|_| "http_failed".to_string())?;
    if !response.status().is_success() {
        return Err("remote_status".to_string());
    }
    if response
        .content_length()
        .map(|len| len > MAX_IMAGE_BYTES as u64)
        .unwrap_or(false)
    {
        return Err("too_large".to_string());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "http_failed".to_string())? {
        if bytes.len() + chunk.len() > MAX_IMAGE_BYTES {
            return Err("too_large".to_string());
        }
        bytes.extend_from_slice(&chunk);
    }
    let mime = validate_raster(&bytes)?;
    Ok(CodeAsset {
        mime: mime.to_string(),
        data_base64: BASE64.encode(&bytes),
    })
}

#[tauri::command]
pub async fn export_code_draft(
    app: tauri::AppHandle,
    request: ExportRequest,
) -> Result<ExportedCode, String> {
    use tauri::Manager as _;
    let base = app
        .path()
        .app_data_dir()
        .map_err(|_| "publish_failed".to_string())?;
    match tauri::async_runtime::spawn_blocking(move || export_draft_internal(&base, &request)).await {
        Ok(result) => result,
        Err(_) => Err("publish_failed".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::process::Command;

    fn unique_temp_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock after epoch")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("glyphjet-code-{tag}-{nanos}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    fn tiny_png() -> Vec<u8> {
        let img = image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
            1,
            1,
            image::Rgba([0, 0, 0, 0]),
        ));
        let mut bytes = Vec::new();
        img.write_to(&mut Cursor::new(&mut bytes), image::ImageFormat::Png)
            .expect("encode png");
        bytes
    }

    #[test]
    fn global_ip_classification() {
        for public in ["8.8.8.8", "1.1.1.1", "2001:4860:4860::8888", "::ffff:8.8.8.8"] {
            assert!(is_global_ip(public.parse().unwrap()), "{public} must be public");
        }
        for blocked in [
            "10.0.0.1",
            "172.16.0.1",
            "192.168.1.1",
            "127.0.0.1",
            "169.254.1.1",
            "100.64.0.1",
            "198.18.0.1",
            "198.51.100.1",
            "192.0.0.1",
            "0.0.0.0",
            "224.0.0.1",
            "255.255.255.255",
            "240.0.0.1",
            "::1",
            "fe80::1",
            "fd00::1",
            "ff02::1",
            "2001:db8::1",
            "::ffff:10.0.0.1",
            "64:ff9b::7f00:1",
            "64:ff9b::808:808",
            "2001::1",
            "2002:808:808::1",
        ] {
            assert!(!is_global_ip(blocked.parse().unwrap()), "{blocked} must be blocked");
        }
    }

    #[test]
    fn local_path_validation() {
        assert!(validate_local_path(r"C:\repo\hướng dẫn.md").is_ok());
        for bad in [
            r"\\server\share\a.md",
            r"\\?\C:\a.md",
            "relative/a.md",
            "C:a.md",
            r"C:\a.md:stream",
            r"C:\a.md:42",
            "/unix/path.md",
            "",
        ] {
            assert_eq!(validate_local_path(bad), Err("invalid_path".to_string()), "{bad}");
        }
    }

    #[test]
    fn asset_ref_validation() {
        assert_eq!(
            validate_asset_ref("img/ảnh 1.png").expect("ok"),
            PathBuf::from("img").join("ảnh 1.png")
        );
        assert_eq!(
            validate_asset_ref("img/%E1%BA%A3nh%201.png").expect("percent ok"),
            PathBuf::from("img").join("ảnh 1.png")
        );
        assert_eq!(
            validate_asset_ref("%2e%2e/secret.png"),
            Err("invalid_ref".to_string())
        );
        for bad in [
            "../secret.png",
            "img/../../secret.png",
            "/abs.png",
            r"C:\x.png",
            "https://example.com/x.png",
            "a.png?v=1",
            "a.png#frag",
            "",
        ] {
            assert_eq!(
                validate_asset_ref(bad),
                Err("invalid_ref".to_string()),
                "{bad}"
            );
        }
    }

    #[test]
    fn decode_text_variants() {
        assert_eq!(decode_text(b"\xEF\xBB\xBFhello").unwrap(), "hello");
        let utf16_with_bom = |s: &str, little_endian: bool| -> Vec<u8> {
            let mut bytes = if little_endian { vec![0xFF, 0xFE] } else { vec![0xFE, 0xFF] };
            for unit in s.encode_utf16() {
                bytes.extend_from_slice(&if little_endian {
                    unit.to_le_bytes()
                } else {
                    unit.to_be_bytes()
                });
            }
            bytes
        };
        assert_eq!(decode_text(&utf16_with_bom("chào", true)).unwrap(), "chào");
        assert_eq!(decode_text(&utf16_with_bom("chào", false)).unwrap(), "chào");
        assert_eq!(decode_text(&[0xC3, 0x28]), Err("invalid_encoding".to_string()));
        assert_eq!(decode_text(b"a\0b"), Err("binary_file".to_string()));
    }

    #[test]
    fn open_and_asset_roundtrip_and_junction_escape() {
        let base = unique_temp_dir("io");
        let root = base.join("root");
        let outside = base.join("outside");
        fs::create_dir_all(root.join("img")).unwrap();
        fs::create_dir_all(&outside).unwrap();
        let doc = root.join("hướng dẫn.md");
        fs::write(&doc, "# Xin chào\n").unwrap();
        fs::write(root.join("img").join("ok.png"), tiny_png()).unwrap();
        fs::write(outside.join("secret.png"), tiny_png()).unwrap();

        let opened = open_code_source_internal(doc.to_str().unwrap()).expect("open doc");
        assert_eq!(opened.text, "# Xin chào\n");
        assert_eq!(opened.file_name, "hướng dẫn.md");

        let root_final = doc_roots().lock().unwrap().get(&opened.token).unwrap().clone();
        let missing = root.join("missing.md").to_string_lossy().into_owned();
        assert_eq!(resolve_wrapped_code_path_internal(&[missing, doc.to_string_lossy().into_owned()]), Ok(doc.to_string_lossy().into_owned()));
        assert_eq!(doc_roots().lock().unwrap().get(&opened.token), Some(&root_final));
        let asset = read_asset_internal(&root_final, &Path::new("img/ok.png")).expect("read asset");
        assert_eq!(asset.mime, "image/png");
        assert!(!asset.data_base64.is_empty());

        // Opening a second document revokes the first document's token.
        let second_doc = root.join("second.md");
        fs::write(&second_doc, "second").unwrap();
        let opened2 = open_code_source_internal(second_doc.to_str().unwrap()).expect("open second");
        assert!(doc_roots().lock().unwrap().get(&opened.token).is_none());
        assert!(doc_roots().lock().unwrap().get(&opened2.token).is_some());

        // Junction from inside root pointing outside must be refused by the
        // final path taken from the opened handle.
        let link = root.join("link");
        let status = Command::new("cmd")
            .args(["/c", "mklink", "/J", link.to_str().unwrap(), outside.to_str().unwrap()])
            .status()
            .expect("run mklink");
        if status.success() {
            assert_eq!(
                read_asset_internal(&root_final, &Path::new("link/secret.png")),
                Err("outside_root".to_string())
            );
        }

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn wrapped_path_resolution_requires_one_real_file() {
        let base = unique_temp_dir("wrapped");
        let plain = base.join("ab.md");
        let spaced = base.join("a b.md");
        fs::write(&plain, "plain").unwrap();
        let a = plain.to_string_lossy().into_owned();
        let b = spaced.to_string_lossy().into_owned();
        assert_eq!(resolve_wrapped_code_path_internal(&[a.clone(), b.clone()]), Ok(a.clone()));
        fs::write(&spaced, "spaced").unwrap();
        assert_eq!(resolve_wrapped_code_path_internal(&[a.clone(), b]), Err("ambiguous_path".into()));
        assert_eq!(resolve_wrapped_code_path_internal(&[a.clone(), a]), Ok(plain.to_string_lossy().into_owned()));
        assert_eq!(resolve_wrapped_code_path_internal(&[]), Err("invalid_path".into()));
        assert_eq!(resolve_wrapped_code_path_internal(&vec!["C:\\missing".into(); 17]), Err("invalid_path".into()));
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn oversized_text_is_rejected() {
        let base = unique_temp_dir("big");
        let doc = base.join("big.md");
        fs::write(&doc, vec![b'a'; MAX_TEXT_BYTES + 1]).unwrap();
        assert_eq!(
            open_code_source_internal(doc.to_str().unwrap()),
            Err("too_large".to_string())
        );
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn raster_validation_sniffs_and_rejects() {
        assert_eq!(validate_raster(&tiny_png()).unwrap(), "image/png");
        assert_eq!(
            validate_raster(b"<svg xmlns='http://www.w3.org/2000/svg'></svg>"),
            Err("invalid_image".to_string())
        );
        assert_eq!(validate_raster(b"not an image"), Err("invalid_image".to_string()));
    }

    #[test]
    fn export_scan_and_publish() {
        assert_eq!(
            scan_image_refs("![a](pasted-1.png) [link](other.md) ![b](<x y.png>)"),
            vec!["pasted-1.png".to_string(), "x y.png".to_string()]
        );
        let base = unique_temp_dir("export");
        let png = tiny_png();
        let request = ExportRequest {
            text: "![ảnh](pasted-1.png) và ![web](https://example.com/a.png)".to_string(),
            format: "md".to_string(),
            assets: vec![ExportAssetInput {
                ref_name: "pasted-1.png".to_string(),
                data_base64: BASE64.encode(&png),
            }],
        };
        let exported = export_draft_internal(&base, &request).expect("export md");
        let exported_path = Path::new(&exported.path);
        assert!(exported_path.is_file());
        let saved_text = fs::read_to_string(exported_path).unwrap();
        assert!(saved_text.contains("(assets/pasted-1.png)"), "{saved_text}");
        assert!(saved_text.contains("https://example.com/a.png"));
        assert_eq!(
            fs::read(exported_path.parent().unwrap().join("assets").join("pasted-1.png")).unwrap(),
            png
        );
        // Second export creates a different path and never overwrites the first.
        let exported2 = export_draft_internal(&base, &request).expect("export again");
        assert_ne!(exported.path, exported2.path);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn export_rejections() {
        let base = unique_temp_dir("export-reject");
        let png_b64 = BASE64.encode(tiny_png());
        let txt_with_image = ExportRequest {
            text: "![a](pasted-1.png)".to_string(),
            format: "txt".to_string(),
            assets: vec![ExportAssetInput {
                ref_name: "pasted-1.png".to_string(),
                data_base64: png_b64.clone(),
            }],
        };
        assert_eq!(
            export_draft_internal(&base, &txt_with_image),
            Err("images_require_markdown".to_string())
        );
        let unresolved = ExportRequest {
            text: "![a](img/missing.png)".to_string(),
            format: "md".to_string(),
            assets: vec![],
        };
        assert_eq!(
            export_draft_internal(&base, &unresolved),
            Err("unresolved_ref".to_string())
        );
        let duplicate = ExportRequest {
            text: "![a](pasted-1.png)".to_string(),
            format: "md".to_string(),
            assets: vec![
                ExportAssetInput { ref_name: "pasted-1.png".to_string(), data_base64: png_b64.clone() },
                ExportAssetInput { ref_name: "pasted-1.png".to_string(), data_base64: png_b64.clone() },
            ],
        };
        assert_eq!(
            export_draft_internal(&base, &duplicate),
            Err("duplicate_asset".to_string())
        );
        // Windows filenames are case-insensitive; reservation/trailing rules apply.
        let case_duplicate = ExportRequest {
            text: "![a](pasted-1.png)".to_string(),
            format: "md".to_string(),
            assets: vec![
                ExportAssetInput { ref_name: "pasted-1.png".to_string(), data_base64: png_b64.clone() },
                ExportAssetInput { ref_name: "PASTED-1.PNG".to_string(), data_base64: png_b64.clone() },
            ],
        };
        assert_eq!(
            export_draft_internal(&base, &case_duplicate),
            Err("duplicate_asset".to_string())
        );
        for reserved in ["CON.png", "com1.png", "pasted-1.png ", "dir/a.png"] {
            let bad_name = ExportRequest {
                text: "x".to_string(),
                format: "md".to_string(),
                assets: vec![ExportAssetInput {
                    ref_name: reserved.to_string(),
                    data_base64: png_b64.clone(),
                }],
            };
            assert_eq!(
                export_draft_internal(&base, &bad_name),
                Err("invalid_ref".to_string()),
                "{reserved}"
            );
        }
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn export_rewrite_title_fence_and_reference_style() {
        let base = unique_temp_dir("export-rw");
        let png_b64 = BASE64.encode(tiny_png());
        let make_request = |text: &str| ExportRequest {
            text: text.to_string(),
            format: "md".to_string(),
            assets: vec![ExportAssetInput {
                ref_name: "pasted-1.png".to_string(),
                data_base64: png_b64.clone(),
            }],
        };

        // Title preserved; plain link and fenced code are left byte-identical.
        let text = "[doc](pasted-1.png) ![a](pasted-1.png \"títle\")\n```\n![x](pasted-1.png)\n```";
        let exported = export_draft_internal(&base, &make_request(text)).expect("export title");
        let saved = fs::read_to_string(&exported.path).unwrap();
        assert!(saved.contains("[doc](pasted-1.png)"), "{saved}");
        assert!(saved.contains("![a](assets/pasted-1.png \"títle\")"), "{saved}");
        assert!(saved.contains("```\n![x](pasted-1.png)\n```"), "{saved}");

        // Reference-style images are rejected before publish, never dangling.
        let reference_style = "![a][r]\n\n[r]: pasted-1.png";
        assert_eq!(
            export_draft_internal(&base, &make_request(reference_style)),
            Err("unsupported_ref".to_string())
        );
        let _ = fs::remove_dir_all(&base);
    }
}
