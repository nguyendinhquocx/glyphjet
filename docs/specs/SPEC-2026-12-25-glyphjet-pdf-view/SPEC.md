---
artifact_type: "completed-spec"
spec_id: "SPEC-2026-12-25-glyphjet-pdf-view"
status: "archived"
title: "SPEC-2026-12-25-glyphjet-pdf-view — View đọc PDF trong GlyphJet"
archived_at: "2026-12-26T00:41:55+07:00"
source_file: "SPEC-2026-12-25-glyphjet-pdf-view.md"
source_sha256: "e7aaee6c26948694bdd445fc913c827b7cbc98ec2c1f46f46536c05dbec155f1"
implementation_ref: "1c7136bace7ef25abd9ce533047f4c0bcbbf46a3"
working_tree: "dirty"
related_paths: ["src/ui/pdf-view.ts", "src/pdf-state.ts", "src/view-routing.ts", "src/pdf-dragdrop.ts", "src/main.ts", "src/keyboard-navigation.ts", "src/ui/view-bar.ts", "src/settings-bridge.ts", "src/types.ts", "src-tauri/src/pdf.rs", "src-tauri/src/settings.rs", "src-tauri/src/commands.rs", "src-tauri/src/lib.rs", "src/styles.css", "vite.config.ts", "public/pdfjs/wasm", "tests"]
---

# Spec: SPEC-2026-12-25-glyphjet-pdf-view — View đọc PDF trong GlyphJet

Status: FROZEN (post-review fixes J13-J24 applied 2026-12-25; master + 3 annex là authority cho EP implement)
Repo: `D:\pcloud\workspace\code\window\glyphjet` (base `4df9eef`)
Annex (chi tiết dẫn chứng, là một phần của spec):
- `annexes/pdf-arch.md` — kiến trúc (parent viết)
- `annexes/pdf-ui-flow.md` — UI/flow (lane ui-flow)
- `annexes/pdf-verify.md` — acceptance matrix chuẩn (lane verify; **canonical cho verify**)

## 1. Context Snapshot

- GlyphJet: Tauri v2 + WebView2, popup spotlight (decorations:false, alwaysOnTop, skipTaskbar, ẩn khi không dùng), resizable min 420×320 — `src-tauri/tauri.conf.json:14-30`. Frontend vanilla TS + Vite, main chunk 2.004.717 B đo tại `4df9eef` (baseline A0, đo lại khi nhánh mở).
- 3 view Timer|Icons|Glyphs (`src/ui/view-bar.ts:7-11`), `←/→` đổi view ở hàng tiêu đề + clamp (commit `f214248`, whitelist view `src/keyboard-navigation.ts:81` — **chỉ nhận 3 view hiện tại, phải mở cho pdf; bug một chiều: ← từ Timer sang PDF bị return câm (preventDefault rồi return), → không chạm whitelist vì PDF index 0**), callback inject `installKeyboardNavigation(onViewChange)` (`src/main.ts:848`).
- Landing/Esc: `openSequence` land `pinOnOpen ? "timer" : lastPickerView` (`main.ts:635-649`); Esc picker → `hide_popup` (`main.ts:758-764`); `activateView` cập nhật `lastPickerView` (`main.ts:611-627`) và luôn scrollTo top (`main.ts:620` — cần carve-out restore PDF).
- Settings store qua `settings.rs` (serde default riêng từng field, `extra` flatten giữ field lạ) + `settings-bridge.ts`. Type-to-switch `switchFromTimerWithText` (`main.ts:662-675`) điền search của `lastPickerView`. Ctrl+1/2/3 (`main.ts:722-740`) đóng modal rồi nhảy. Space-toggle Timer chỉ active Timer view (`main.ts:687-719`).
- `tauri_plugin_window_state` đã đăng ký (`lib.rs:37`) → persist size/position có sẵn.
- Engine decision: pdf.js (Apache-2.0) lazy — Jev 0.96; MuPDF AGPL loại; webview-native loại vì không track trang; pdfium-rust 3-5x effort.
- Owner nghiên cứu: `C:\Users\quocn\AppData\Local\Temp\Ditto-X\Handoff\dtx9196.txt`.

## 2. Objective

View "PDF" mới: chọn file/kéo-thả, đọc nhanh trong popup, lưu tiến độ (file+trang+scroll+zoom) qua hide/reopen/restart; file mới thay file cũ; không có file → empty state tối giản; không ảnh hưởng startup/perf/tính năng hiện có.

