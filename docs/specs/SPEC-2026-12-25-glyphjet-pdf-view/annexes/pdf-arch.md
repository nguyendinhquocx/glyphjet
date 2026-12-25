# ANNEX pdf-arch — Lens kiến trúc / code-truth cho SPEC-2026-12-25-glyphjet-pdf-view

Status: ANNEX (để parent merge vào master spec; mục 1+3 của skeleton là authority)
Repo: `D:\pcloud\workspace\code\window\glyphjet` — HEAD `4df9eef`. Mọi trích dẫn đã đối chiếu source thật tại HEAD.

---

## 1. pdf.js integration — version, lazy import, CSP

### 1.1 Version đề xuất: `pdfjs-dist@6.5.438`

Verify trực tiếp trên npm registry tại thời điểm viết (latest stable, line 6.x):

- Entry chính `build/pdf.mjs`; **không có field `exports`** trong package.json → subpath import `pdfjs-dist/build/pdf.worker.min.mjs` hợp lệ, không bị chặn bởi resolution.
- Worker `build/pdf.worker.min.mjs` tồn tại (1,271,915 bytes) — sẽ là **asset tĩnh**, không qua bundler.
- 0 runtime dependencies; `engines.node >= 22.13` chỉ là ràng buộc dev-time (bundle chạy trong WebView2 evergreen, không liên quan).
- API cốt lõi (`getDocument`, `GlobalWorkerOptions.workerSrc`, `page.getViewport`, `page.render`, `page.getTextContent`) ổn định xuyên major 4→6.
- License Apache-2.0 (khớp research owner, skeleton §1).

Fallback nếu v6 có regression với stack này: pin latest 5.x cùng pattern (path worker giống nhau) — verify tại T3 build.

### 1.2 Lazy import + tách chunk qua Vite

