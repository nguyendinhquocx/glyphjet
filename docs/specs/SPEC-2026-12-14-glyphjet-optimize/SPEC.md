---
artifact_type: "completed-spec"
spec_id: "SPEC-2026-12-14-glyphjet-optimize"
status: "archived"
title: "GlyphJet optimize — search parity + UI system (đợt 1), Icons + Timer (đợt 2)"
archived_at: "2026-12-14T19:55:36+07:00"
source_file: "SPEC-2026-12-14-glyphjet-optimize.md"
source_sha256: "cd94b6261d0e4abaafb6ae5887679712699a9ac70e2fe54753b1e4b87709c7d6"
implementation_ref: "f20a7c97e1b331f31c1e3452a0f017b37ae808a3"
working_tree: "clean"
related_paths: ["src/search.ts", "src/main.ts", "src/ui", "src/icon-catalog.ts", "src/timer.ts", "src/copy-queue.ts", "src-tauri/src/settings.rs", "scripts/sync_icons.py", "tests"]
---

# Spec: GlyphJet optimize — search parity + UI system (đợt 1), Icons + Timer (đợt 2)

## Context Snapshot

- Project / module: GlyphJet desktop (`D:\pcloud\workspace\code\window\glyphjet`, Tauri v2 + vanilla TS, bản cài 0.1.5) + web icon catalog (`D:\pcloud\workspace\code\website\icon`, https://icon.quoc.app/).
- Stack / runtime: Tauri 2 + WebView2; FlexSearch 0.7.43 trong app, 0.8.212 trên web; data text hai bên giống hệt từng byte (14.870 item, md5 `5321d2a02a29866e16d2b7dfb0b54862`, cơ chế `scripts/sync_data.py`).
- Current behavior: popup Alt+; reset toàn bộ về Emoji browse + autofocus ô search (`src/main.ts:116-126`); text index build lazy đồng bộ ở lần search đầu (không phải lúc startup — `src/main.ts` lazy init); search pill có viền; hàng tab/chip selected bằng nền xám; scrollbar dọc lộ; browse render toàn bộ group vào DOM (kaomoji lớn nhất 1.538 ô); search hai bên lệch nhau ở stopwords, variant slot alias, veto non-ASCII, exact boost, typo fallback, cap kết quả, phiên bản FlexSearch — đo thực: web query `search` và `haert` đều ra 0 kết quả ở Icons.
- Desired behavior: một thuật toán search dùng chung app+web có golden test khoá parity; UI theo Owner Baseline (ô search nền xám không viền, focus đổi nền 1 bậc; mục chọn chỉ đậm + đen trên nền trong suốt; scrollbar ẩn hiển thị nhưng cuộn được); đợt 2 thêm view Icons (Tabler + Material outlined, embed lazy, copy SVG mặc định) và Timer view có ghim mở-app (pin-on-open, mặc định Bật, trần 24h).
- Relevant files to read:
  - App: `src/search.ts`, `src/main.ts`, `src/keyboard-navigation.ts`, `src/state.ts`, `src/styles.css`, `src/settings-bridge.ts`, `src/ui/grid.ts`, `src/ui/search-results.ts`, `src/data.ts`, `scripts/sync_data.py`, `scripts/bench-search.mjs`, `tests/search.test.ts`, `src-tauri/src/lib.rs`, `src-tauri/src/window.rs`, `src-tauri/src/settings.rs`, `src-tauri/src/commands.rs`, `src-tauri/tauri.conf.json`
  - Web: `src/search.ts`, `src/main.ts`, `src/icon-grid.ts`, `src/detail.ts`, `src/catalog-types.ts`, `scripts/catalogs/build-tabler.mjs`, `scripts/catalogs/build-material-symbols.mjs`, `scripts/sync.mjs`
  - Chuẩn hệ: `D:\pcloud\workspace\knowledge\DESIGN_PRINCIPLES.md` (Owner UI Baseline)
- Existing constraints:
  - Popup 560×440, min 420×320 (`src-tauri/tauri.conf.json`); CSP hiện tại `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:` — asset local qua `frontendDist` phải được chứng minh bằng chạy packaged thật (fetch JSON/SVG + `<img>` offline với URL tương đối trong WebView2), không suy luận thay runtime.
  - Clipboard chỉ text qua lệnh Rust `copy_glyph` sẵn có (`src-tauri/src/commands.rs`); đợt này **không** thêm plugin clipboard ảnh/file.
  - Settings cũ trên máy phải load được nguyên vẹn sau khi thêm field mới: mọi field mới có serde default riêng (xem Task 9) — thêm field trần là mất toàn bộ settings cũ vì fallback cả struct.
  - Contact support: descriptor product `glyphjet` pin `glyphjet-windows:README.md` của repo app (receipt `b544d38b…`) — sửa README app là đổi support source, phải qua Contact gate ở Mục Checkpoints. Tên GlyphJet giữ nguyên (owner đã huỷ rename IconX).
  - Không thêm thư viện mới: FlexSearch đã có, typo tự viết đã có trong `search.ts`.
  - Mọi điểm gu dưới đây đã hỏi và chốt với owner ngày 2026-12-14 — không tự đổi lại khi implement.

## Objective

- App và web search ra cùng kết quả, cùng thứ tự cho cùng query — kể cả query tiếng Việt có dấu.
- UI picker đúng Owner Baseline: ít chrome, focus nhìn thấy được, selected đọc bằng độ đậm chứ không bằng nền.
- Đợt 2: trong một popup duy nhất, tìm và copy SVG icon cho Agent, bấm giờ mọi việc bằng Space ngay khi mở app — không thêm app/phím tắt riêng, không rác.

Success trông như thế nào: gõ `mui ten`, `haert`, `search`, `smile cat`, `hình tròn circle` cho kết quả đúng và giống nhau ở app lẫn web; mở app là bấm giờ được trong 2 giây khi ghim Bật; cold start từ phím nóng không chậm thêm so với hiện tại.

## Scope

- In đợt 1: thuật toán search chung + golden test chéo hai repo; sửa search app và web; Enter trong ô search copy kết quả đầu; cap kết quả theo section; UI system (search/tab/chip/filter/scrollbar); phân trang browse thay trang.
- In đợt 2: view Icons embed lazy (Tabler outline+filled, Material outlined) + copy SVG mặc định + modal phụ chỉnh stroke/size; Timer view + pin-on-open + thanh chuyển view 3 mục.
- Out: lap/split time; countdown/pomodoro/thông báo hết giờ; download SVG/PNG và Copy PNG/Copy name ở đợt này (job lưu file/ảnh khác clipboard→Agent; chỉ xét lại khi có nhu cầu thật); persist timer qua tắt app; recent/favourite; Fonts; đổi hotkey Alt+;; đổi tên GlyphJet; mọi variant ngoài scope đã chốt.

## UX Baseline

Áp cho mọi task UI (native desktop — thang web quy về window class của app):

| # | Item | Requirement |
|---|---|---|
| 1 | Keyboard | Alt+; toggle; Ctrl+1/2/3 nhảy view; mũi tên/Home/End/PageUp/PageDown điều hướng grid + trang; Esc theo stack ở Mục Flow; Enter copy phần tử đang thấy |
| 2 | Focus | `:focus-visible` có cue riêng (outline mờ hiện có ở `styles.css`); ô search focus đổi nền 1 bậc, không viền; cấm `outline:none` không có thay thế |
| 3 | A11y | Giữ `aria-selected`/`aria-pressed`/label hiện có; tên icon đầy đủ trong `aria-label` dù hiển thị truncated; segmented toggle dùng 2 nút đặt giá trị tuyệt đối với nhãn nhìn thấy được (xem Task 9) |
| 4 | Viewport | Window 560×440 và min 420×320: không cắt control thiết yếu ở cả 3 view |
| 5 | States | Empty/loading (đợt build index Icons)/no-result/error/copy-pending/copy-failed cho từng async surface; loading hiện trong section của nó, không chặn ô search |
| 6 | Nhất quán | Token trong `src/styles.css` theo Owner Baseline; selected = đậm + `#111` trên nền trong suốt ở mọi hàng (tab, chip, filter, thanh view, segmented toggle) |
| 7 | Platform | Scrollbar ẩn hiển thị nhưng cuộn bằng wheel/phím còn nguyên; cấm `overflow:hidden` giả ẩn |
| 8 | Copy | Nhãn view `Timer \| Icons \| Glyphs`; action copy gọi tên đúng việc ("Copy SVG"); nguyên văn loading/no-result chốt ở Task 7 |

Pre-lock: Quick route trên surface Operate sẵn có — journey chốt trong Mục Flow dưới đây, visual direction đã khoá bằng quyết định gu của owner + Owner Baseline, không tạo visual world mới.

## Thuật ngữ

- **pin-on-open** = tuỳ chọn "mở app vào Timer" (segmented on/off trong Timer view, mặc định Bật). Bật: Alt+; mở vào Timer. Tắt: mở vào lastPickerView. Không phải bật/tắt tính năng bấm giờ.
- **lastPickerView** = nguồn sự thật duy nhất cho picker gần nhất: chỉ Icons/Glyphs; cập nhật **mỗi khi** một picker trở thành view active (chuyển view, landing, kể cả ngay trước khi Alt+; ẩn từ picker); persist xuống settings; khởi tạo từ settings; fallback Glyphs chỉ khi chưa từng có giá trị. Vào Timer không bao giờ ghi đè nó. type-to-switch từ Timer đích = lastPickerView; Esc trong Timer: pin Bật → ẩn app thẳng, pin Tắt → lastPickerView (UAT owner 2026-12-14). Không tồn tại khái niệm returnView hay last_view riêng.
- **primary variant** = biến thể tìm kiếm chính của một item (token thật 2 token dài nhất trước, alias chỉ lấp slot trống).
- **searchText** = chuỗi token tìm kiếm web đã sinh sẵn cho từng icon (Tabler: tên + tags + category + alias; Material: chỉ token tên file).
- **variant mặc định** = biến thể copy/hiển thị khi chưa chọn gì khác, lấy từ `defaultVariantId` của từng item trong compact index (Tabler thường outline nhưng có item chỉ filled; Material outlined). Không suy ra mặc định bằng quy tắc cứng "luôn outline".

## Decisions đã chốt với owner (2026-12-14)

| # | Quyết định |
|---|---|
| D1 | Landing: pin-on-open **mặc định Bật**. Ghim Bật → mở app vào Timer full-view (kể cả timer đang chạy/đã dừng giữ số). Ghim Tắt → **lastPickerView** (không bao giờ là Timer). Timer chạy hoặc dừng giữ số đều hiện trên nhãn tab dạng `Timer MM:SS` (bỏ centisecond; ≥1h hiển thị `H:MM:SS`, dùng chung hàm format với số chính, `tabular-nums` để nhãn không giật chiều rộng). |
| D2 | Ô search: không viền, nền xám nhẹ; khi focus đổi nền đúng 1 bậc (không viền, không ring). |
| D3 | Hàng tab/chip/filter/thanh view: bỏ nền thường trực; selected = đậm (600) + đen (`#111`/token text chính), unselected = token text phụ. Focus phím giữ cue riêng. |
| D4 | Scrollbar `#content`: ẩn hiển thị (`scrollbar-width:none` + webkit none như chip bar hiện tại), giữ `overflow-y:auto`. |
| D5 | Icons scope: Tabler (outline + filled) + Material **outlined**; browse search-first + lọc nguồn All/Tabler/Material + phân trang thay trang. |
| D6 | Copy mặc định: strip header comment của file SVG; Tabler **outline** áp `stroke-width=1`, `width/height=32` (khớp mặc định modal web); Tabler filled và Material giữ nguyên file (filled không áp thuộc tính stroke). Đây là lệch byte có chủ ý so với nút Copy SVG trên web ở phần strip comment, owner đã duyệt. |
| D7 | Timer trần 24h: chạm trần tự dừng, giữ nguyên số, nút thành Reset (bấm = về 0, không tự chạy), Delete reset tay. Tắt hẳn app/tắt máy → mất timer (state trong RAM). |
| D8 | Chia 2 đợt: đợt 1 = search parity + UI system + phân trang; đợt 2 = Icons + Timer. |

## Approach

### Thuật toán search dùng chung (đợt 1 — nền của mọi đợt sau)

Hai bên đã là port gần nguyên văn và data giống hệt; không viết lại engine, chỉ vá các điểm lệch đã đo. Hợp đồng thứ tự xử lý (áp cho cả hai profile TEXT/ICON, khác nhau chỉ ở Mục 2):

1. **Chuẩn hoá + phrase:** lowercase → NFD bỏ combining marks → `đ→d` → thay phrase-map tiếng Việt **theo token boundary, longest-match trước** (cụm được thay bằng canonical token trước khi tách token) → tách token `[a-z0-9]+` → dedupe giữ thứ tự. Bỏ veto non-ASCII toàn query; phần không gấp được (CJK, glyph dán thẳng) chỉ đi đường exact-paste.
2. **Token theo profile:** TEXT giữ stopwords hiện tại nhưng bỏ `copy`/`paste` (khớp web); ICON bỏ stopword hoàn toàn, chỉ bỏ token <2 ký tự (sửa lỗi `search` → 0).
3. **Exact trước mọi early-return:** lớp L0/L1 chạy **trước** filter token và trước mọi nhánh return sớm của từng engine: localId raw, dạng folded, hoán đổi `-`/`_`, stable-id có scope (`tabler/home`), query đơn token cũng exact được. Query 1 ký tự không exact → không có token hợp lệ nào → 0 kết quả (hành vi ghi rõ, không im lặng).
4. **Alias:** giữ `QUERY_ALIASES` tiếng Anh; phrase-map tiếng Việt đợt một ~15 cụm: `mui ten→arrow`, `hinh tron→circle`, `hinh vuong→square`, `tam giac→triangle`, `trai tim→heart`, `mat troi→sun`, `mat trang→moon`, `meo→cat`, `cho→dog`, `chim→bird`… `buildPrimaryVariants` dùng bản sửa của web (token thật 2 token dài nhất trước, alias chỉ lấp slot trống).
5. **Lớp điểm + độ phủ token — khoá tuple so sánh, cấm cộng rank vào điểm lớp:** lớp L0 dán glyph/stable-id đúng catalog (base 0), L1 exact localId/name kể cả đơn token (base 1 — sửa lỗi `copy` không đứng đầu khi gộp nguồn), L2 token thật khớp FlexSearch forward (base 10), L3 variant alias (base 14), L4 typo-light (base 14). Thứ tự so sánh là tuple `(lớp tăng dần, độ phủ giảm dần, rank tăng dần, tie-break profile, stable ID tăng dần)` — rank chỉ là phần tử thứ ba, không cộng vào điểm lớp. Độ phủ = số token có nghĩa được khớp bởi variant tốt nhất / tổng token có nghĩa (sau phrase replacement + dedupe; L0/L1 exact = 1). (parent adjudication 2026-12-14: EP hiện thực độ phủ bằng union trên các primary variants và giữ cho đợt 1 — golden corpus PASS gồm cả case smile/family; nếu UAT thấy rank lạ thì siết thành chỉ tính trong layer tốt nhất ở đợt 2.) Bảo đảm full-trước-partial áp **trong cùng lớp**: item khớp đủ token luôn trên item khớp một phần cùng lớp; partial fallback vẫn tồn tại nhưng không bao giờ thắng full-match cùng lớp.
6. **Typo-light có giới hạn:** chỉ khi đúng 1 token ≥5 ký tự và tổng recall hợp lệ <3 (recall tính trên hit **sau** khi đã lọc theo profile/source, không tính hit ngoài scope). Candidate bị prune theo độ dài (±2) và chữ đầu trước khi tính Levenshtein ≤2 — cấm quét toàn bộ localId bằng DP mỗi phím mà không prune. Giới hạn cứng: tối đa **200 candidate** sau prune, chọn theo thứ tự tất định `(|độ lệch độ dài| tăng dần, stable ID tăng dần)` trước khi cắt; sau đó tính Levenshtein ≤2 và tie-break `(distance tăng dần, stable ID tăng dần)`. Chạy cho cả text (head-words) lẫn icons (localId). Fixture có trường hợp vượt cap 200 để khoá hành vi cắt.
7. **Comparator + thứ tự lấy top-N/cap — khoá cứng, fixture chỉ ghi lại chứ không tự quyết:** TEXT `(lớp, độ phủ giảm dần, rank tăng dần, qualityScore giảm dần, name tăng dần, stable ID tăng dần)`; ICON `(lớp, độ phủ giảm dần, rank tăng dần, catalogId tăng dần, localId tăng dần)`. Engine trả danh sách ứng viên **đã sort đầy đủ** theo tuple trên (fetch collect mọi hit theo token/variant, không cắt candidate tuỳ ý trước sort). App group theo section giữ thứ tự đã sort rồi **mới** cap 36/section; web giữ cap riêng theo type hiện có (140 text / 120 icons) áp sau cùng sort. Golden fixture so top-10 theo từng section trên danh sách đã sort trước cap của mỗi nền tảng. Cấm cắt global trước khi group (quirk hiện tại ở app).
8. **Golden test chéo là cổng chặn, không phải chứng minh toàn bộ không gian query:** fixture query → top-10 ID kỳ vọng **theo từng section** chạy ở cả hai repo trên cùng một snapshot dữ liệu đã khoá (text snapshot hiện tại + fixture catalog trích từ output web cho engine icon ở phía app — xem Task 1). Bộ query tối thiểu: `robot`, `copy`, `search`, `cop`, `haert`, `arrow right`, `add comment`, `tabler/home`, `hinh tron`, `mui ten`, `trai tim`, `hình tròn circle`, `smile cat`, `family photo`, query 1 ký tự, stopword đơn (`the`), stopword+alias, phrase nằm giữa câu (`xin mui ten nhe`), token lặp (`cat cat`). Nếu top-10 lệch do FlexSearch 0.7 vs 0.8 → nâng app lên 0.8.212 (named import như web) trong đợt 1. (parent adjudication 2026-12-14: EP nâng 0.8.212 dù dump top-10 trước nâng đã identical hai bên — chấp nhận vì init đo được nhanh hơn rõ (557–1860ms → 170–255ms ở harness production) và khoá parity ngoài corpus; golden PASS trước và sau khi nâng.) Corpus là regression guard; parity tuyệt đối mọi query không được claim.

### UI system (đợt 1)

- Ô search: bỏ border thường trực, nền `var(--surface)`; `:focus` chuyển nền đúng 1 bậc theo hover token hiện có. `#content` ẩn scrollbar theo D4.
- Mọi hàng chọn (tab Emoji/Symbols/Kaomoji, chip category, filter All/Emoji/Symbols/Kaomoji của search mode): bỏ nền thường trực và nền active; selected = font-weight 600 + màu text chính; unselected = màu text phụ. Giữ `:focus-visible` outline hiện có làm cue focus riêng, tách bạch với selected; hover fill giữ cho mục chưa chọn.
- Focus vào cell bằng phím vẫn tự cuộn (`scrollIntoView` hiện có) — ẩn scrollbar không ảnh hưởng.

### Phân trang thay trang (đợt 1, dùng lại cho Icons đợt 2)

Một mô hình duy nhất: **thay trang**, không append (append kiểu web `IconPager.next` sẽ phá ngân sách DOM). Mỗi lần render ≤120 ô.

- ArrowRight/ArrowDown trên ô cuối trang → tự sang trang kế, focus đáp ô tương ứng (cùng cột nếu có, không thì ô đầu trang mới).
- Ngược lại đối xứng: ArrowLeft/ArrowUp ở ô đầu trang/hàng đầu → về trang trước; ArrowDown/ArrowUp ở hàng cuối/hàng đầu đổi trang giữ cột (clamp hàng ở trang đích).
- PageDown/PageUp đổi trang giữ cột; nút Prev/Next nhìn thấy ở cuối lưới; nút disabled ở trang biên.
- Số trang và vị trí hiện rõ bằng chữ (`Page 2/14`) ở **đầu hàng tab bên phải** (Prev/Page/Next cùng hàng với Emoji/Symbols/Kaomoji) — không dùng scrollbar thay thế, không đặt thanh dính đè lên lưới khi cuộn. (UAT owner 2026-12-14: chuyển từ thanh sticky dưới đáy lên header phải, nhãn tiếng Anh `Page` thống nhất chrome.)

### Icons embed lazy (đợt 2)

- Script sync phía app (theo tiền lệ `scripts/sync_data.py`, biến môi trường trỏ web checkout) sinh từ output catalog của web: (i) compact index mỗi item gồm `[catalogId, catalogVersion, localId, searchText, category?, variantMask, defaultVariantId]` hai catalog ≈0,9 MB raw — `defaultVariantId` là trường bắt buộc vì Tabler có item chỉ filled; (ii) asset tĩnh theo đường dẫn versioned của manifest web (`assetUrl`), giữ nguyên quy ước của web (`src/catalog-types.ts`), và **chỉ copy đúng các asset Material `outlined` được compact index tham chiếu** — tuyệt đối không copy cây `rounded`/`sharp` mà web builder sinh ra (Task 6 verify bằng output tree). Sync **fail cứng** khi thiếu file, sai variant/revision, hoặc checksum lệch với manifest nguồn khi manifest có checksum; `catalogRevision` (hash rút gọn của snapshot) không thay checksum từng asset. File đi qua `frontendDist`, **không qua JS import** — initial chunk và cold start không đổi.
- Runtime lazy: lần đầu vào Icons mới fetch index local (<100 ms đĩa thường), build FlexSearch theo lát — một promise build dùng chung, index **chỉ publish khi build hoàn chỉnh**; query/filter/view mới nhất được lưu và tự re-run khi ready, kết quả của query cũ không được render sau khi user đã đổi query/view. Scheduler lát dùng `requestAnimationFrame` khi cửa sổ hiện, rơi xuống `setTimeout(0)` khi ẩn (rAF bị throttle khi hidden) — ngân sách wall ≤600 ms chỉ áp khi cửa sổ đang hiện. Fetch/build lỗi → error state trong section kèm đường bấm lại (xem Task 7). Lưới render `<img loading="lazy">` + tên dưới icon như card web; cấm inline SVG hàng loạt, cấm nhúng SVG vào JS chunk.
- Copy: click/Enter trên ô = Copy SVG text theo D6 bằng lệnh `copy_glyph` sẵn có (fetch đúng 1 file asset local, strip comment, áp stroke/size **chỉ cho Tabler outline**). Không sửa Rust, không thêm plugin.
- Ngân sách (mục tiêu phải đo trong WebView2/release, không claim bằng số Node): installer NSIS ≤4,8 MB cho scope D5 (hiện 1,57 MB; ngân sách gốc 3,5 MB đã được owner waive ngày 2026-12-14 — parent adjudication: số đo thật 4,79 MB do Tauri nén từng file frontendDist riêng nên NSIS solid-lzma không gộp nén qua 10.051 file icon; giữ kiến trúc file tĩnh lazy-img thay vì pack-file hay asset-protocol rủi ro hơn); query p95 ≤5 ms sau build ở cả query thường, typo và no-hit; render ≤120 ô/lần, DOM tổng ≤~500 node; copy <50 ms click → clipboard xong. Bench hiện có (`scripts/bench-search.mjs`) gọi index riêng và exit 0 khi thiếu dependency — Task 2 thay bằng harness gọi engine production thật (fail cứng khi thiếu dep, warm-up, nhiều mẫu, p95 theo profile/source) và đo baseline trước khi sửa bằng cùng harness.

### Timer + landing state machine (đợt 2)

Một thanh chuyển view trên cùng cho cả app: `Timer | Icons | Glyphs` (text-only, selected đậm theo D3; nhãn Timer hiện giờ như D1). Thanh view do **Task 7** dựng kèm placeholder Timer không phá popup hiện tại; Task 9 thay toàn bộ trình tự mở cửa sổ. Timer view không render ô search; Icons là view giữa; Glyphs giữ nguyên cấu trúc browse/search hiện tại bên dưới.

```mermaid
stateDiagram-v2
    [*] --> Open: Alt+; show
    Open --> Timer: pin-on-open Bật
    Open --> Picker: ghim Tắt (vào lastPickerView)
    Timer --> Picker: type-to-switch (đích = lastPickerView), Esc khi pin Tắt
    Timer --> Picker: Ctrl+2 sang Icons, Ctrl+3 sang Glyphs
    Picker --> Timer: Ctrl+1 / click tab Timer
    Timer --> Timer: Space chạy/dừng/tiếp tục · Delete reset
    Picker --> Hidden: Alt+; / Esc
    Timer --> Hidden: Alt+; / Esc khi pin Bật
    Timer --> Hidden: Alt+;
```

**Mở lại cửa sổ — giữ và xoá (khoá cứng):**

| Giữ nguyên | Xoá về mặc định |
|---|---|
| lastPickerView (persisted) | Query của **cả hai** picker (mỗi picker có query riêng; chỉ xoá khi cửa sổ mở lại qua Alt+;, chuyển view nội bộ bằng Ctrl/Esc/type-to-switch thì giữ query từng view, caret ở cuối, ký tự type-to-switch nối vào cuối) |
| Glyphs: type + group đang browse | Trang về 1, scroll về đầu |
| Icons: filter nguồn đang chọn | Modal Icons (luôn đóng khi mở lại) |
| Timer: trạng thái chạy/dừng và số tích luỹ | — |

**Focus-đáp — áp cho mọi đường vào view** (Alt+; landing, Ctrl+1/2/3, click tab, Enter/Space trên thanh view, Esc về picker, type-to-switch): vào Timer → nút chạy/dừng chính (nhãn theo state: Start/Resume/Pause/Reset); vào Icons/Glyphs → ô search của view đó, caret cuối query.

**Thanh view:** nút thường — ArrowLeft/Right **chỉ chuyển focus, không đổi view** (khác pattern tab Emoji/Symbols hiện có, ghi rõ để khỏi copy nhầm), clamp ở hai đầu không wrap; Enter/Space kích hoạt. Chiều dọc: ArrowUp từ ô search → nút view đang selected trên thanh view; ArrowDown từ **mọi** nút thanh view → ô search của view đang active (ở Timer → nút chạy/dừng), không đổi view. Trong Timer, thứ tự dọc là thanh view → nút chạy/dừng → toggle pin → hint; Tab và mũi tên đi cùng thứ tự này.

**Space — luật theo target (ghi cứng vào Task 9):** custom Space-toggle và Delete-reset chỉ active trong Timer view (ở picker giữ hành vi ô/input riêng; Space còn bị chặn thêm bởi modal); custom Space-toggle chỉ chạy khi target không phải button/input/select/textarea/contenteditable/slider và modal đang đóng; nút chạy/dừng đang focus thì native click là đường duy nhất; đường custom bỏ qua `event.repeat` và chỉ `preventDefault` ở đường custom. Space ở toggle pin chỉ đổi pin; Space ở tab chỉ đổi view; giữ Space ở body chỉ toggle đúng 1 lần.

**Type-to-switch (chỉ trong Timer, focus không ở input):** chỉ khi `key.length===1`, không Ctrl/Meta, không Space (đã xử lý riêng), bỏ qua khi `event.isComposing`, cho phép AltGr với thứ tự guard: `AltGraph=true` thì bỏ qua `ctrlKey` do AltGr gây ra, Alt thường không kèm AltGraph thì chặn type-to-switch; chữ số/dấu câu thường cũng switch + chèn ký tự (gõ `1` khác Ctrl+1). Ctrl+A/C/X/V ở Timer = no-op. Đích là lastPickerView. Phím chữ khác `i` khi focus trên lưới Icons/Glyphs = no-op (type-to-switch không áp ngoài Timer).

**Modal Icons là substate của Picker:** Alt+; = đóng modal + ẩn app, mở lại modal luôn đóng và focus theo bảng focus-đáp; Ctrl+1/2/3 = đóng modal rồi nhảy view; Tab bị nhốt trong modal; focus khởi tạo theo thứ tự: slider Stroke nếu enabled, kế đến slider Size, cuối cùng nút Copy SVG; Esc, click ngoài hoặc nút đóng modal = đóng modal không copy, focus về ô gốc; copy trong modal chỉ đóng khi thành công (feedback tại ô gốc, focus về ô gốc), lỗi giữ modal nguyên giá trị slider và focus về nút Copy.

**Ngữ nghĩa nút theo state:** chưa chạy → `Start`; đang chạy → `Pause`; đã dừng giữ số → `Resume` (chạy tiếp từ số tích luỹ, không xoá số); chạm trần 24h → nút thành `Reset` (bấm về 0, không tự chạy) — khớp D7 "Delete reset tay". Ở góc dưới-phải hiện hint `Space to run/pause · Delete to reset`; hàng `Open in Timer` ở góc dưới-trái (UAT owner 2026-12-14). Backspace ở Timer = no-op. Delete reset áp theo view (kể cả khi focus ở toggle/tab), trừ khi đang ở input hoặc modal.

**Kỹ thuật bắt buộc:**

- Thời gian tính bằng timestamp: `elapsed = accumulated + (now − startedAt)` khi chạy; cấm đếm tick `setInterval`. Test trần bằng clock giả/seed accumulated, không chờ thật.
- Trình tự mở cửa sổ (Task 9 sở hữu, thay `resetSearchOnPopupOpen` hiện tại): load settings (kể cả settings cũ thiếu field mới — xem Task 9) → chọn landing theo pin/lastPickerView → xoá query hai picker → render view đích → focus-đáp. Show event đến lúc init chưa xong phải xếp hàng, không double-render.
- Chạm trần 24h: tự dừng, giữ số; hiển thị `MM:SS.cs`, ≥1h thêm giờ `HH:MM:SS.cs`; số dùng `font-variant-numeric: tabular-nums` và cỡ số `clamp` theo bề rộng cửa sổ để chuỗi 11 ký tự không tràn ở 420px; số căn giữa vùng nội dung theo cả hai trục, hàng `Open in Timer` đặt góc dưới-trái và hint ở góc dưới-phải, không nằm trong cột nội dung chính (UAT owner 2026-12-14). State ≥1h và chạm trần dựng bằng seed accumulated trong bản dev để chụp verify (không chờ thật).
- Settings mở rộng: `pin_on_open` (mặc định true), `last_picker_view` (mặc định `glyphs`) — mỗi field có serde default riêng + TS type + bridge default đồng bộ; test load settings cũ giữ nguyên hotkey/startup/category và save/load vòng tròn.
- Toggle pin: segmented 2 nút `on`/`off` đặt giá trị tuyệt đối (theo sketch owner), nhãn nhìn thấy `Open in Timer` đặt cạnh segmented, `aria-label` cùng cụm chữ Anh thống nhất chrome hiện tại; persist ngay khi bấm.

## Flow (journey chốt ở pre-lock)

0. **Lần đầu chạy:** Alt+; → Timer (pin mặc định Bật) → gõ chữ (type-to-switch) → Glyphs browse, bắt đầu dùng như picker cũ.
1. **Bấm giờ:** Alt+; (ghim Bật) → Timer full-view, focus nút Start → Space → Alt+; ẩn app làm việc tiếp → Alt+; → thấy số tiếp tục (hoặc Esc ẩn thẳng khi pin Bật, timer vẫn chạy).
2. **Tìm symbol/emoji:** Alt+; → gõ thẳng type-to-switch khỏi Timer là đường chính (Esc khi pin Tắt về picker là đường phụ) → ô search nhận ký tự → Enter copy kết quả đầu hoặc mũi tên xuống lưới chọn.
3. **Tìm icon cho Agent:** Alt+; → Ctrl+2 (hoặc type-to-switch khi lastPickerView là Icons) → gõ → Enter/click copy SVG → dán vào chat/editor; phím `i` trên ô mở modal chỉnh stroke/size khi cần bản khác mặc định. Đổi pin: Ctrl+1 vào Timer → bấm on/off → Alt+; ẩn/mở lại để kiểm chứng landing mới.
4. **Thoát nhanh:** Alt+; từ mọi view (kể cả modal: đóng modal + ẩn); Esc theo stack đã chốt (modal đóng → Timer: pin Bật ẩn thẳng / pin Tắt về picker → picker ẩn).

## Bỏ qua

- Fetch icon từ icon.quoc.app lúc chạy — đánh đổi offline/CSP/security lấy độ tươi không cần ở nhịp cập nhật icon theo năm.
- Đọc folder Tabler local lúc chạy — là đầu vào của script sync lúc build, không phải runtime của bản phát hành.
- Lap list, countdown/pomodoro, thông báo hết giờ, settings hiển thị timer — không ai xin, cắt khỏi spec này.
- Download SVG/PNG, Copy PNG, Copy name — job lưu file/ảnh khác clipboard→Agent; không làm ở đợt này, xét lại khi có nhu cầu thật.
- Cộng trừ giờ ngủ máy (suspend) — JS không phân biệt tin cậy ngủ với ẩn app; trần 24h là lưới an toàn thay thế.

## Risks

- Lệch ranking FlexSearch 0.7/0.8 — golden corpus là cổng chặn; đã tính việc nâng app lên 0.8.212 (+~35 KB bundle) khi corpus cho thấy lệch. Corpus là regression guard, không chứng minh parity mọi query.
- Timing Node chưa phải timing WebView2 thật (build index Tabler 334–556 ms ở Node) — ngân sách perf là mục tiêu đo lại bằng harness production trong release WebView2 (Task 2 + checkpoint đợt 2), không tuyên bố khả thi từ số Node.
- Nguồn dữ liệu lúc build cho release CI chưa chốt (sinh từ web checkout kề bên hay fetch đúng catalogRevision đã pin + checksum) — là decision gate trước Task 6, không chặn đợt 1.
- Space double-toggle qua native button click và qua key-repeat — luật theo target ở Mục Timer là lưới an toàn; có acceptance riêng.
- `resetSearchOnPopupOpen` cũ nuốt timer/view nếu implement copy pattern — trình tự mở cửa sổ mới ở Task 9 + acceptance test riêng.
- Material search yếu hơn Tabler rõ rệt (chỉ tên file, không tags/category) — kỳ vọng đặt đúng từ đầu, không hứa parity chất lượng giữa hai nguồn.
- Sửa README của repo app (bán buộc khi docs bake-in) làm descriptor Contact `glyphjet` drift — gate ở Checkpoints xử lý, không tự sửa generated pack.

## Assumptions

1. App phân phối chủ yếu cho owner (chạy local, resident) — mặc định pin-on-open Bật hợp với job thật; người dùng khác tắt được bằng segmented trong Timer view.
2. Icon set cập nhật theo nhịp phát hành app là đủ tươi; không cần dữ liệu web tức thì.
3. Web repo `D:\pcloud\workspace\code\website\icon` là nguồn output catalog duy nhất cho cả hai bên; snapshot dữ liệu cho golden test khoá theo một lần trích xuất có ghi revision.

## Open Questions (chặn phần liên quan, không chặn duyệt spec)

- OQ1 — ĐÃ CHỐT (parent adjudication 2026-12-14): assets sinh lúc build **local** từ web checkout kề bên qua env `GLYPHJET_WEB_DATA` (tiền lệ `scripts/sync_data.py`); output sinh ra **không commit** (gitignore thư mục assets sinh), chạy sync trước `pnpm tauri build` trên máy maintainer. Lý do: CI (`.github/workflows/ci.yml`) chỉ chạy test + `vite build` + `cargo check`, không build installer — release luôn build local trên máy có web checkout. `pnpm test`/`pnpm build` của CI phải PASS cả khi chưa sync assets (compact index chỉ được fetch lúc runtime trong packaged app, không qua JS import). Nếu sau này release chuyển lên CI thì đổi sang fetch theo `catalogRevision` đã pin + checksum từng asset — quyết định riêng lúc đó.

## Task List

Thứ tự: đợt 1 (T1–T5) xong và PASS gate mới sang đợt 2 (T6–T9). Mỗi task chạy verify gần nhất ngay sau khi xong; FAIL sửa và chạy lại ngay.

### Task 1: Golden corpus + fixture catalog chéo hai repo
- Acceptance: fixture query → top-10 ID kỳ vọng **theo từng section** trên snapshot đã khoá (ghi revision của snapshot vào fixture), phủ tối thiểu các query ở Mục Approach (kể cả `search`, `haert`, `smile cat`, `family photo`, `hình tròn circle`, phrase giữa câu, token lặp, stopword). Phía app chạy bằng fixture catalog trích từ output web + adapter icon thuần chỉ dùng trong test (không bundle assets, không dựng runtime view); production icon engine trong app chỉ xuất hiện ở Task 6–7.
- Reproduce: `pnpm test` (app, gồm test golden mới trong `tests/`) và verify script của web theo `scripts/` hiện có — lệnh đầy đủ ghi vào fixture khi tạo.
- Verify: fixture chạy ở cả hai repo và đang FAIL đúng các điểm lệch đã đo (trạng thái đỏ có chủ ý trước Task 2); ID text/icon và cách so parity theo section ghi rõ trong fixture.
- Files:
  - `D:\pcloud\workspace\code\window\glyphjet\tests\search.test.ts` (mở rộng — pattern: test hiện có trong file này)
  - `D:\pcloud\workspace\code\website\icon\` (fixture dùng chung — pattern: script verify hiện có của web)

### Task 2: Thuật toán search chung ở app + web + harness bench production
- Acceptance: golden corpus PASS ở cả hai repo theo hợp đồng Mục Approach (precedence exact, độ phủ token, typo có prune, comparator từng profile); `search` tìm được icon `search`; `haert` ra `heart`; `smile cat` không mất token và full-match đứng trước partial; query tiếng Việt có dấu ra kết quả; `copy` đúng icon đứng đầu khi gộp nguồn. Nếu lệch do phiên bản FlexSearch → app lên 0.8.212 (named import như web) trong task này.
- Harness bench: gọi engine production thật của từng repo (không tạo index riêng), fail cứng khi thiếu dependency, warm-up + nhiều mẫu, báo p95 theo từng profile/source gồm cả query typo và no-hit; đo baseline bằng harness này **trước** khi sửa thuật toán để có số đối chiếu.
- Reproduce: `pnpm test` + lệnh bench mới của Task 1/2 ở app; verify script tương ứng ở web.
- Verify: golden PASS hai repo; bench báo được p95 từng profile (số Node chỉ là baseline, gate ≤5 ms chốt ở checkpoint WebView2 đợt 2).
- Files:
  - `D:\pcloud\workspace\code\window\glyphjet\src\search.ts` — pattern: chính file này bản hiện tại (port đối chiếu `src/search.ts` của web)
  - `D:\pcloud\workspace\code\website\icon\src\search.ts` — pattern: `searchCatalogs` hiện có
  - `D:\pcloud\workspace\code\window\glyphjet\scripts\bench-search.mjs` — thay harness, pattern: chính file này (bỏ điểm exit 0 khi thiếu dep)

### Task 3: Enter-copy-kết-quả-đầu + cap theo section (app)
- Acceptance: Enter trong ô search copy kết quả đầu đang thấy (text; icons dùng lại ở đợt 2); mỗi section hiển thị tối đa 36 kết quả độc lập. Thứ tự khoá cứng: engine trả danh sách đã sort theo tuple Mục Approach → app group theo section giữ thứ tự → cap 36/section sau cùng; cấm cắt candidate/global trước sort hay trước group.
- Verify: test tay trong app debug + test tự động phần chọn kết quả đầu nếu trích được pure function.
- Files:
  - `D:\pcloud\workspace\code\window\glyphjet\src\keyboard-navigation.ts`, `src\main.ts`, `src\ui\search-results.ts` — pattern: handler Enter trên lưới hiện có (`keyboard-navigation.ts`)

### Task 4: UI system — search fill, selected đậm, ẩn scrollbar
- Acceptance: ô search không viền, nền xám nhẹ, focus đổi nền 1 bậc; mọi hàng chọn selected = đậm + đen trên nền trong suốt, focus phím có cue riêng; `#content` không thấy scrollbar nhưng wheel/phím vẫn cuộn; ARIA giữ nguyên.
- UX Contract:
  - States: rest / focus (ô search) / hover mục chưa chọn / selected / focus-visible trên tab-chip-grid — selected và focus đọc khác nhau được bằng mắt, kể cả combo focused-chưa-selected (chỉ qua Tab/mouse) đối đầu selected-chưa-focused.
  - Keyboard: ArrowDown từ ô search xuống hàng chọn; ArrowUp quay lên ô search thấy cue focus đổi nền.
  - Visual Ref: ảnh UI hiện tại `C:\Users\quocn\Downloads\8622851e-e644-4adc-a5ae-caffaa3aee67.png` (trạng thái trước) + Owner Baseline trong DESIGN_PRINCIPLES.
- Skills: ui-design, flow
- Reproduce: `pnpm tauri dev` → mở popup 560×440 và kéo min 420×320, chụp cả hai.
- Verify: ảnh chụp hai cỡ cửa sổ cho picker browse + search; bắt buộc thêm 2 ảnh combo: (1) chip focused-chưa-selected cạnh chip selected-chưa-focused ở 420×320, (2) ô search rest vs focus cạnh nhau — nhìn ngoại vi không phân biệt được ở ảnh 100% là FAIL.
- Files:
  - `D:\pcloud\workspace\code\window\glyphjet\src\styles.css` — pattern: token `:root` hiện có cuối file và rule chip bar đã ẩn scrollbar

### Task 5: Phân trang thay trang cho browse
- Acceptance: mô hình thay trang ở Mục Approach (`≤120` ô/render); ArrowRight/Down qua ô cuối tự sang trang kế và focus đáp ô tương ứng; PageUp/PageDown đổi trang giữ cột; nút Prev/Next + chữ `Page x/y` ở đầu hàng tab bên phải nhìn thấy; group 1.538 ô không còn dựng toàn bộ DOM.
- Verify: đo số DOM node sau render group lớn nhất; test tay phím qua lại biên trang và biên đầu/cuối.
- Files:
  - `D:\pcloud\workspace\code\window\glyphjet\src\ui\grid.ts`, `src\ui\chip-bar.ts`, `src\keyboard-navigation.ts` — pattern: điều hướng grid hiện có trong `keyboard-navigation.ts` (mô hình trang mới, KHÔNG copy append của web)

### Task 6: Icons sync + embed lazy (đợt 2 — sau khi chốt OQ1)
- Acceptance: script sinh compact index (đủ trường gồm `defaultVariantId`) + asset tĩnh từ output web theo Mục Approach; sync fail cứng khi thiếu file/sai variant/revision/checksum; output tree của Material chứa **0 file rounded/sharp** (chỉ `outlined` được index tham chiếu); initial JS chunk không tăng; installer NSIS ≤4,8 MB đo bằng build release thật (ngân sách gốc 3,5 MB đã waive — xem Mục Approach).
- Verify: build release packaged, chạy WebView2 thật: fetch index/asset offline, `<img>` render, đo installer + cold start phím nóng lần đầu (ghi rõ điểm bắt đầu/kết thúc đo).
- Files:
  - `D:\pcloud\workspace\code\window\glyphjet\scripts\sync_icons.py` (mới) — pattern: `scripts/sync_data.py`
  - `D:\pcloud\workspace\code\window\glyphjet\src-tauri\tauri.conf.json` nếu cần khai asset path — pattern: `frontendDist` hiện tại

### Task 7: Thanh view + Icons view (đợt 2)
- Acceptance: thanh view 3 mục dựng ở task này (Timer là placeholder không phá popup hiện tại); ô search Icons riêng (query riêng từng picker theo bảng mở lại); lọc nguồn All/Tabler/Material; lưới `<img loading=lazy>` + tên dưới icon; phân trang thay trang như Task 5; loading state trong section với nguyên văn `Loading icon catalog…` cho tới khi index sẵn (cả browse lẫn search), query gõ lúc loading giữ nguyên và tự render khi build xong không cần gõ thêm phím, Enter lúc loading = no-op; no-result nguyên văn `No icons found for "<query>"`; fetch/build lỗi hiện error state trong section kèm đường bấm lại; focus-đáp theo bảng ở Mục Timer (áp cả click tab).
- UX Contract:
  - States: loading index / empty query (browse alphabet trang đầu) / có kết quả / không kết quả / lỗi tải.
  - Keyboard: Ctrl+2 vào; Enter copy; `i` mở modal; mũi tên 2 chiều trong lưới; thanh view ArrowLeft/Right chỉ chuyển focus (Enter/Space kích hoạt).
  - Visual Ref: ảnh web `C:\Users\quocn\Downloads\side-browser-notes\pasted-e2fe3853-31a6-4f4a-8e00-b5ad1085eaac.png` (chỉ mượn grid + tên; selected trên web là pill đen chữ trắng — KHÔNG mượn, dùng luật D3).
- Skills: ui-design, flow
- Reproduce: build app → Ctrl+2 ở 560×440 và 420×320, chụp đủ states; kịch bản gõ-nhanh-lúc-loading-Enter-chờ.
- Verify: ảnh chụp mọi state dựng thật; đo node DOM ≤~500; test đua gõ A→B/đổi filter/rời-quay lại trong lúc build không render kết quả cũ.
- Files:
  - `D:\pcloud\workspace\code\window\glyphjet\src\ui\` (view mới — pattern: `src/ui/grid.ts` + `src/ui/search-bar.ts`)
  - `D:\pcloud\workspace\code\window\glyphjet\src\state.ts`, `src\types.ts` — pattern: `UIState` hiện có

### Task 8: Copy SVG + modal phụ Icons
- Acceptance theo variant: Tabler outline — mặc định stroke 1/size 32, modal có cả 2 slider và áp cả hai khi copy từ modal; Tabler filled — mặc định giữ nguyên file, modal disable slider Stroke (Size áp `width/height` khi copy từ modal); Material outlined — mặc định giữ nguyên file, modal chỉ preview + Copy SVG. Click/Enter trên ô copy trong <50 ms (đo ở checkpoint WebView2), feedback gồm check tại ô nguồn + chuỗi `<stable-id> · SVG copied` vào `#copy-status` (sr-live, cell không chứa chuỗi chữ), popup không đóng và focus giữ tại ô. Copy có states: pending ngắn tại ô; lỗi fetch/copy hiện `Copy failed` tại status cho bấm lại. Last-click-wins bằng **tuần tự hoá hàng đợi ghi clipboard phía JS** (bỏ qua Promise result của request cũ không được tính là đạt, vì lệnh Rust `copy_glyph` đã ghi side effect ngay khi phát): kiểm tra sequence ngay trước khi phát lệnh ghi, mỗi lần chỉ một lệnh `copy_glyph` đang bay; copy mới đến thì request cũ chưa phát bị huỷ, request đã phát thì request mới đợi nó hoàn tất rồi ghi đè cuối; feedback chỉ khẳng định sau khi lệnh ghi cuối cùng hoàn tất. Modal substate đúng bảng ở Mục Timer: focus khởi tạo = slider Stroke nếu có ngược lại nút Copy SVG; Tab nhốt trong modal; copy trong modal đóng modal, feedback tại ô gốc, focus về ô gốc.
- UX Contract:
  - States: mặc định / copy-pending / copy-success / copy-failed / modal mở đủ 3 variant.
  - Keyboard: slider nhận Arrow native khi focus (không gắn `data-nav-zone`); `i` mở modal từ ô đang focus.
  - Visual Ref: modal trên ảnh web đã dẫn ở Task 7 (bố cục; màu nút theo token app, không bê màu web).
- Skills: ui-design
- Verify: dán SVG vào chat Agent và một editor thật, mở được và đúng stroke/size theo từng variant; chụp modal đủ 3 variant ở 420×320 không cắt nút; kịch bản click A→B liên tục kiểm cả hai nhánh có kiểm soát thứ tự (A fetch xong sau B; A đã phát `copy_glyph` nhưng hoàn tất chậm) — clipboard cuối thuộc B, lỗi của A không làm queue kẹt trước B; request cũ bị huỷ/supersede phải dọn pending của nó và không hiện success/lỗi cũ đè trạng thái của request mới.
- Files:
  - `D:\pcloud\workspace\code\window\glyphjet\src\main.ts` (copy feedback) — pattern: `showCopyFeedback` hiện có
  - `src-tauri/src/commands.rs` chỉ đọc — lệnh `copy_glyph` giữ nguyên

### Task 9: Timer view + landing machine + migration settings
- Acceptance: đúng bảng phím, focus-đáp, Space-theo-target, type-to-switch guards, modal substate liên quan Timer và trình tự mở cửa sổ ở Mục Timer. Migration settings: serde default cho `pin_on_open`/`last_picker_view`, TS `Settings` + bridge defaults đồng bộ, serialize/merge an toàn khi ghi (bridge cache không ghi đè field lạ); test load settings cũ (thiếu 2 field mới) giữ nguyên hotkey/startup/category với `pin_on_open=true`, `last_picker_view=glyphs`, và save/load vòng tròn. Acceptance kịch bản: chạy timer → Alt+; ẩn 30s → mở lại đúng giờ ±1s không reset; ghim Tắt + timer chạy → mở vào lastPickerView với nhãn giờ trên tab; click tab Timer → Space chạy ngay; giữ Space ở body chỉ toggle 1 lần; chạm trần 24h nút thành Reset (dựng bằng seed accumulated, không chờ thật); first launch, settings cũ, ẩn/hiện liên tiếp, show event đến lúc init chưa xong đều không double-render/mất focus.
- UX Contract:
  - States: chưa chạy (Start) / đang chạy (Pause) / đã dừng giữ số (Resume) / chạm trần (Reset) / pin on / pin off; hint `Space to run/pause · Delete to reset` ở góc dưới-phải, hàng Open in Timer ở góc dưới-trái.
  - Keyboard: theo bảng Mục Approach — là requirement, không phải gợi ý.
  - Visual Ref: `D:\pcloud\workspace\obsidian\archive\images\20261214140825.png` (bố cục số to Windows; không mượn nút xanh dương — dùng token app) và sketch toggle `D:\pcloud\workspace\obsidian\archive\images\20261214142621.png` (segmented on/off đặt giá trị tuyệt đối).
- Skills: ui-design, flow
- Reproduce: build app → chạy kịch bản acceptance ở trên bằng tay + test logic timestamp/lastPickerView trích pure function được thì càng tốt; seed accumulated trong bản dev để chụp chuỗi `23:59:59.99` và state trần ở 420×320.
- Verify: chụp Timer ở cả hai cỡ cửa sổ đủ 4 states nút (Start/Pause/Resume/Reset) kể cả state dựng bằng seed; chạy acceptance kịch bản ghi kết quả từng bước.
- Files:
  - `D:\pcloud\workspace\code\window\glyphjet\src\main.ts` (thay trình tự `resetSearchOnPopupOpen` — pattern: chính hàm hiện tại `main.ts:116-126` và shown handler `main.ts:237-240`)
  - `src\keyboard-navigation.ts`, `src\state.ts`, `src\types.ts`, `src\settings-bridge.ts`, `src\styles.css`
  - `src-tauri/src/settings.rs` (2 field mới + serde defaults) — pattern: các field hiện có trong cùng struct

## Checkpoints

- Sau Task 2: golden corpus PASS hai repo mới được đụng UI — parity khoá trước, đẹp sau. Bench baseline (trước sửa) và sau sửa phải đo bằng cùng harness production.
- Sau đợt 1: build app, chụp verify hai cỡ cửa sổ, installer không tăng đáng kể.
- Trước Task 6: chốt OQ1 bằng quyết định ghi vào spec này (nguồn snapshot/revision + checksum từng asset).
- Trước khi xong đợt 2: đo cold start + installer + query p95 + copy trong WebView2 release thật; đủ ảnh states của Icons và Timer (state trần/≥1h dựng bằng seed).
- Contact gate: nếu đợt nào sửa `README.md` của repo app hoặc hành vi được descriptor `glyphjet` pin, chạy Contact workflow cho product glyphjet (check → build → eval → approve → publish khi phù hợp) trước khi coi đợt đó xong; không tự sửa generated pack.

## External Review Brief

### Reviewer cần phán

- Thuật toán search dùng chung có đủ khoá parity thật không, hay golden corpus còn thiếu query nào sẽ vỡ sau này?
- State machine landing (pin/lastPickerView/Esc stack) có tình huống nào không có lối ra hoặc mâu thuẫn nhau?
- Task breakdown có thiếu dependency nào (settings schema, thanh view dùng chung, trình tự mở cửa sổ) khiến implementer phải tự bịa quyết định?
- Ngân sách perf (installer, lát-lười, DOM, p95) có đo được bằng lệnh/ảnh cụ thể trong WebView2 thật không?
- Có scope nào trong spec là rác so với việc owner dùng app thật mỗi ngày?

### Reviewer nên đọc trước

- File này; `src/search.ts` của cả hai repo; `src/main.ts:100-130`, `src/keyboard-navigation.ts`, `src/settings-bridge.ts` và `src-tauri/src/settings.rs` của app; `DESIGN_PRINCIPLES.md` mục Owner UI Baseline; ảnh Visual Ref đã dẫn.

### Reviewer cần đặc biệt soi (UI/flow lens riêng)

- Esc stack và type-to-switch: có phím nào rơi vào khoảng không (focus lạc, ký tự bị nuốt, Space toggle hai lần)?
- Selected đậm + focus cue riêng: ở chip 12px, hai trạng thái có còn phân biệt được khi nhìn ngoại vi không (kể cả combo focused-chưa-selected)?
- Timer full-view ở min 420×320: số `HH:MM:SS.cs` + nhãn + toggle + thanh view + hint còn vừa không?

### Reviewer không cần phán

- Màu sắc chi tiết từng pixel (thuộc Owner Baseline + Visual Ref khi implement).
- Nguồn icon mới ngoài Tabler/Material đã có trên web.

## User Test

| Hành động | Kết quả kỳ vọng | Chuẩn nhìn |
|---|---|---|
| Alt+; mở app (ghim Bật, đợt 2) | Thấy Timer, Space là chạy ngay | Số to giữa màn, không ô search |
| Space chạy → Alt+; ẩn → Alt+; mở lại | Số tiếp tục đúng giờ đã trôi | Không bị reset về 0 |
| Esc trong Timer | Về lastPickerView, timer vẫn chạy | Nhãn tab Timer hiện giờ đang chạy |
| Gõ `mui ten` / `haert` / `search` (app và web) | Cùng kết quả, đúng icon đầu | Thứ tự hai bên giống nhau |
| Ở Timer gõ chữ `sm` | Nhảy sang picker và ô search chứa `sm` | Không mất ký tự đầu |
| Ctrl+2 → gõ `robot` → Enter | Clipboard là SVG robot stroke 1 size 32 | Dán vào chat mở xem đúng icon |
| Cuộn/browse group kaomoji lớn | Mượt, không giật khi mở group | Không khựng rõ rệt |

5 câu Y/N cuối đợt:

1. Layout vừa cả 560×440 lẫn 420×320, không cắt control nào cần dùng?
2. Mọi thao tác chính làm được chỉ bằng bàn phím (Alt+; / Space / Ctrl+1-3 / Esc / Enter)?
3. Focus, selected và copy-success có nhìn thấy rõ, không nhầm lẫn nhau (kể cả chip focused-chưa-selected)?
4. Loading index Icons và no-result có nói rõ chuyện gì đang xảy ra không?
5. Nhìn có đúng hệ thiết kế hiện tại (nền trong suốt, selected đậm, không viền search) không?

## Completion Gates

- [ ] Gate kỹ thuật đợt 1: `pnpm test` app PASS, golden corpus PASS hai repo trên snapshot đã khoá, bench production p95 theo từng profile được báo cáo (baseline + sau sửa cùng harness).
- [ ] Gate UI đợt 1: ảnh chụp 560×440 + 420×320 đủ browse/search states và 2 ảnh combo focused/selected của Task 4, soi theo UX Baseline.
- [ ] Gate kỹ thuật đợt 2: build release packaged thật, installer ≤4,8 MB (đã waive), cold start phím nóng không cộng thêm thời gian chặn, query p95 (thường/typo/no-hit) và copy <50 ms đo trong WebView2 release, acceptance kịch bản timer PASS.
- [ ] Gate UI đợt 2: ảnh chụp đủ states Icons (loading/empty/result/no-result/error, modal 3 variant) + Timer (Start/Pause/Resume/Reset, gồm state dựng bằng seed) ở hai cỡ cửa sổ; thiếu ảnh của state nào → tối đa PARTIAL cho state đó.
- [ ] Contact gate (chỉ khi README/hành vi pin bởi descriptor glyphjet thay đổi): workflow glyphjet check → build → eval → approve → publish PASS.
- [ ] UAT: owner chạy bảng User Test; DONE chỉ sau UAT PASS + spec-archive.