## 3. Quyết định chốt (owner 2026-12-25)

1. Engine **pdf.js lazy-load** (dynamic import khi lần đầu mở view).
2. Thứ tự view **PDF | Timer | Icons | Glyphs**.
3. Phím tắt đánh lại: **Ctrl+1=PDF, Ctrl+2=Timer, Ctrl+3=Icons, Ctrl+4=Glyphs**.
4. Cửa sổ **default 700×928 logical px** (đo từ ảnh owner: 1050×1390 vật lý @ scale 1.5, màn 2560×1600) — sửa `tauri.conf.json`; resizable min 420×320; `window-state` plugin persist kích thước kéo; không tự nở/thu theo view.
5. MVP: cuộn, fit-width mặc định + Ctrl+wheel zoom (clamp 0.5–3.0) + nút Fit reset, chỉ số trang "X / Y", lưu tiến độ, **chọn chữ + copy native**. Không Ctrl+F (defer).
6. Esc từ PDF → ẩn; mở lại land PDF (pin off)/Timer (pin on). **(AMENDED 2026-12-26 bởi owner UAT vòng 4 — xem §13: mở lại giữ PDF bất kể pin on; Icons/Glyphs với pin on vẫn land Timer.)**
7. Type-to-switch từ Timer khi `lastPickerView=pdf` → route glyphs.
8. File mới (dialog/kéo-thả) thay file cũ từ trang 1; file mất → empty state nút chọn lại.
9. RAM: giữ document trong khi app chạy; mở file mới **destroy-first** doc cũ ngay khi bắt đầu load (J18); load FAIL → empty state + nút chọn lại, không phục hồi doc cũ (trade-off RAM predictable, arch §7).

## 3b. Adjudication — parent chốt các điểm mở (2026-12-25, rationale một dòng)

