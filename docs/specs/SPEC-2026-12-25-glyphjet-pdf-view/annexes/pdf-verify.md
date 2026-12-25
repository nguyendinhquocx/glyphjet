# Annex verify — SPEC-2026-12-25-glyphjet-pdf-view (lens: verify/test)

Status: MERGED — adjudicated + review fixes 2026-12-25; **canonical verify matrix** (kèm A-W)
Lens: acceptance matrix đo được cho từng yêu cầu owner + phân ranh tự động/manual.
Base đọc: master `docs/specs/.working/SPEC-2026-12-25-glyphjet-pdf-view.md` §3 + §7; `package.json` scripts; `tests/` 13 file vitest (jsdom).

---

## 0. Baseline + môi trường đo (đối chiếu trước khi áp)

| Cái | Giá trị đo ngày 2026-12-25 tại HEAD `4df9eef` | Lệnh tái lập |
| --- | --- | --- |
| Main chunk frontend | `dist/assets/index-ydKBMe2P.js` = **2.004.717 bytes** (+ `__vite-browser-external` 33 B) | `git checkout <commit-đệm> && pnpm build && wc -c dist/assets/*.js` |
| Global hotkey mặc định | **Alt+;** (`src-tauri/src/hotkey.rs:1`) — hotkey user-configurable, kiểm settings trước khi test | đọc settings.json |
| Settings store | tauri-plugin-store, file `settings.json` (`src-tauri/src/settings.rs:12`), thư mục app config (`%APPDATA%\com.quoc.glyphjet\`) | mở file sau mỗi kịch bản persist |
| Thoát app sạch | Tray icon → **Exit** (`src-tauri/src/tray.rs:56-57`) — restart test dùng Exit, KHÔNG dùng taskkill mù | — |
| Test harness hiện có | vitest 2.1.8 + jsdom (`@vitest-environment jsdom`), UI = pure render functions testable (`tests/icon-ui.test.ts` pattern); `main.ts` imperative → KHÔNG unit-test được trực tiếp | `pnpm test` |
| Dev hook verify có sẵn | `?seedTimerMs=`, `?view=` — nhưng `?view=` hiện chỉ nhận `timer/icons/glyphs` (`src/main.ts:799`) | mở dev URL với query |

Quy ước PASS mọi matrix: mỗi hàng có Given/When/Then + cách đo + ngưỡng số. "Không treo UI" luôn đo bằng hành vi (Esc/Ctrl+2 phản hồi ≤ 300 ms), không bằng cảm giác.

---

## A1. Startup không đổi (yêu cầu owner 1 — số đo, không cảm tính)

| # | Metric | Cách đo | PASS khi |
| --- | --- | --- | --- |
| A1.1 | Main chunk không phình | Sau `pnpm build`: `wc -c dist/assets/index-*.js`, so với baseline A0 | ≤ baseline + **8 KB** (2,004,717 → cap 2,012,717; nâng từ +5KB sau UAT2 — glue code PDF view vượt 5KB cũ, bất biến thật là A1.3 grep + A1.2 chunk riêng); tăng vượt ngưỡng = FAIL, phải giải thích byte tăng từ đâu |
| A1.2 | pdf.js tách chunk riêng | Liệt kê `dist/assets/*.js` sau build | Tồn tại ≥ 1 chunk mới chứa pdf.js (tên khác `index-`, dung lượng cỡ ~450KB — số thật 6.5.438, sửa chữ "≥ 1 MB" review N2); PDF view chưa từng mở trong session thì chunk này không được fetch (Network tab devtools: 0 request tới chunk pdfjs lúc startup) |
| A1.3 | Main chunk sạch pdf.js | `grep -c "pdfjs" dist/assets/index-*.js` | = **0** (dynamic import thật, không bị Vite kéo ngược vào main) |
| A1.4 | Thời gian mở app | Chạy exe baseline (build từ commit đệm) và exe mới cạnh nhau; mỗi bản cold start 3 lần: Exit tray → khởi động → Alt+; mở popup → bấm stopwatch từ phím Alt+; đến content Timer render | Chênh lệch trung bình giữa 2 bản ≤ **0,5 s** và không xuất hiện khung trắng/spinner lạ; ghi số từng lần vào receipt |
| A1.5 | Latency mở popup sau start | Mở popup ngay lập tức sau khởi động (lúc index đang build nền) | Browse/Timer hiển thị tức thì như cũ; không block vì pdf.js (pdf.js chưa được import lúc này) |
| A1.6 | Startup settings | Mở app lần đầu sau upgrade từ 0.2.0 đang cài | Settings cũ load nguyên vẹn (pin, hotkey, last_picker_view), không log WARN mất settings |

Ghi chú: A1.1–A1.3 là số cứng (script đo được, xem A10); A1.4 là đo tay có số, không PASS bằng "thấy nhanh như thường".

---

## A2. Tiến độ qua restart (yêu cầu owner 2 — bước tay chính xác)

Chuẩn bị: PDF mẫu ≥ 30 trang, đặt `D:\tmp\glyphjet-verify\sample30.pdf` (ghi số trang thật vào receipt).

### Kịch bản A2-x: `pnpm tauri dev`, hide/reopen (cùng process)

1. `pnpm tauri dev`, đợi compile xong.
2. Alt+; mở popup → **Ctrl+1** (PDF view) → empty state → nút chọn file → mở `sample30.pdf`.
3. Đợi trang 1 render. Ấn **Space/→** hoặc cuộn tới đúng trang **12** (số control bar hiển thị `12/30`).
4. Cuộn dọc để nội dung trang 12 ở giữa viewport (scroll_ratio ≈ 0,5 — đo bằng mắt theo mép nội dung, hoặc nếu arch expose ratio thì đọc `last_pdf.scroll_ratio` trong settings.json).
5. Ctrl+wheel zoom lên 1 mức (VD 150%) — nhớ mức.
6. **Chờ ≥ 2 s** (debounce save 500 ms + dư địa), rồi **Esc** → popup ẩn.
7. Alt+; mở lại.
8. Assert: view PDF active (pin Tắt) / land Timer (pin Bật, mở lại PDF bằng Ctrl+1); cùng file; số `12/30`; cùng đoạn nội dung ở viewport (sai lệch ≤ 1 dòng ở cùng zoom); zoom đúng mức bước 5.

### Kịch bản A2-y: restart thật (settings phải sống qua process death)

1. Lặp bước 2–6 ở trên (đang ở trang 12, zoom 150%).
2. Tray icon → **Exit** (app thoát hẳn process — check tray biến mất).
3. Chạy lại `pnpm tauri dev` (hoặc exe bước A2-z).
4. Alt+; → Ctrl+1 → assert y hệt bước 8 (file + trang + scroll + zoom).
5. Mở `settings.json` (`%APPDATA%\com.quoc.glyphjet\settings.json`): có `last_pdf` đúng shape `{path, page, scroll_ratio, zoom}`, `page: 12`, `path` trỏ đúng file; các field cũ (`pin_on_open`, `last_picker_view`, `last_type`, `last_category`) nguyên vẹn.

### Kịch bản A2-z: exe build

1. `pnpm tauri build` → cài MSI hoặc chạy trực tiếp `src-tauri/target/release/glyphjet.exe`.
2. Lặp toàn bộ A2-x + A2-y trên exe. Dev-only chunk khác bản dev không được làm khác hành vi persist.

| PASS khi | Ngưỡng |
| --- | --- |
| Trang sau reopen/restart | Sai số **± 0 trang** |
| Scroll ratio | Sai lệch ≤ **5 % viewport** (cùng zoom) |
| Zoom | Giữ nguyên đúng mức đã đặt |
| Settings round-trip | Field cũ không mất; `last_pdf` không rò vào các view khác |
| Không regression landing | pin Bật vẫn land Timer; pin Tắt land `lastPickerView` (với `lastPickerView=pdf` thì land PDF — master §3.6) |
| Console khi mở PDF lần đầu | Không log `Setting up fake worker` — `worker-src 'self'` hoạt động (gap #5, review B2) |

---

## A3. File mới thay cũ; file mất → empty state (yêu cầu owner 3)

| # | Bước | Assert |
| --- | --- | --- |
| A3.1 | Mở `A.pdf` (3 trang) → đọc tới trang 2 → nút "mở file" chọn `B.pdf` (10 trang) | Viewer hiển thị B từ trang **1** (không thừa kế trang 2 của A); control bar hiện đúng tên/`1/10` |
| A3.2 | Esc → mở lại | Vẫn B, tiến độ của B (không quay về A) |
| A3.3 | Exit app → **di chuyển** `B.pdf` đi chỗ khác → mở app → Ctrl+1 | **Empty state** hiển thị (không trắng màn, không crash, không spinner treo); empty state có nút chọn lại |
| A3.4 | Từ empty state, chọn `C.pdf` | Render OK; `settings.json.last_pdf` cập nhật thành C |
| A3.5 | Nút chọn file → chọn `.txt` / `.png` | Dialog filter .pdf chặn chọn (J6); nếu vẫn qua: `isPdfPath` chặn → no-op + hint "Chỉ nhận file PDF", không crash, không render rác |
| A3.6 | Mở lại file A sau khi đã qua B (quay lại A.pdf) | **A restore đúng vị trí đã đọc của A** (J27 per-file progress map, LRU 12 file — supersede quyết định cũ "A mở từ trang 1"); file chưa từng mở → trang 1; doc RAM vẫn destroy-first (chỉ 1 doc trong RAM) |

---

## A4. Kéo-thả (yêu cầu owner 4)

Điều kiện: popup đang visible (Alt+;), Explorer mở sẵn cạnh đó.

| # | Bước | Assert |
| --- | --- | --- |
| A4.1 | Kéo `D.pdf` từ Explorer **thả vào popup đang ở Timer view** | **Chốt J3 (nhánh a)**: tự chuyển PDF view + render D, `last_pdf` cập nhật |
| A4.2 | Thả khi đang ở PDF view có file cũ | Thay file cũ (giống A3.1) |
| A4.3 | Thả `photo.png` / `notes.txt` | Bị chặn: không render, không crash, view hiện tại giữ nguyên |
| A4.4 | Thả nhiều file cùng lúc | Nhận **phần tử đầu có đuôi .pdf** (J15), bỏ phần còn lại; không crash, không render lặp |
| A4.5 | Thả file PDF hỏng (0 byte / file giả đuôi .pdf) | Không crash; **empty state + nút chọn lại** (destroy-first J18 — doc cũ không phục hồi); app dùng tiếp được |

---

## A5. Phím (yêu cầu owner 5)

Phân zone bắt buộc: cùng là ←/→ nhưng focus trên **viewbar button** = đổi view; focus trong **body PDF/viewer** = đổi trang. Test cả hai focus state, không gộp.

| # | Phím | Điều kiện | Assert |
| --- | --- | --- | --- |
| A5.1 | Ctrl+1 | Bất kỳ view nào | → PDF |
| A5.2 | Ctrl+2 | Bất kỳ view nào | → Timer |
| A5.3 | Ctrl+3 | Bất kỳ view nào | → Icons |
| A5.4 | Ctrl+4 | Bất kỳ view nào | → Glyphs (mới — hiện chỉ có Ctrl+1..3, `src/main.ts:726-740`) |
| A5.5 | Ctrl+2 khi modal icon đang mở | Modal mở ở Icons | Đóng modal + nhảy Timer (pattern hiện có, không kẹt modal) |
| A5.6 | Viewbar ←/→, 4 view | Focus trên nút viewbar | PDF→Timer→Icons→Glyphs (→); chiều ngược lại (←); giữ focus trên nút view mới sau mỗi bước |
| A5.7 | Viewbar ← tại PDF / → tại Glyphs | Focus viewbar | **Không đổi** (clamp 2 đầu, không wrap) — ⚠ `navigateViewbar` trả về sớm nếu view không thuộc {timer,icons,glyphs} (`src/keyboard-navigation.ts:81` — bug một chiều ← từ Timer; → không chạm whitelist vì PDF index 0) — implement mở union cho `pdf`, test này là điểm chốt |
| A5.8 | Body ←/→ | Focus trong viewer PDF, có file | Đổi trang −1/+1; trang 1 ← giữ trang 1; trang cuối → giữ (**clamp chốt J8**, không wrap) |
| A5.9 | Body ↑/↓ | Focus viewer | Cuộn dọc (không đổi view, không nhảy viewbar) |
| A5.10 | Space | Focus viewer PDF | Xuống trang/đoạn kế (skeleton mục 5); không toggle timer |
| A5.11 | Space | Timer view | Vẫn toggle timer như cũ (`src/main.ts:766-770` chỉ route handleTimerKey khi `activeView==="timer"` — giữ nguyên) |
| A5.12 | Space | Icons/Glyphs | No-op như hiện trạng |
| A5.13 | Type-to-switch | Timer view + `lastPickerView=pdf` (set bằng cách Ctrl+1 trước rồi Ctrl+2 về Timer) | Gõ `a` → nhảy **Glyphs** (không phải PDF — master §3.7), query `a` nằm trong ô search Glyphs; gõ tiếp `b` → query `ab` |
| A5.14 | Type-to-switch cũ | Timer + `lastPickerView` = icons/glyphs | Route như cũ (điền search view tương ứng) — không regression |
| A5.15 | Esc từ PDF | Đang PDF view | Popup ẩn (`hide_popup`); mở lại land theo pin (A2 PASS criteria hàng cuối) |
| A5.16 | Search caret | Focus ô search Glyphs/Icons | ←/→ di chuyển caret, KHÔNG đổi view (`src/keyboard-navigation.ts:19-23` giữ nguyên) |

---

## A6. Chọn chữ + copy (yêu cầu owner 6)

| # | Bước | Assert |
| --- | --- | --- |
| A6.1 | Mở PDF có text thật → kéo chuột chọn 1 câu trong text layer | Selection hiển thị (highlight), không biến mất ngay |
| A6.2 | Ctrl+C → mở Notepad → Ctrl+V | Text khớp câu đã chọn: đúng thứ tự ký tự, không lỗi glyph/mã hóa, không lặp |
| A6.3 | Kéo chọn qua ≥ 2 dòng | Text giữ đúng thứ tự + xuống dòng hợp lý |
| A6.4 | Copy trong PDF scanned (không text layer) | Không chọn được gì nhưng KHÔNG crash; cuộn/zoom vẫn hoạt động |
| A6.5 | Copy glyph thường (luồng cũ) sau khi đã dùng PDF | Vẫn hoạt động (clipboard bridge không bị đè) |

---

## A7. Zoom Ctrl+wheel + fit-width (yêu cầu owner 7)

| # | Bước | Assert |
| --- | --- | --- |
| A7.1 | Mở PDF lần đầu | **Fit-width mặc định**: nội dung khít mép trong popup, không scroll ngang thừa |
| A7.2 | Ctrl+wheel lên / xuống | Zoom tăng/giảm từng bước; nội dung scale theo; scroll ngang xuất hiện khi vượt fit |
| A7.3 | Nút reset zoom | Về fit-width |
| A7.4 | Zoom giữ qua ẩn/mở + restart | Đã phủ trong A2 (bước 5 + assert 8) — cross-ref |
| A7.5 | Zoom mức lớn (≥ 250 %) rồi cuộn | Không crash, không render khối đen; phản hồi mỗi thao tác ≤ 1 s |
| A7.7 | Zoom chạm biên clamp | Ctrl+wheel vượt biên | Dừng đúng ở **0.5 và 3.0** (J22), không vượt |
| A7.6 | Kéo cửa sổ to/nhỏ khi đang fit-width | Layout không vỡ (nội dung không tràn ngoài, control bar không biến mất); zoom vẫn thao tác được sau resize |

---

## A8. Không hồi quy — checklist từng tính năng cũ (yêu cầu owner 8)

Chạy trên build mới, từng hàng một. Có thể dùng dev hook `?seedTimerMs=3540000` để không phải chờ timer thật.

| # | Tính năng cũ | Cách check | PASS khi |
| --- | --- | --- | --- |
| R1 | Timer chạy nền | Start timer → Ctrl+1 sang PDF → đợi 30 s → Ctrl+2 quay lại | Đồng hồ tiếp tục đúng, không reset/dừng; nhãn giờ trên tab Timer vẫn cập nhật (`updateTimerTabLabel`) |
| R2 | Timer qua hide/reopen | Timer đang chạy → Esc ẩn → Alt+; mở lại | Timer vẫn chạy, elapsed đúng |
| R3 | Pin | pin Bật → Esc/mở lại luôn land Timer; pin Tắt → land `lastPickerView` | Không đổi hành vi (`src/main.ts:635-649`, `759-766`) |
| R4 | Modal icon | Icons → focus ô → `i` → modal mở; Esc trong modal chỉ đóng modal (không ẩn app); Ctrl+3/4 khi modal mở → đóng + nhảy | Giống hiện trạng |
| R5 | Grid pagination Icons | ≥ 130 item → pager `Page 2/3`; render lại không nhân đôi pager | Giống hiện trạng (coverage vitest có sẵn `tests/icon-ui.test.ts` + smoke tay) |
| R6 | Filter Glyphs (chips type/group) | Đổi type → groups đổi; chọn group → grid lọc đúng | Giống hiện trạng |
| R7 | Filter nguồn Icons | Đổi filter nguồn (all/tabler/...) | Grid lọc đúng |
| R8 | Search + Enter copy | Gõ query → kết quả đúng; Enter copy kết quả đầu | Giống hiện trạng; không phím mới nuốt ký tự search (A5.16) |
| R9 | Copy queue | Copy liên tiếp vài glyph | Không mất copy (clipboard bridge nguyên vẹn) |
| R10 | Esc stack | Modal → Timer pin Bật → picker: Esc lần lượt | Đúng từng tầng như hiện trạng |
| R11 | Hotkey + tray | Alt+; toggle popup; tray Open/Exit; startup toggle | Hoạt động như cũ |
| R12 | Suite tự động | `pnpm test` + `pnpm build` | PASS toàn bộ (spec acceptance 8) |

---

## A9. PDF khó (yêu cầu owner 9)

Tiêu chí chấp nhận là **"mở được, cuộn được, không treo UI"** — KHÔNG phải "mượt như Sumatra". "Không treo UI" đo bằng hành vi: Esc và Ctrl+2 luôn phản hồi ≤ 300 ms kể cả trong lúc load/cuộn; không crash process; không dialog lỗi Windows.

| # | File | Bước | PASS khi |
| --- | --- | --- | --- |
| H1 | PDF scanned lớn (~30–80 MB, scan 20–50 trang) — **dùng cả scan B/W (CCITT/JBIG2, J25 wasm phải render đúng) lẫn scan màu JPEG** | Ctrl+1 → mở file; trong lúc load bấm Ctrl+2; quay lại PDF; cuộn hết 5 trang đầu; Esc ẩn; mở lại | Trang 1 hiển thị ≤ **5 s** HOẶC có chỉ báo loading nếu > 2 s; UI phản hồi trong lúc load (Ctrl+2 ≤ 300 ms, Esc-hide ≤ 300 ms — async read sau fix Rust F1); cuộn được (giật được chấp nhận, đóng băng > 2 s mỗi bước là FAIL); không crash; tiến độ lưu đúng trang sau reopen |
| H2 | PDF > 500 trang (text) | Mở → assert `1/500+`; → × 50 lần nhảy tới trang ~250; Space × 10 liên tục; nhảy trang 300 → Esc → restart → mở lại | Trang 1 ≤ 5 s; số trang hiển thị đúng; mỗi bước trang/cuộn phản hồi ≤ 1 s; progress lưu đúng trang cao (trang 300 ± 0 sau restart); không crash |
| H3 | Quan sát RAM (không fail) | Task Manager trong H1/H2 | Ghi chú số MB cho merge tham khảo; chỉ fail nếu RAM tăng vô hạn khi cuộn lặp (rò rỉ doc cũ không hủy — skeleton mục 3.9) |

Chuẩn bị file: H1 tạo từ scan máy ScanSnap/app scan bất kỳ; H2 dùng PDF công khai ≥ 500 trang hoặc gộp file mẫu bằng tool merge. Đặt cả hai trong `D:\tmp\glyphjet-verify\`, KHÔNG commit vào repo.

---

## A10. Tự động vs manual (yêu cầu owner 10)

### Viết được bằng vitest hiện có (jsdom, file mới `tests/pdf-*.test.ts`, pattern `icon-ui.test.ts` / `settings-migration.test.ts`)

| Test | Điều kiện khả thi | Ghi chú |
| --- | --- | --- |
| `renderViewBar` 4 view: thứ tự PDF\|Timer\|Icons\|Glyphs, `data-view="pdf"`, active class, nhãn Timer update không re-render | Có sẵn — chỉ cần VIEWS thêm PDF đầu mảng (`src/ui/view-bar.ts:7-11`) | Rủi ro thấp nhất, viết đầu tiên |
| `navigateViewbar` clamp 4 view: dispatch ArrowRight từ PDF → onViewChange("timer"); ArrowLeft tại PDF + ArrowRight tại Glyphs → KHÔNG gọi callback | Phải mở union view trong `src/keyboard-navigation.ts:96-98` | Test fail trước khi implement mở — đúng vai trò test chốt hành vi |
| Hotkey → view map `Ctrl+1..4` | CHỈ nếu implement extract pure helper (VD `viewForHotkey(key)`); giữ trong `main.ts` thì chuyển manual | Khuyến nghị extract — hàng rào 10 dòng, test được trọn vẹn |
| Type-to-switch route `pdf → glyphs` | CHỈ nếu extract pure `routeTypeSwitch(lastPickerView)` | Như trên |
| Settings migration: settings 0.2.0 thiếu `last_pdf` → None (**không có `win_width`/`win_height` — Option A J19**); round-trip giữ nguyên; `last_pdf` rác (ratio ngoài 0..1, page âm) → **None, không giết settings** (3 case — J20); **`last_picker_view:"pdf"` giữ nguyên qua normalize (trap C1)** | `normalizeSettings` (`src/settings-bridge.ts`) mở rộng | Pattern đúng `tests/settings-migration.test.ts` |
| PDF progress pure module (clamp ratio, build payload `{path,page,scroll_ratio,zoom}`, parse page) | CHỈ nếu extract module pure (VD `src/pdf-state.ts`) thay vì nhét vào `main.ts` | Khuyến nghị mạnh — mọi số học tiến độ test được mà không cần canvas |
| Landing resolver `resolvePdfLanding(last_pdf, fileExists) → "viewer" | "empty"` | CHỈ nếu extract pure | Test empty-state logic không cần file thật |
| Validate đuôi `.pdf` (case-insensitive, path rỗng) | Extract pure `isPdfPath` | Nhỏ, viết kèm |

### Tự động được nhưng NGOÀI vitest (1 dòng lệnh, có thể gói script nhỏ sau merge — không tạo trong annex này)

- A1.1 `wc -c dist/assets/index-*.js` so baseline sau `pnpm build`.
- A1.3 `grep -c "pdfjs" dist/assets/index-*.js` = 0.
- A1.2/liệt kê chunk: `ls dist/assets` sau build.

### Manual bắt buộc (jsdom không mô phỏng được)

Canvas/worker pdf.js render thật trong WebView2; drag-drop native từ Explorer (A4); dialog Rust (A3.1, A3.5); copy vào Notepad thật (A6); đo thời gian mở app + byte trên build thật (A1.4); restart qua tray Exit trên dev và exe (A2); toàn bộ A8 regression trên app thật; A9 file khó. `pnpm test`/`pnpm build` PASS là evidence tự động duy nhất trong A8-R12.

Tỷ lệ mục tiêu: mọi logic thuần TS (view bar, clamp, migration, progress math, routing) phải có vitest; chỉ phần "chạm canvas/OS/window" mới manual. Nếu merge xong mà progress math nằm trong `main.ts` → đánh dấu nợ: manual-only với lý do, không gọi là đủ.

---

## A-W. Window size + view switch (merge 2026-12-25 — review B1/B3)

| # | Given | When | Then (PASS) |
| --- | --- | --- | --- |
| A-W1 | App đang chạy, kích thước bất kỳ ≠ default | Kéo cửa sổ tới size X → tray Exit → mở lại (exe hoặc dev) | Restore đúng size X (đối chiếu `.window-state.json` `%APPDATA%/com.quoc.glyphjet/` + mắt); position hợp lệ không ra ngoài màn |
| A-W2 | Xóa `.window-state.json` (simulate fresh install) | Mở app lần đầu | Kích thước = **700×928 logical** (master §3.4) |
| A-W3 | Cửa sổ thu về min | Kéo xuống 420×320, mở PDF view có file | Chrome PDF bar + canvas dùng được ở min; không vỡ layout |
| A-W4 | Đang ở bất kỳ view nào | Ctrl+1↔Ctrl+2 qua lại 5 lần | Kích thước cửa sổ **KHÔNG đổi** (không auto-resize giữa views — master §3.4) |

## Gaps / lưu ý cho merge — ĐÃ GIẢI QUYẾT (2026-12-25)

1. **`navigateViewbar` chặn `pdf`** → đã vào master scope + A5.6/A5.7 test chốt (line thật `:81` — review A7).
2. **Dev hook `?view=`** → chốt mở cho `pdf` (J9).
3. **Branch "tùy arch"** → đã chốt hết: A3.5 (J6), A4.1 (J3), A4.4 (J15), A5.8 (J8).
4. **Window size matrix** → đã thêm A-W1–A-W4 (B1/B3).
5. **CSP worker smoke** → đã thêm hàng trong A2 PASS (B2).
6. **Baseline chunk** → giữ nguyên: đo lại baseline ngay khi tạo nhánh PDF trước commit đầu (T0).