Chunk chính hiện tại: `dist/assets/index-ydKBMe2P.js` = **2,004,717 bytes** (baseline acceptance #1). Vite config `vite.config.ts:8-13` (target es2022, minify esbuild) không cần `manualChunks` — dynamic import tự tách chunk.

Pattern đề xuất (module mới — tên theo master scope `src/pdf-state.ts` / `src/ui/pdf-view.ts`):

```
let pdfjsBundle: Promise<PdfjsBundle> | null = null;

export function loadPdfjs(): Promise<PdfjsBundle> {
  pdfjsBundle ??= Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]).then(([lib, worker]) => {
    lib.GlobalWorkerOptions.workerSrc = worker.default;
    return lib;
  });
  return pdfjsBundle;
}
```

- `import()` nằm trong hàm async → Rollup tách chunk riêng; lần đầu mở view PDF mới tải. Main chunk giữ nguyên byte (đo được ở build).
- `?url` → worker được emit nguyên vẹn vào `dist/assets/`, import trả URL string. Type cho `?url` đã có sẵn qua `/// <reference types="vite/client" />` (`src/vite-env.d.ts:1`).
- Memoize promise — lần 2+ mở view không tải lại, không tạo worker mới.
- Dev-only config: thêm `optimizeDeps: { exclude: ["pdfjs-dist"] }` vào `vite.config.ts` — pre-bundle dep của Vite dev server có thể phá URL worker; không ảnh hưởng build. Điểm này verify ở T3 (dev + build đều phải chạy).
- Worker chạy as-is (không qua esbuild target) — pdf.js 6 dùng runtime API hiện đại (`Promise.withResolvers`, ES2024); WebView2 evergreen (Chromium ≥ 128) OK. Syntax trong lib được esbuild down-level theo target es2022 (`vite.config.ts:10`) — không vấn đề.
- Size dự kiến build: async chunk ~0.5MB (pdf.min.mjs 474KB), worker asset +1.27MB dist raw. MSI nén thêm — không đụng main chunk.

### 1.3 CSP — thêm chính xác `worker-src 'self'`

Hiện tại `src-tauri/tauri.conf.json:33`:

```
"csp": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:"
```

Sửa thành:

```
"csp": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; worker-src 'self'"
```

- Worker là same-origin asset (`dist/assets/...`) → `'self'` đủ. **Không cần** `blob:` (chỉ khi dùng blob URL làm workerSrc), **không cần** `'wasm-unsafe-eval'` (pdf.js thuần JS).
- Không cần thêm `connect-src`: fetch tài nguyên cùng origin đi qua fallback `default-src 'self'`.
- CSP này áp cả dev: `devCsp` không set trong `tauri.conf.json:32-34`, tauri-utils dùng csp cho dev (verify trong tauri-utils-2.9.3 `src/config.rs:2897` — "If dev_csp is not specified, this value is also injected on dev"). Tauri tự inject `ipc:`/`http://ipc.localhost` cho IPC — không sửa tay.
- Canvas render + text layer: không cần `img-src`/`font-src` mới (pdf.js vẽ path trên canvas).

**Font fidelity (trade-off MVP):** không set `standardFontDataUrl`/`cMapUrl` → PDF dùng standard-14 fonts không nhúng fallback font hệ thống (đọc được, hơi lệch); PDF CJK/CID-encoded có thể sai glyph. PDF tiếng Việt hiện đại (font nhúng) không ảnh hưởng. Path giá nếu cần sau: copy `standard_fonts/` + `cmaps/` vào `public/pdfjs/` (Vite copy `public/*` tự động vào dist; `public/` hiện chỉ có `icons/`) rồi set 2 URL trên — same origin, CSP không đổi, +~3MB dist. → **Đã adjudicate J13: bỏ MVP, ghi limitation.**

**WASM — sửa premise (review Rust F2, chốt owner J25 2026-12-25):** pdf.js 6.5.438 **KHÔNG thuần JS** — CCITT/JBIG2/JPX route qua wasm (`worker.mjs:8763-8836`); thiếu `wasmUrl` → scan B/W trang trắng câm (5.x cũng đã wasm; chỉ 4.10.38 pure JS — fallback claim cũ sai). Decision: bundle `jbig2/openjpeg/qcms_bg.wasm` (~421KB, skip quickjs) vào `public/pdfjs/wasm/` + `getDocument({wasmUrl:'/pdfjs/wasm/'})` + CSP thêm `script-src 'self' 'wasm-unsafe-eval'`; mọi render-fail còn lại hiện hint "Trang không hiển thị được." (không bao giờ trắng câm). standard-14/CJK giữ limitation J13.

---

## 2. Load file — Rust command (chốt) + dialog rfd (chốt)

### 2.1 Đọc bytes: Rust command `read_pdf_bytes`, KHÔNG plugin

Chọn command mới trong `commands.rs` — khớp boundary hiện có (`commands.rs:1`: "Tauri IPC boundary. Frontend calls only these commands."; pattern mọi command `Result<T, String>` — `commands.rs:9-13, 29-33`).

**Không thêm tauri-plugin-fs:** vừa đẻ dep Cargo + npm + capability scope (cấu hình phức tạp), trong khi nhu cầu chỉ là đọc 1 file user chọn. Custom command không cần entry nào trong `capabilities/default.json:13-25`.

**Bắt buộc trả raw bytes, không trả `Vec<u8>` JSON:** `Vec<u8>` qua IPC JSON bị serialize thành mảng số (50MB file → ~200MB string, treo/crash popup). Dùng `tauri::ipc::Response` — có sẵn trong tauri 2.11.5 đang lock (`Cargo.lock:3485-3486`; `tauri-2.11.5/src/ipc/mod.rs:190-196`), invoke phía TS trả ArrayBuffer. Đây là lựa chọn rẻ nhất; phương án thay thế `convertFileSrc` + fetch qua asset protocol đòi CSP `img-src asset:` + `assetProtocol.scope` bao phủ path tùy ý user (`node_modules/@tauri-apps/api/core.js:214-217` ghi CSP requirement) — surface bảo mật rộng hơn cho cùng nhu cầu.

Signature + validate đề xuất:

```
#[tauri::command]
pub async fn read_pdf_bytes(path: String) -> Result<tauri::ipc::Response, String>
```

Validate theo thứ tự, error code string (khớp pattern `String` errors hiện có):

1. Đuôi `.pdf` case-insensitive → `"invalid_ext"`.
2. Magic bytes đầu file `%PDF-` → chặn file đổi tên giả đuôi → `"invalid_pdf"`.
3. **KHÔNG cap dung lượng** (chốt J14 — A9 H1 cần 30–80MB; mở file lớn là lựa chọn chủ đích của owner; magic bytes + ext vẫn validate; chi phí RAM ~2–4x file size ghi ở section 7/risk).
4. `std::fs::read` — async command chạy trên async runtime của Tauri, read đồng bộ ~50MB trong vài chục ms chấp nhận được cho MVP; lỗi OS → `"read_failed"` (file đang bị app khác mở khóa exclusive rơi vào đây, không crash — risk #4).

Tách logic dùng chung vào module mới `src-tauri/src/pdf.rs` (validate + read), 2 command mỏng gọi nó.

### 2.2 Dialog chọn file: **rfd trong Rust command** (không plugin-dialog)

So sánh chi phí thật (từ state hiện tại — `Cargo.lock` KHÔNG có rfd; capabilities chỉ list builtin plugins):

| | rfd (chọn) | tauri-plugin-dialog |
|---|---|---|
| Cargo dep | +1 (rfd; bên dưới desktop dialog cũng là rfd) | +1 plugin (kéo rfd) |
| npm dep | 0 | +1 `@tauri-apps/plugin-dialog` |
| capabilities | 0 (custom command miễn permission) | +`dialog:allow-open`/`dialog:default` vào `capabilities/default.json:13-25` |
| lib.rs init | 0 | +1 `.plugin(...)` |
| Threading | phải dùng `AsyncFileDialog` (bắt buộc — `blocking_pick_file` trên main thread deadlock webview) | plugin tự xử lý |
| IPC | gộp chung lane Rust với `read_pdf_bytes` | thêm invoke từ frontend |

Chọn rfd vì: read_pdf_bytes đã là Rust command bắt buộc → dialog gộp cùng lane; không đụng package.json/capabilities; giữ nguyên luật "frontend chỉ gọi commands.rs". 2 command đề xuất (mỗi việc một invoke, raw bytes đi invoke riêng):

- `open_pdf_dialog() -> Option<{path, name}>` — `rfd::AsyncFileDialog::new().add_filter("PDF", &["pdf"]).pick_file().await`; `None` = user cancel (frontend giữ nguyên trạng thái).
- `read_pdf_bytes(path) -> Response` — dùng chung cho cả dialog flow (frontend gọi tiếp sau khi có path) và drag-drop flow.

Đăng ký cả hai vào `lib.rs:66-73` (`invoke_handler`).

---

## 3. Drag-drop — API Tauri v2 chính xác

API đã verify trong version cài (`@tauri-apps/api` **2.11.1**; union type `webview.d.ts:22-34`, method `webview.d.ts:413`):

```
import { getCurrentWebview } from "@tauri-apps/api/webview";

const unlisten = await getCurrentWebview().onDragDropEvent((event) => {
  const payload = event.payload;
  switch (payload.type) {
    case "enter": // payload.paths + payload.position (PhysicalPosition) — highlight drop zone
    case "over":  // payload.position
    case "drop":  // payload.paths + payload.position → xử lý
    case "leave": // clear highlight
  }
});
```

Điểm code-truth:

- **Không dùng DOM HTML5 drag/drop events.** Tauri v2 chặn native drag-drop ở tầng window (`dragDropEnabled` mặc định true; không set trong `tauri.conf.json:15-30`) → `dragover`/`drop` DOM không fire. Bắt buộc dùng `onDragDropEvent` như trên.
- Đăng ký **một lần lúc init** (`main.ts:802`, cạnh `listen("glyphjet-shown")` tại `main.ts:805-807`) và giữ listener suốt session — listener rẻ, unlisten không cần vì webview sống tới exit.
- **Chặn khi modal mở:** guard `modalState` (`main.ts:83`) là check đầu tiên trong handler trước khi xử lý `drop`. Backdrop `i-modal-backdrop` (`src/ui/icon-modal.ts:46`) KHÔNG chặn drag-drop vì event là OS-level, không đi qua DOM — phải guard code.
- **Nhiều file drop:** `paths.length > 1` → chỉ lấy phần tử đầu có đuôi `.pdf`, bỏ phần còn lại (owner: một file tại một thời điểm). Không match → feedback qua `#copy-status` (pattern `main.ts:317-327`), không đổi file cũ.
- Đề xuất scope: nhận drop ở **mọi view** (trừ modal mở) → load xong tự `activateView("pdf")` — drop từ Timer là hint rõ ràng muốn xem PDF. Nếu parent muốn restrict chỉ khi ở PDF view thì guard thêm `activeView` (→ **đã adjudicate J3: mọi view, guard không cần**).
- Route load sau drop: `read_pdf_bytes(paths[i])` → thành công: thay file (section 7 destroy doc cũ trước khi render mới); thất bại: doc cũ đã destroy-first (section 7) → empty state + nút chọn lại (J18, khớp A4.5).
- UI hiển thị: theo `pdf-ui-flow.md` §7 — overlay trắng gần đặc + text "Thả để mở PDF", **arm khi `enter`** (`payload.paths` non-empty — API 2.11.1: `enter` có `paths`, `over` chỉ có `position`), **giữ qua `over`**, clear khi `leave/drop` (không border trang trí).

---

## 4. Settings schema — last_pdf + migration + save points

### 4.1 Rust (`settings.rs`, pattern đợt 2 tại `settings.rs:26-29`)

```
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LastPdf {
    pub path: String,
    pub page: u32,
    pub scroll_ratio: f32,
    pub zoom: f32,
}

// trong Settings:
#[serde(default, deserialize_with = "deserialize_last_pdf_tolerant")]
pub last_pdf: Option<LastPdf>,
```

- `#[serde(default)]` cho `Option` → settings cũ thiếu field load thành `None`, giữ nguyên mọi field khác — đúng pattern migration đợt 2 (test mẫu `settings.rs:82-105`).
- **Tolerant deserialize là BẮT BUỘC, không phải optional:** đường hiện tại `settings.rs:55-64` — `serde_json::from_value::<Settings>` fail → fallback **Settings::default() toàn struct**. Nếu `last_pdf` sai shape (vd `page` là string do bug TS) mà deserialize thẳng thì MẤT hotkey/pin/last_picker_view. `deserialize_with` helper trả `Ok(None)` khi sai shape thay vì propagate error. Thêm test theo mẫu `settings.rs:107-129` cho 3 case: thiếu → None; đúng shape → parse; sai shape → None + field khác còn nguyên.
- Round-trip ngược an toàn: bản mới ghi `last_pdf` xuống `settings.json`; nếu user rollback app cũ, field lạ sống nhờ `extra` flatten (`settings.rs:32-33`).
- `win_width`/`win_height`: **chỉ thêm nếu Option B ở section 5 được chọn.** Option A (khuyến nghị) → bỏ khỏi schema, không đụng.

### 4.2 TypeScript (`types.ts:26-35`, `settings-bridge.ts:9-17, 19-35`)

- `types.ts`: thêm `interface LastPdf { path: string; page: number; scroll_ratio: number; zoom: number; }`; `Settings.last_pdf: LastPdf | null`.
- `DEFAULT_SETTINGS` (`settings-bridge.ts:9-17`) thêm `last_pdf: null`; `normalizeSettings` (`settings-bridge.ts:19-35`) chỉ chấp nhận object đủ 4 field hợp lệ (path string khác rỗng, page int ≥ 1, scroll_ratio ∈ [0,1], zoom > 0) — sai shape → `null`. Clamp giá trị trước khi save: `scroll_ratio` vào [0,1], `zoom` vào [0.5, 3.0] (chốt J22, thống nhất mọi tài liệu).
- **Trap C1 (review bắt được):** `normalizeSettings` (`settings-bridge.ts:20-22`) whitelist `last_picker_view` chỉ nhận `icons`/`glyphs` — bắt buộc thêm `"pdf"`, không thì landing PDF qua restart hỏng hoàn toàn (mỗi `getSettings()` normalize về `"glyphs"`); test row A10 bắt buộc.
- Ghi qua `updateSettings(patch)` (`settings-bridge.ts:70-80`) — đã có saveChain tuần tự hóa (`settings-bridge.ts:51-63`) nên các flush liên tiếp không đua nhau trên đĩa. Không dùng riêng.

### 4.3 Save points (tiến độ đọc)

1. **Debounce 500ms** trên thay đổi page/scroll/zoom trong view PDF — hằng số riêng, KHÔNG reuse `DEBOUNCE_MS = 80` (`main.ts:38`, đó là debounce search). Mỗi thay đổi chỉ ghi state RAM, debounce mới gọi `updateSettings({ last_pdf })`.
2. **Flush khi rời view PDF:** trong `activateView` (`main.ts:611`) — nếu view trước là `pdf` và view mới khác → cancel debounce timer + save ngay. Điểm này trước `renderChrome()` (`main.ts:621`).
3. **Flush trước hide:** Esc handler (`main.ts:758-764`) — flush trước dòng `invoke("hide_popup")` (`main.ts:763`).
4. **Lỗ hổng đã biết — không có save point cho global hotkey hide:** hotkey handler Rust (`lib.rs:84-95`) và tray hide trực tiếp qua `window::hide` (`window.rs:20-24`), frontend không biết. Chỉ có debounce 500ms sống sót; webview sống khi ẩn (`window.rs:20-24` — "giữ webview sống") nên timer vẫn fire nếu app còn chạy. Mất ≤500ms tiến độ chỉ khi process bị kill trong cửa sổ đó. Chấp nhận MVP, ghi vào risk.
5. `openSequence` (`main.ts:635-649`) là restore-only, không flush.

### 4.4 Restore flow

Landing PDF xảy ra khi pin off và `last_picker_view = "pdf"` (`openSequence` `main.ts:641, 645`; `activateView` guard `main.ts:612` sẽ persist "pdf" như một picker bình thường — owner decision #6):

1. `renderContent` (`main.ts:109`) thấy view pdf: nếu `pdfDoc` còn trong RAM (section 7) → restore scroll/zoom từ RAM, **không** re-read file.
2. Lần đầu trong session (chưa có doc): đọc `settings.last_pdf`. `null` → empty state có nút "Chọn file" (pattern `renderEmpty` `src/ui/empty.ts:4-9` + nút Retry style `i-retry-btn` đã có ở icon error `main.ts:170-182`).
3. Có path → `read_pdf_bytes(path)`. Lỗi `"not_found"` (file xóa/dời) → empty state + nút chọn lại (owner decision #8). Lỗi khác → empty state + message nguyên nhân.
4. Load xong → render trang `page` → apply `zoom` → set `scrollTop = scroll_ratio × (scrollHeight − clientHeight)` **sau cùng** (chờ render promise + layout xong; ratio thay cho scrollTop tuyệt đối vì zoom đổi giữa các lần).
5. `zoom` giữ giá trị tuyệt đối (scale number), không ratio — khớp owner decision "zoom giữ nguyên" (acceptance #3).

---

## 5. Window size persistence — FINDING: plugin đã làm sẵn

**Code-truth:** `tauri-plugin-window-state` đã đăng ký sẵn (`lib.rs:37`; dep `Cargo.toml` `tauri-plugin-window-state = "2.4.1"`) và **đang hoạt động thật**: `%APPDATA%/com.quoc.glyphjet/.window-state.json` (một lần kiểm tại thời điểm viết) chứa `{"spotlight": {"width": 892, "height": 746, "x": 1445, "y": 486, ...}}` — kích thước user đã kéo đã được save lúc exit và restore lúc window tạo (kể cả khi `visible: false`, `tauri.conf.json:27`).

Hai phương án cho parent adjudicate:

- **Option A — rely on plugin (khuyến nghị, zero-diff):** owner decision #4 ("ghi nhớ kích thước đã kéo, restore lúc khởi động") đã thỏa. Không thêm field, không listener, không capability. Nhược điểm duy nhất: plugin chỉ save lúc exit — kill process đột ngột (shutdown/crash; `[profile.release] panic = "abort"` trong `Cargo.toml`) mất resize cuối, rollback về state của exit trước (vẫn là size đã nhớ, không về default 560×440).
- **Option B — như skeleton viết (settings `win_width`/`win_height` + resize listener + apply lúc init + clamp min 420×320 `tauri.conf.json:20-21`):** chi phí thật lớn hơn vẻ ngoài: 2 field Rust + TS (types/DEFAULT/normalize), listener debounce, `set_size` lúc init cần capability **`core:window:allow-set-size`** (chưa có trong `capabilities/default.json:13-25` — chỉ có show/hide/focus/center/start-dragging), và **đua nguồn** với plugin: 2 nơi set_size cửa sổ lúc startup. Chọn B thì phải disable flag SIZE/POSITION của plugin hoặc bỏ plugin — không được để cả hai.

Phụ tìm thấy trong quá trình verify: `popup_position` (`settings.rs:23`) hiện là **setting chết** — không có `set_position` nào trong `window.rs`; vị trí thực tế do plugin quản. Không đụng trong task này; note lại nếu cần dọn sau.

→ **Đã adjudicate: Option A** (master J19) — không thêm `win_width/win_height`, không đụng capability, không đụng flag plugin.

---

## 6. Keyboard impact — chính xác từng dòng sửa

### 6.1 Ctrl+1..4 renumber

- `main.ts:726-740` (trong `installMainKeyboard`): điều kiện `main.ts:732` thêm `"4"`; mapping `main.ts:736` thành `event.key === "1" ? "pdf" : event.key === "2" ? "timer" : event.key === "3" ? "icons" : "glyphs"`; comment `main.ts:726` cập nhật. Block này đứng TRƯỚC modal guard (`main.ts:742`) — hành vi "kể cả khi modal mở, đóng modal rồi nhảy" giữ nguyên, Ctrl+1 giờ đóng modal + vào PDF (`activateView` tự `closeModal` tại `main.ts:618`).
- `types.ts:41` `AppView` thêm `"pdf"`; `types.ts:45` `PickerView` thêm `"pdf"` (owner decision #6).
- `view-bar.ts:8-12` VIEWS: thêm `{ id: "pdf", label: "PDF" }` **đầu mảng** (owner decision #2 — PDF trái cùng). `renderViewBar` loop generic (`view-bar.ts:19-25`: `data-nav-index`, `data-view` theo index mảng) tự sinh đúng thứ tự cho 4 nút.

### 6.2 Bug tường minh bắt buộc sửa — guard whitelist viewbar

`keyboard-navigation.ts:81` (review đối chiếu code thật — :89 sai): `if (nextView !== "timer" && nextView !== "icons" && nextView !== "glyphs") return;` — KHÔNG sửa thì mũi tên `←/→` ở hàng tiêu đề qua nút PDF bị return câm (focus đứng, không đổi view). Thêm `"pdf"` vào whitelist (hoặc thay bằng lookup trên mảng AppView). Đây là điểm trượt dễ nhất của lane này.

### 6.3 focusViewLanding

`main.ts:283-286`: hiện `else focusSearchInput()` — PDF không có `.i-search-input` → `focus()` câm. Thêm nhánh `activeView === "pdf"`: focus control đầu của viewer (nút trang trước/sau, hoặc container viewer với `tabindex="-1"`).

### 6.4 Type-to-switch route (main.ts:662-675)

- `main.ts:663` `const dest = lastPickerView;` — khi `dest === "pdf"` hiện rơi vào nhánh else `main.ts:671` (`iconQuery += char` — sai: PDF không có ô search). Sửa 1 dòng: `const dest = lastPickerView === "pdf" ? "glyphs" : lastPickerView;` — nhánh glyphs `main.ts:664-670` tự điền query vào ô search, `activateView(dest)` `main.ts:675` chạy như cũ (owner decision #7).
- Hệ quả chấp nhận được (ghi cho reviewer): `activateView("glyphs")` qua guard `main.ts:612-617` sẽ persist `last_picker_view = "glyphs"` — user thật sự vào glyphs nên nhất quán với behavior đợt 2. **Đã adjudicate J21: giữ nguyên semantics.**
- Không đổi `handleTimerKey` (`main.ts:687-719`): type-to-switch chỉ active khi `activeView === "timer"` (`main.ts:767-770`) — ở PDF view gõ chữ KHÔNG nhảy view (owner không yêu cầu type-to-switch từ PDF).

### 6.5 Không xung đột viewbar arrows / Space

- `←/→` viewbar chỉ fire khi focus nằm trên nút viewbar (`navZoneOf` `keyboard-navigation.ts:378-391` đọc `data-nav-zone`); target body/control PDF không có zone → `handleKeydown` return sớm (`keyboard-navigation.ts:41-43`) không `preventDefault` → arrow chảy đến handler của PDF.
- **Thứ tự 2 listener document keydown:** `installKeyboardNavigation` đăng ký trước (`main.ts:848`) rồi `installMainKeyboard` (`main.ts:849`). Handler PDF (thêm vào `installMainKeyboard`, nhánh `activeView === "pdf"` cạnh `main.ts:767`) **bắt buộc check `event.defaultPrevented` đầu hàm** — nếu focus đang ở viewbar, keyboard-nav đã `preventDefault` (`keyboard-navigation.ts:81`) nhưng listener thứ hai vẫn nhận event. Không guard = double-handle (đổi view vừa đổi trang). Điểm dễ bug thứ hai.
- Space: toggle Timer chỉ chạy qua `handleTimerKey` trong nhánh timer (`main.ts:767-770`) → ở PDF view Space tự do làm page-down. Guard giống pattern Timer Space (`main.ts:691-697`): target là button/input → giữ native click; body → `preventDefault` + next page.
- ↑/↓ PDF = scroll body; không xung đột gì: PDF không có search bar nên không đụng nhánh search input của keyboard-nav (`keyboard-navigation.ts:22-37`), grid nav không tồn tại ở view này.
- Modal mở: các phím PDF nằm sau modal guard (`main.ts:742-748` return sớm) → tự động không nhận; Ctrl+1..4 vẫn đóng modal (đứng trước guard).

---

## 7. Memory lifecycle

- State module riêng (tên theo master scope `src/pdf-state.ts`): `pdfDoc: PDFDocumentProxy | null` + `currentPage` + `zoom` + `scrollRatio`, giữ trong RAM suốt session (owner decision #9). Webview sống khi ẩn (`window.rs:20-24`) → doc giữ nguyên qua hide/show → mở lại tức thì, restore từ RAM không re-read.
- **Mở file mới (dialog hoặc drop):** `await pdfDoc?.destroy()` (pdf.js API — giải phóng worker task + fetch) TRƯỚC khi load bytes mới. Load mới FAIL (file hỏng/too_large) → doc cũ đã mất: rơi vào empty state + nút chọn lại, không phục hồi doc cũ. Trade-off ghi rõ: swap-on-success giữ doc cũ khi fail nhưng cần 2 doc sống tạm (RAM spike 2x) — chọn destroy-first cho RAM predictable, MVP đọc nhanh chấp nhận mất doc cũ khi file mới hỏng.
- **Render model — continuous scroll stack (J24, chốt 2026-12-25 — SUPERSEDE single-canvas cũ):** container scroll dọc chứa stack các trang; mỗi trang có placeholder chiều cao tính từ viewport của page (cùng scale) → scrollHeight ổn định; render lazy: trang visible + buffer ±2 trang, trang rời buffer → hủy canvas con (giữ placeholder). Mỗi render: cancel render task đang bay của trang đó (`renderTask.cancel()`) rồi render vào canvas riêng + text layer rebuild. RAM ≈ doc bytes + vài viewport buffer (~10–30MB trên file 50MB) — có bounds, không render 500 trang.
- ←/→ = scroll tới đầu trang kề (label optimistic); chỉ số trang hiện tại = trang chứa viewport center; Space/PageUp/PageDown/Home/End cuộn stack (Home/End = đầu/cuối tài liệu) — khớp ui-flow §3b + verify A9 "cuộn 5 trang đầu".
- Không có loop nền khi ở view PDF (render là promise on-demand) — rAF loop duy nhất là Timer (~`main.ts:574-580`), chỉ active ở Timer view; các rAF còn lại là one-shot focus (main.ts:273/291/304 + keyboard-navigation.ts:91/208).
- App exit: không cần cleanup (process exit dọn hết); không giữ file handle nào sau `fs::read` (read-and-close trong command).

---

## 8. Risk list

1. **CSP chặn worker:** thiếu `worker-src 'self'` → pdf.js rơi "fake worker" main-thread (block UI popup, log cảnh báo trong console) — nhận biết qua console "Setting up fake worker", không crash. Áp cả dev (`tauri-utils-2.9.3/src/config.rs:2897`). Verify: DevTools console sạch + worker thread chạy trong Task Manager WebView2.
2. **Chunk không tách:** import tĩnh lỡ tay (ai đó `import * from "pdfjs-dist"` ở top-level) → main chunk tăng ~0.5MB, vi phạm acceptance #1. Verify: `dist/assets/` sau build — `index-*.js` so với baseline 2,004,717B (đo 2026-12-25), pdf.js trong chunk riêng, worker asset tồn tại.
3. **Capability thiếu:** Option B cần `core:window:allow-set-size` (chưa có, `capabilities/default.json:13-25`); plugin-dialog route cần dialog permissions. Route đề xuất (rfd + Option A) cần 0 permission mới — nếu invoke báo lỗi "not allowed" trong verify tức là route/capability lệch spec.
4. **Deadlock/fs:** `blocking_pick_file` trên main thread deadlock webview — bắt buộc `AsyncFileDialog` trong async command. File PDF đang mở bởi app khác khóa exclusive → `fs::read` lỗi → map `"read_failed"` → feedback, không crash (Windows sharing mode thường cho phép READ).
5. **`Vec<u8>` JSON IPC:** trả `Result<Vec<u8>, String>` thay vì `ipc::Response` → 50MB file ~200MB string IPC → treo popup. Buộc `tauri::ipc::Response` (section 2.1).
6. **Sai shape `last_pdf` giết cả settings:** deserialize thẳng fail → fallback DEFAULT toàn struct (`settings.rs:55-64`) → mất hotkey/pin. Buộc tolerant `deserialize_with` (section 4.1) + test 3 case.
7. **Double-handle keydown:** 2 document listeners (keyboard-nav đăng ký trước `main.ts:848`) — handler PDF không check `event.defaultPrevented` → arrow ở viewbar vừa đổi view vừa đổi trang (section 6.5).
8. **Render race:** render task cũ không cancel khi đổi trang/zoom nhanh → canvas đè nội dung trang/zoom cũ (section 7).
9. **Đua Option B với plugin:** nếu parent chọn Option B mà không disable flag SIZE/POSITION của window-state plugin → 2 nguồn set_size lúc startup, kết quả không đoán được (section 5). **Đã hết rủi ro: Option A chốt (J19).**
10. **Runtime API Chromium:** pdf.js 6 cần runtime API hiện đại; WebView2 evergreen OK, nhưng môi trường WebView2 fixed-version cũ (nếu owner cài kiểu đó) có thể lỗi runtime API — edge case, ghi nhận, không fix MVP.

---

## Open questions — ĐÃ ADJUDICATE (2026-12-25, master §3b)

1. Window persistence → **Option A** (J19). 2. standard_fonts/cmaps → **bỏ MVP**, ghi limitation (J13). 3. Drop scope → **mọi view**, chặn khi modal (J3). 4. Cap file → **KHÔNG cap** (J14). 5. `last_pdf` tolerant → **đúng**, None + 3 test case (J20). 6. Type-switch persist → **giữ semantics** (J21).