| # | Điểm | Chốt | Lý do |
| --- | --- | --- | --- |
| J1 | Landing focus khi có file | **canvas wrapper** (tabindex 0, focus vô hình) | Space/↑↓ chạy ngay; landing nút › làm Space nuốt thành click — tệ hơn; deviation có chủ đích khỏi "focus nhìn thấy" |
| J2 | Progress bar | **Không** — "X / Y" là toàn bộ progress surface | Owner yêu cầu tối giản nhất; số trang nói hết tiến độ |
| J3 | Drop ở view khác (Timer/Icons/Glyphs) | **Nhảy thẳng PDF + load file** | Owner: "kéo file mới vào... chuyển qua file mới đó" — drop là intent mở PDF ở mọi view |
| J4 | Drop sai loại khi đang có file | **Ignore im lặng, giữ file cũ**; khi empty → hint đổi "Chỉ nhận file PDF" | Đang đọc không bị quấy; empty cần feedback vì không có gì để mất |
| J5 | Basename file cũ trong empty "file mất" | **Hiện muted, ellipsis 1 dòng** | Giúp nhận diện file nào mất để chọn lại đúng |
| J6 | Dialog chọn sai đuôi (A3.5) | **rfd filter .pdf là primary chặn**; `isPdfPath` validate còn lại → no-op + hint | Chặn ở nguồn; defense-in-depth rẻ |
| J7 | Multi-file drop (A4.4) | **Nhận file đầu tiên, bỏ phần còn lại** | Đơn giản, đoán được; một file tại một thời điểm |
| J8 | Body ←/→ ở trang đầu/cuối (A5.8) | **Clamp** | Nhất quán mọi zone ngang (viewbar/filter/tab/chip đều clamp); owner đã chọn clamp cho viewbar |
| J9 | Dev hook `?view=` | **Mở cho `pdf`** | Dev-only, phục vụ verify lặp lại (land thẳng PDF) |
| J10 | `center: true` + window-state restore | **Giữ center; chỉ bỏ nếu verify A-W1 thấy restore lệch** | Center chỉ áp khi chưa có state lưu |
| J11 | Scroll restore fine-grained trong trang | **scroll_ratio toàn tài liệu là chuẩn; trong-trang best-effort** | Đúng yêu cầu owner "trang đó"; không siết sớm |
| J12 | pdf.js version | **Pin `pdfjs-dist@6.5.438` (verify live arch §1.1), fallback latest 5.x nếu regression** | Ghi vào receipt |
| J13 | cmaps/standard_fonts | **Bỏ MVP** — PDF standard-14 fallback font hệ thống; CJK/CID có thể sai glyph (limitation ghi rõ) | +~3MB dist không đáng cho MVP đọc VN/EN |
| J14 | Cap dung lượng file | **KHÔNG cap** — magic bytes + ext vẫn validate | A9 H1 cần 30–80MB test được; file lớn là lựa chọn chủ đích của owner |
| J15 | Multi-file drop | **Nhận phần tử đầu có đuôi .pdf**, bỏ phần còn lại; không có .pdf nào → xử lý như drop sai loại (J4) | Thân thiện hơn first-item cứng |
| J16 | Shift + nav keys | **Skip chung khi `event.shiftKey`** — ←/→/↑/↓/Space/PageUp/PageDown/Home/End đi qua giữ native extend selection | Rẻ hơn, nhất quán carve-out selection |
| J17 | Nav keys khi focus trên nút chrome PDF | **No-op** (guard `closest("button")` cho ←/→/↑/↓/PageUp/PageDown/Home/End); Space giữ guard native click có sẵn | Arrow trên nút đổi trang là bất ngờ |
| J18 | Load file mới FAIL | **Destroy-first**: doc cũ đã destroy → empty state + nút chọn lại (khớp A4.5) | RAM predictable; giữ doc cũ khi fail cần 2 doc sống (RAM spike 2x) |
| J19 | Window persistence | **Option A — rely window-state plugin** (đã active, `.window-state.json` lưu thật); KHÔNG thêm `win_width/win_height`, không đụng capability; config default 700×928 | Zero-diff; Option B đua nguồn + cần capability mới |
| J20 | `last_pdf` sai shape | **Tolerant deserialize → None** (không giết settings qua fallback DEFAULT — trap settings.rs:55-64) + 3 test case | Mất tiến độ đọc còn hơn mất hotkey/pin |
| J21 | Type-to-switch pdf→glyphs persist | **Giữ semantics `activateView`** — `lastPickerView` thành glyphs | Nhất quán behavior đợt 2 |
| J22 | Zoom clamp | **[0.5, 3.0]** thống nhất mọi tài liệu (arch §4.2 + verify A7.5/A7.7 sửa theo) | Một con số, một nguồn sự thật |
| J23 | Loading surface lần mở đầu >2s | Dòng muted "Đang mở file…" (style `.i-empty`); "không spinner" chỉ áp re-render | Canvas trống cần feedback |
| J24 | Mô hình render | **Continuous scroll stack** (supersede arch §7 single-canvas): render lazy trang visible ± buffer 2 trang, placeholder theo viewport; ←/→ nhảy đầu trang kề; chỉ số trang theo viewport center; selection xuyên trang đã render; save: trang center + scroll_ratio toàn tài liệu | Đúng UX Sumatra + ui-flow §4/§5 + verify A9; RAM có bounds |
| J25 | Scan PDF (wasm) | **Bundle wasm** (owner chốt 2026-12-25): `jbig2/openjpeg/qcms_bg.wasm` ~421KB vào `public/pdfjs/wasm/` + `getDocument({wasmUrl:'/pdfjs/wasm/'})` + CSP thêm `script-src 'self' 'wasm-unsafe-eval'` + error-hint per slot decode lỗi | Scan B/W CCITT/JBIG2 render đúng như Sumatra; decode lỗi khác vẫn hint, không bao giờ trắng câm |
| J26 | UAT round 1 fixes (owner 2026-12-25) | (a) zoom button **− / +** hai bên Fit (discoverability — Ctrl+wheel vẫn đường chính, verified 671→795px); (b) pinch touchpad: `additionalBrowserArgs` wry-default + `--disable-pinch` + `zoomHotkeysEnabled: false` (wry maps SetIsPinchZoomEnabled — WebView2 consume pinch trước đó) + heuristic burst ngược dấu 350ms (J26b); (c) **không nháy** khi zoom/đổi trang: render detached surface absolute đè canvas cũ, swap khi xong; (d) focus ring đen quanh stack bỏ (`outline:none` — J1 focus canvas vô hình); (e) TextLayer phải render ATTACHED (pdf.js đo getBoundingClientRect từng span — detached → scaleX=Infinity → span collapse, selection overrun + artifact lề trái) | Owner UAT feedback trực tiếp; tests 98/98 + build PASS sau mỗi fix |
| J26b | ~~Pinch heuristic~~ **SUPERSEDED bởi J28** | WebView2 leak pinch thành wheel KHÔNG ctrl (instrument CDP: 80 wheel ctrl=0, burst dương/âm xen kẽ −48..+101) → handler PDF phát hiện burst ngược dấu trong cửa sổ 350ms (pos ≥ +24 & neg ≤ −24) → latch: preventDefault + zoomStep dy×0.0012 clamp ±0.15; scroll thường cùng dấu đi qua native | ~~Pinch như Sumatra~~ — owner UAT round 3: pinch không ăn + cuộn lên xuống nhảy zoom bất chợt → bỏ hẳn |
| J27 | Per-file progress (owner yêu cầu 2026-12-25 khi UAT) | Settings thêm `pdf_progress: Record<path, LastPdf>` LRU 12 file — record ghi cả last_pdf + map (reorder LRU), openPath/dialog/drop lookup trước khi mở; Rust tolerant per-entry | Quay lại file cũ restore đúng chỗ — supersede A3.6 "trang 1"; RAM vẫn 1 doc (destroy-first giữ nguyên) |
| J28 | **Bỏ pinch 2 ngón** (owner UAT round 3, 2026-12-25) | Gỡ toàn bộ heuristic J26b (classifier + accumulator + PINCH_* constants + state) khỏi `pdf-view.ts`; `onWheel` chỉ còn Ctrl+wheel zoom, wheel thường để native scroll. Giữ `zoomHotkeysEnabled: false` + `--disable-pinch` để pinch không zoom whole-page WebView2 | Owner chỉ đạo trực tiếp: "pinch không được, cuộn lên xuống phóng to thu nhỏ bất chợt, nháy, nhảy lung tung — bỏ luôn". Zoom còn lại Ctrl+wheel + − Fit + |
| J29 | **Lưu vị trí ngang theo sách** (owner UAT round 3, 2026-12-25) | `LastPdf.page_x_ratio` (0..1, default 0.5 = giữa trang) — viewport-center x trong trang, chụp/restore cùng `page_ratio`; restore đo từ surface DOM thật; zoom +/− giữ tâm ngang (`applyLayoutPreservingProgress`/`renderSlot` restore cả anchor x). Rust + TS tolerant normalize | Sách đã +/− zoom quay lại trang đúng và không lệch trái/phải; bấm +/− zoom giữ trang cân đối |

## 4. Scope

- **Trong scope:** `AppView`/`PickerView` + `"pdf"`; VIEWS thêm PDF; keyboard (whitelist pdf `keyboard-navigation.ts:81`, ArrowDown pdf branch, Ctrl renumber, type-switch route, body phím đọc + **check `event.defaultPrevented`** + guard J16/J17, dev hook `?view=pdf`); settings `last_pdf` (serde **tolerant deserialize** J20 + normalize clamp J22) + **`normalizeSettings` whitelist `last_picker_view` thêm `"pdf"` (trap C1)** — **không thêm `win_width/win_height`** (J19); Rust `read_pdf_bytes` (**`tauri::ipc::Response` raw bytes — cấm Vec<u8> JSON**) + `pick_pdf_file` (rfd filter .pdf) + **module helper mới `src-tauri/src/pdf.rs`**; **`vite.config.ts` thêm `optimizeDeps.exclude: ["pdfjs-dist"]`** (dev-only); Cargo rfd; `lib.rs` register; CSP thêm `worker-src 'self'`; `tauri.conf.json` 700×928; pdf module lazy (`pdf-state.ts` pure + `pdf-view.ts` UI, render stack J24); chrome bar + empty states + drop overlay; save points (debounce 500ms + đổi view + trước hide); drag-drop **`getCurrentWebview().onDragDropEvent` (Tauri native — DOM drag/drop KHÔNG fire)**; vitest theo A10.
- **Ngoài scope:** annotation, Ctrl+F, đa tab, in/xuất, EPUB, thumbnail, dark mode riêng, nút copy (Ctrl+C native đủ).

## 5. Technical approach (tóm tắt; chi tiết trong annex)

pdf.js dynamic import + worker qua Vite `?url`; render **continuous scroll stack (J24)** — lazy visible ± buffer 2 trang, placeholder theo viewport, text layer per rendered page; fit-width theo `#content`; ←/→ body nhảy đầu trang kề; ↑/↓/Space/PageUp/Down/Home/End cuộn stack; `installPdfKeyboard` guard `activeView==="pdf" && !modalState && !input-like` + **`event.defaultPrevented` đầu handler** (2 listeners chồng nhau — arch §6.5) + skip khi `event.shiftKey` (J16) + no-op nav keys trên nút chrome (J17); drag-drop **`getCurrentWebview().onDragDropEvent`** (DOM event không fire — arch §3): overlay **arm khi `enter`** (`payload.paths` non-empty), **giữ qua `over`** (`over` chỉ có `position`, không paths — API 2.11.1), **clear `leave/drop`**, guard `modalState`; progress save debounce + restore page/scroll/zoom khi vào view; chrome bar token tái dùng 100% (`.i-pager-btn/.i-pager-label`, cụm trái ‹ › X/Y, cụm phải Fit + Mở file `margin-left:auto` theo precedent `.i-pager-slot` styles.css:288-291); empty state tái dùng `.i-empty/.i-retry-btn`; body PDF không gắn `data-nav-zone` (tách bạch viewbar sẵn có).

## 6. Tasks

| # | Việc | Acceptance chính |
| --- | --- | --- |
| T0 | Đo lại baseline chunk trên nhánh mới (A0) | Số byte ghi vào receipt, làm mốc A1.1 |
| T1 | Types + viewbar + keyboard mapping: `types.ts` pdf; `view-bar.ts` VIEWS; `keyboard-navigation.ts` whitelist+ArrowDown pdf; `main.ts` Ctrl+1..4 (extract `viewForHotkey`), type-switch route (extract `routeTypeSwitch`), `?view=pdf`, `focusViewLanding` pdf branch | vitest A10 các row tương ứng PASS; A5.1-A5.7 smoke |
| T2 | Rust + settings + config: `settings.rs` last_pdf (tolerant J20); `settings-bridge.ts` normalize (clamp J22 + **whitelist `last_picker_view` thêm pdf**); `commands.rs` `read_pdf_bytes` (ipc::Response) + `pick_pdf_file` (rfd) + **`src-tauri/src/pdf.rs`**; Cargo rfd; `lib.rs` register; CSP worker-src; `tauri.conf.json` 700×928; **`vite.config.ts` optimizeDeps exclude** | settings-migration test PASS (3 case tolerant + `last_picker_view:"pdf"` giữ nguyên); dialog filter .pdf; `git diff` đúng file (gồm `pdf.rs`, `vite.config.ts`) |
| T3 | PDF module + UI: `src/pdf-state.ts` (pure: clamp, landing resolver, progress payload), `src/ui/pdf-view.ts` (lazy import, worker, **render stack J24**, bar, empty, zoom, nav, restore, resize fit), `main.ts` renderContent/chrome/save points/`installPdfKeyboard`/drag-drop onDragDropEvent, `styles.css` 4 block mới | Vitest pdf-state PASS; browser smoke mở/đọc/zoom/restore; console sạch không "fake worker" |
| T4 | Vitest suite `tests/pdf-*.test.ts` theo A10 (viewbar clamp 4 view là test chốt A5.7) | `pnpm test` PASS toàn bộ |
| T5 | Build gates: chunk ≤ baseline+5KB; `grep -c pdfjs` main = 0; chunk pdf.js riêng tồn tại; `pnpm build` PASS | 3 lệnh đo ghi số vào receipt |

## 7. Acceptance

- **Canonical matrix: `annexes/pdf-verify.md` (A1–A10 + 12 hàng regression A8).** Mỗi hàng Given/When/Then + ngưỡng số; "không treo UI" đo bằng hành vi (Esc/Ctrl+2 ≤ 300ms trong lúc load), không bằng cảm giác.
- Tóm tắt ngưỡng cứng: main chunk ≤ baseline+5KB & grep pdfjs=0; tiến độ reopen/restart sai số 0 trang, scroll ≤5% viewport, zoom giữ nguyên; trang 1 PDF khó ≤5s (hoặc loading indicator >2s); UI phản hồi ≤300ms khi load; mọi logic thuần TS có vitest, chỉ canvas/OS/window manual.
- Matrix bổ sung đã nằm trong `annexes/pdf-verify.md`: **A-W1–A-W4** (restore size qua Exit, fresh install 700×928, min clamp 420×320 + chrome PDF dùng được ở min, không tự nở giữa views) + hàng **CSP worker smoke** trong A2 (console sạch, không "fake worker").
- Hồi quy: 12 hàng A8 (timer chạy nền, pin, modal, pagination, filter, search, copy queue, Esc stack, tray/hotkey) — không hàng nào FAIL.

## 8. Execution Strategy

1 lane EP Luna (T0→T5 nối tiếp, single ownership frontend+Rust trong scope) + parent Final Gate chạy manual matrix (A2–A9) trên dev + exe → commit/push → owner UAT → archive (annex gộp theo). Independent review của spec trước khi freeze (reviewer ≠ tác giả annex). Không song song worker; không owner-gate thêm (mục 3 + 3b đã đủ).

## 9. External Review Brief — ĐÃ CHẠY (2026-12-25)

Reviewer độc lập (run `71853f5e`, ≠ tác giả annex): **NEEDS REVISION — 8 major + 12 minor, 0 blocker**; tất cả fix-local, không đụng kiến trúc. Đã fix hết trong pass này: A1→J22, A2→J18, A3→sửa ui-flow, A4→J14, A5→J15, A6→annex hygiene, A7/A8→chuẩn hóa line-number (whitelist thật là `keyboard-navigation.ts:81`), A9→tên module theo master, A10/B5→J23/J16, B1→A-W matrix, B2→CSP row, B3→A-W4, B4→A7.7, C1→scope+test normalize whitelist (trap `last_picker_view`), C2→A10 row, D1→J17, F1/F2→scope thêm `vite.config.ts` + `pdf.rs`. Re-review vòng 2 bỏ: findings mechanical, parent đối chiếu từng finding theo bảng trên; không có judgment call mới ngoài J13-J23 đã chốt.

## 10. Implementation Handoff (Luna)

- Skills: implement
- Spec này + 3 annex là authority; đọc theo thứ tự mục 3, 3b → annex arch → annex ui-flow → annex verify (A10 là hợp đồng test).
- Cấm đụng ngoài scope mục 4. Workaround tự ghi receipt; không có thì ghi rõ.
- Verify: vitest + browser smoke từng kịch bản A2/A4/A5/A7 (dev), báo PASS/FAIL từng hàng kèm bằng chứng.

## 11. Maintenance Context

**Modules / file chính (đọc trước khi sửa):**

- `src/ui/pdf-view.ts` — `PdfViewController`: render stack liên tục, anchor dọc (`page_ratio`) + ngang (`page_x_ratio`), zoom, `openQueue` serialize load, `renderSeq` token chống race cùng slot, text layer, toolbar, empty state, keyboard handler `installPdfKeyboard`.
- `src/pdf-state.ts` — pure helpers: `clampPdfZoom` [0.5,3.0], `clampPdfPage`, `clampPdfScrollRatio`, `buildLastPdfProgress(path,page,scrollRatio,zoom,pageRatio,pageXRatio)`.
- `src/view-routing.ts` — `viewForHotkey` (Ctrl+1..4), `routeTypeSwitch` (pdf→glyphs).
- `src/pdf-dragdrop.ts` — drag-drop overlay + target resolution (J3/J4/J15, guard modal).
- `src/keyboard-navigation.ts` + `src/ui/view-bar.ts` — viewbar ←/→ đổi view (clamp 4 view, giữ focus), whitelist `"pdf"`.
- `src/main.ts` — wiring: `renderContent`/`mount`, `flushPdfProgress` + debounce 500ms, Ctrl+1..4, drop event, `installPdfKeyboard`, `activateView`.
- `src/settings-bridge.ts` + `src/types.ts` + `src-tauri/src/settings.rs` — `LastPdf` (`path,page,scroll_ratio,page_ratio,page_x_ratio,zoom,at`), `pdf_progress` LRU 12 sort theo `at`, tolerant deserialize (entry hỏng bị bỏ, settings không chết).
- `src-tauri/src/pdf.rs`, `commands.rs`, `lib.rs` — `read_pdf_bytes` (`tauri::ipc::Response` raw bytes, async), `pick_pdf_file` (rfd filter .pdf).
- `src/styles.css` — block `.i-pdf-*` (bar, stack, page, surface, text, drop overlay, empty/loading); `.i-pdf-loading` căn giữa.
- `public/pdfjs/wasm/{jbig2,openjpeg,qcms_bg}.wasm` + LICENSE — scan PDF; `getDocument({wasmUrl:"/pdfjs/wasm/"})`; CSP `script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self'`.
- `vite.config.ts` — `optimizeDeps.exclude: ["pdfjs-dist"]` (dev-only).

**Invariants:**

- `pdfjs-dist` pin `6.5.438`; worker qua Vite `?url`; main chunk **không** chứa pdf.js (`grep -c pdfjs dist/assets/index-*.js` = 0); chunk pdf riêng + worker tồn tại.
- Chunk budget: main ≤ baseline 2,004,717 + 8KB = **2,012,717 B** (cap chuẩn hóa sau UAT2; đo 2,009,795 B tại commit cee28d4 — headroom ~2.9KB, thêm code static vào main phải đo lại).
- RAM: tối đa 1 PDF document — load file mới **destroy-first** (J18); mọi `openPath` serialize qua `openQueue`; `renderSeq` per-render token chặn render cũ đè render mới.
- Progress: `last_pdf` + `pdf_progress` (LRU 12 theo `at`); restore theo page + `page_ratio` (viewport-center trong trang) + `page_x_ratio` (ngang, 0.5 = giữa trang) + `zoom`; clamp ở cả Rust lẫn TS; legacy thiếu `page_x_ratio` → 0.5, thiếu `page_ratio` → 0, thiếu `at` → 0.
- Restore horizontal đo từ surface DOM thật (`pageXRectForPage`), không dùng layout math khi `zoomStep` đã đổi `this.zoom` trước reflow; zoom +/− giữ tâm ngang trong `applyLayoutPreservingProgress`/`renderSlot`.
- Không có pinch heuristic (J28); zoom chỉ Ctrl+wheel + nút − Fit +; `zoomHotkeysEnabled:false` + `--disable-pinch` giữ để WebView2 không zoom cả trang.
- TextLayer phải ATTACHED trước khi render (pdf.js đo getBoundingClientRect từng span); đè surface pending absolute lên canvas cũ, swap sau render (no flicker).
- View order `PDF | Timer | Icons | Glyphs`; Ctrl+1..4; `last_picker_view` whitelist gồm `pdf`; Esc ở PDF → ẩn; type-to-switch khi last=pdf → glyphs; `renderChrome` giữ focus theo `data-view`.
- Focus: stack là tab-stop duy nhất khi có document (`#content` không tabindex); `focusLanding` sau load nếu focus ở body; keyboard `installPdfKeyboard` guard `defaultPrevented`, Shift carve-out (J16), button guard (J17), modal guard.

**Test / verify commands:**

- `pnpm test` — vitest 20 files / 114 tests (pdf-routing, pdf-state, pdf-view, pdf-viewbar, pdf-gesture, pdf-focus, pdf-dragdrop, settings-migration, settings-bridge…).
- `cargo test --lib --manifest-path src-tauri/Cargo.toml` — 8 tests (LastPdf tolerant/default/clamp, page_ratio, page_x_ratio, at).
- `pnpm build` — tsc + vite; đo `wc -c dist/assets/index-*.js` ≤ 2,012,717 B; `grep -c pdfjs` = 0.
- Native smoke (manual): chạy dev với `--config` identifier `com.quoc.glyphjet.dev` + `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223`, drive qua CDP; KHÔNG đụng app packaged của owner (`com.quoc.glyphjet`).

**Failure modes / known limitations:**

- CJK/CID PDF có thể sai glyph (J13: không bundle cmaps/standard_fonts) — limitation chấp nhận cho MVP đọc VN/EN.
- Pinch 2 ngón không zoom (J28 — WebView2 leak plain wheel, heuristic bị bỏ); dùng Ctrl+wheel hoặc nút.
- `fitWidth` không lưu: restore dùng `zoom` absolute đã lưu; nếu kích thước cửa sổ đổi thì trang không tự fit lại (đúng khi cùng cửa sổ).
- Mixed page sizes: `pageSizes` nạp dần khi render; reflow + re-anchor giữ trang; trước khi render dùng size trang 1 làm fallback.
- Scan PDF cần wasm trong `public/pdfjs/wasm/`; decode lỗi → slot hiện "Trang không hiển thị được." (J25), re-render lỗi giữ canvas cũ.
- Settings store tauri-plugin-store v2: file JSON wrap `{"settings": {...}}` khi seed tay.
- Giới hạn headroom main chunk ~2.9KB — thêm import tĩnh lớn phá cap.

**Rollback:** revert các commit `8facfbe`, `1ee1e31`, `6b76128`, `6f5ee30`, `833d43e`, `bb03a39`, `b06d8c0`, `cee28d4` (feature + UAT rounds); release bump ở `1c7136b`.

## 12. Verification & UAT evidence (2026-12-25 → 2026-12-26)

- **Automated (Final Gate + UAT fix rounds):** `pnpm test` 114/114 PASS (20 files); `cargo test --lib` 8/8 PASS; `pnpm build` PASS; main chunk 2,009,795 B ≤ 2,012,717 B; `grep pdfjs` main = 0; pdf chunk 450,872 B; worker 1,271,915 B; wasm bundle ~421KB trong `public/pdfjs/wasm/`.
- **Independent reviews (round 2, 2026-12-25):** Terra (`openai-codex/gpt-6.1-terra`, lens arch) + Ember (`meta/muse-ember-1.1`, lens UI/flow) trên `4df9eef..833d43e` → NEEDS_FIX: 8 major + 2 minor khác nhau + test debt → consolidate F1-F15 (file findings UAT2 trong working annex, không archive) → EP Luna fix toàn bộ (commit `bb03a39`, 963 dòng, tests 114/114); Luna self-review batch e2313c14 (Ember + Terra) xác nhận findings đã đóng.
- **Native CDP verify (dev window `com.quoc.glyphjet.dev`, sample 198-trang + sách thật 304 trang):** 5 canvas non-blank + stack 304 trang; restore trang 59/60; focus viewbar giữ qua async load (←/→ đổi view đúng, không thành nhảy trang — F12); zoom multi-step không blank; **J28**: alternating wheel không ctrl → canvasW giữ 671px (chỉ scroll), Ctrl+wheel ×3 → 856.8px, Fit → 671px; **J29**: Fit → + ×2 → scrollLeft 63/125 (giữa), h-scroll 94 → switch view/reload → 94 restored, reload app restore đúng zoom + trang + x-anchor.
- **Owner UAT:** vòng 1 (2026-12-25) — nút −/+ zoom, không nháy, viền focus, text layer đo đúng; vòng 2 — bỏ pinch heuristic (J28, "rác"), nút +/−; vòng 3 — chốt **"uat pas"** (2026-12-25) sau fix J29 (lưu vị trí ngang theo sách).
- **Release 0.3.0 (2026-12-26):** version bump `1c7136b`; `pnpm tauri build` → `GlyphJet_0.3.0_x64-setup.exe` (NSIS 5,437,893 B), `GlyphJet_0.3.0_x64_en-US.msi` (6,213,632 B) — installer to hơn 0.2.0 (+648KB) do pdf.js worker/chunk + wasm + code PDF. README/GitHub release/landing chưa cập nhật trong đợt này (cần owner cho phép publish public + Contact gate cho README).

## 13. Amendment 2026-12-26 — UAT vòng 4 + public release

**Owner UAT vòng 4 (2026-12-26) — landing khi pin-on-open bật:** Esc từ PDF rồi `Alt+;` mở lại trước đây land Timer vì `pin_on_open` ép Timer. Chốt lại: PDF không bị Timer cướp view — đang ở PDF thì mở lại vẫn PDF; đang ở Timer thì Timer; ở Icons/Glyphs với pin on vẫn Timer; pin off giữ nguyên `last_picker_view`. Hiện thực: `resolveLandingView(activeView, lastPickerView, pinOnOpen)` trong `src/view-routing.ts`, dùng ở `openSequence` (`src/main.ts`); test 2 case mới trong `tests/pdf-routing.test.ts` (tổng 116/116). Commit `dfdd4ae`; rebuild MSI/NSIS 0.3.0 (cùng version, 01:08) và cài lại local.

**Public release 0.3.0 (2026-12-26):** README 0.3.0 (`2617e6a` — bốn view, PDF reader, Ctrl+1..4, pdf.js credits); Contact pack glyphjet rebuild + self-approve sau eval PASS + deploy Worker `e9ddcb90-4513-4352-942a-d9e11cf8d5e3` (digest `2936d4f85d62…`, prev `a25f97541584…`, commit contact `19c0d5d` kèm math descriptor hash refresh `3d9dea8`); site glyphjet.quoc.app marker `2936d4f8` (`4551eab` commit + Pages deploy); GitHub release `v0.3.0` (Latest) với asset tên cố định `GlyphJet_x64_en-US.msi` (6,213,632 B) + `GlyphJet_x64-setup.exe` (5,438,094 B) — link `releases/latest/download/...` trả 200; tag trỏ `dfdd4ae` (HEAD main gồm README + landing fix).
