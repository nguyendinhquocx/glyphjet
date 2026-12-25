# ANNEX lens UI/flow — SPEC-2026-12-25-glyphjet-pdf-view

- Status: MERGED — adjudicated J1-J7 + review fixes (2026-12-25); master spec là authority
- Authority: Context Snapshot mục 1 + quyết định chốt mục 3 của `docs/specs/.working/SPEC-2026-12-25-glyphjet-pdf-view.md` (gọi tắt "SPEC mục 3.x").
- Đã đọc: `src/ui/view-bar.ts`, `src/keyboard-navigation.ts`, `src/main.ts`, `src/styles.css`, `src/types.ts`, `src/ui/empty.ts`, `src/ui/icon-modal.ts`, `src/clipboard-bridge.ts`, `D:\pcloud\workspace\knowledge\DESIGN_PRINCIPLES.md` (Owner UI Baseline + principles). Mọi trích dẫn file:dòng lấy từ HEAD `4df9eef`.

## 0. Nền layout chịu ảnh hưởng (đọc từ code)

- `#app` là cột dọc: `#drag-region` (14px, styles.css:49-66) → `#chrome` (flex 0 0 auto) → `#content` (flex 1 1 auto, `overflow-y: auto`, scrollbar ẩn nhưng wheel/phím còn — styles.css:38-47, 71-83). Vùng đọc PDF nằm trong `#content` nên cuộn mượt có sẵn.
- View bar hiện có 3 nút `Timer | Icons | Glyphs` (view-bar.ts:8-12), thêm `{ id: "pdf", label: "PDF" }` đầu mảng theo SPEC mục 3.2. Nút mang `data-nav-zone="viewbar"` + `data-nav-index` (view-bar.ts:26-27), `aria-pressed` (view-bar.ts:30).
- `AppView`/`PickerView` hiện là union 3 view (types.ts:38-49) — mở rộng `"pdf"` cho cả hai (PDF tham gia `lastPickerView` theo SPEC mục 3.6).

## 1. Empty state tối giản

Pattern sẵn có: `renderEmpty(message)` → `.i-empty` (empty.ts:4-8; styles.css:327-333 — padding 32px 16px, màu `--text-muted`, 13px, căn giữa) đã dùng cho startup fail (main.ts:861-866) và search no-result (main.ts:137, 143). PDF empty state tái dùng đúng họ này, hai biến thể:

1. **Chưa có file** — cụm dọc giữa `#content`:
   - Nút pill **"Chọn file PDF"** (label = tên đối tượng, không suffix giải thích theo baseline "Label control = tên đối tượng thôi"). Style tái dùng `.i-retry-btn` (styles.css:495-508: `min-height: 30px`, nền `--surface`, radius 999, hover `--hover`) — không cần token nút mới.
   - Một dòng hint muted **"hoặc kéo-thả file PDF vào cửa sổ"** (cùng kiểu chữ `.i-timer-hint` styles.css:430-437 — 12px, `--text-muted`). Hint này cần vì kéo-thả không tự khám phá được; ngoài dòng này không thêm chữ.
   - Không icon, không border, không nền khối (Owner UI Baseline White-first, "hạn chế icon"; principle 1: mỗi surface một việc chính).
2. **File mất** (`last_pdf.path` không còn tồn tại lúc mở lại — SPEC mục 3.8):
   - Dòng thông báo **"File không còn tồn tại"** (nói đúng vấn đề) + dòng basename tên file cũ, muted, ellipsis một dòng (giúp user nhận ra file nào mất — baseline "nói đúng vấn đề và một bước tiếp theo").
   - Nút **"Chọn file khác"** cùng style `.i-retry-btn`.

DOM đề xuất (một module `src/ui/pdf-view.ts`, render vào `#content` giống renderEmpty):

```
.i-pdf-empty                     (block mới: dọc, gap 10px, căn giữa — chỉ layout, không token màu mới)
  .i-retry-btn "Chọn file PDF"
  .i-pdf-empty-hint "hoặc kéo-thả file PDF vào cửa sổ"
```

- Focus khi landing ở empty state: nút "Chọn file PDF" (nhánh mới của `focusViewLanding` main.ts:283-287 — hiện chỉ biết timer → nút run, picker → ô search).
- Khi empty state: **ẩn cả chrome PDF bar** (mục 2) — bar toàn nút disabled là chrome rác (baseline principle 1: chrome trùng chức năng bỏ).

## 2. Chrome PDF — hàng control

Vị trí: append một hàng vào `#chrome` dưới view bar, theo pattern `renderChrome` (main.ts:236-262 — glyphs append search/tab/chip; icons append search+filter; Timer không render gì thêm). Row này `flex: 0 0 auto` nên canvas chiếm trọn `#content`, control không cuộn theo nội dung.

Thành phần + sắp xếp (theo SPEC mục 5: "trang trước/sau, trang X/Y, zoom reset fit-width, nút mở file"):

```
[‹] [›]  X / Y                    Fit   Mở file
└─ cụm trái: nav trang + số trang kề nhau   └─ cụm phải: margin-left auto
```

- **Cụm trái** `[‹] [›] [X / Y]`: nav trang và chỉ số trang kề nhau vì số trang là status đổi theo chính cặp nút này (baseline principle 1: "một tín hiệu một chỗ"; baseline cụm hành động kề đầu hàng — evidence math.quoc.app R3).
- **Cụm phải** `[Fit] [Mở file]` với `margin-left: auto`: precedent đã có trong code — `.i-pager-slot` dùng `margin-left: auto` để đẩy pager utility sang phải hàng chrome (styles.css:288-291). Đây là đối trọng thật (nav trang vs action file), hợp lệ theo baseline chỉ cho justify-between khi có đối trọng.

Token tái dùng (không thêm màu/border/radius mới):

| Element | Reuse | Chứng cứ |
| --- | --- | --- |
| Nút ‹ › Fit Mở file | `.i-pager-btn` | styles.css:300-318 — min-height 28px, nền trong suốt, `--text-soft`, radius 999, hover → `--text` + `--hover`; disabled → `--text-muted` + `cursor: default` (styles.css:316-318) dùng cho ‹ ở trang 1 và › ở trang cuối |
| Label "X / Y" | `.i-pager-label` | styles.css:321-324 — 12px, `--text-soft`, `font-variant-numeric: tabular-nums` sẵn (số không nhảy bề rộng) |
| Màu nền surface/hover/border | `:root` tokens | styles.css:1-15 (`--surface`, `--hover`, `--border`, `--text-soft`, `--text-muted`) |
| Focus cue nút | `:where(button):focus-visible` | styles.css:336-339 — outline 2px rgba(0,0,0,0.18) tự áp cho nút mới, không cần rule riêng |

Cái mới (đếm tường minh):

- 1 block CSS layout `.i-pdf-bar` (padding `2px 14px 8px`, flex, `align-items: center`, `justify-content: space-between`) — chỉ bố cục, không token.
- 1 class `.i-pdf-text` cho text layer (mục 5) + `.i-pdf-empty` (mục 1) + `.i-pdf-drop` (mục 7).
- Nút ‹ › dùng ký tự `‹` `›` như text-button (không icon library — app không có icon lib, mọi nút là text: view-bar.ts:33 `btn.textContent`, modal close `×` icon-modal.ts). Nhãn nút Fit và "Mở file" là chữ thường không đậm (secondary, không phải CTA — baseline Controls: utility dùng variant ghost thật).

Không hiển thị label % zoom: fit-width là mặc định và % zoom không đổi hành động nào tại chỗ (baseline principle 1: trạng thái chỉ để đọc thì bỏ).

## 3. Tương tác — cuộn, zoom, phím

### 3a. Cuộn + zoom

- **Wheel thường = native scroll** của `#content` (styles.css:71-83; comment D4 dòng 77: scrollbar ẩn nhưng wheel/keys còn). Không preventDefault, không handler riêng.
- **Fit-width mặc định**: scale render = bề rộng `#content` trừ padding / bề rộng viewport trang. Resize cửa sổ khi đang fit-width → re-render lại theo bề rộng mới (dùng chung resize listener debounce đã có trong scope persistence — SPEC mục 5).
- **Ctrl+wheel zoom**: listener `wheel` trên viewer container; nếu `ctrlKey` → `preventDefault()` (chặn WebView2 zoom cả page), step ±0.1, clamp [0.5, 3.0], re-render debounce ~150ms (scale CSS tạm trong lúc chờ để feedback tức thì). `handleKeydown` sẵn sàng bỏ qua mọi phím Ctrl (keyboard-navigation.ts:16 `if (event.altKey || event.ctrlKey || event.metaKey) return;`) nên không xung đột.
- **Reset fit-width**: nút Fit → mode = fit → re-render, giữ scroll_ratio hiện tại.

### 3b. Phím trong body view (tách bạch với viewbar)

Tách bạch đã có sẵn cơ chế: `handleKeydown` chỉ xử lý target nằm trong một `[data-nav-zone]` (keyboard-navigation.ts:42-43 `navZoneOf` → `if (!zone) return;`). Body PDF (canvas/text layer) **không gắn data-nav-zone** → arrow keys của body không bao giờ rơi vào `navigateViewbar`. Nút chrome PDF bar cũng không gắn navZone (tránh vào nhánh viewbar).

Handler mới `installPdfKeyboard` (pattern `installMainKeyboard` main.ts:721-764, listener document keydown riêng), guard đầu: `activeView === "pdf" && !modalState && target không input-like` (modalState guard cùng hình main.ts:742-748).

| Phím | Hành vi | Nuốt? |
| --- | --- | --- |
| ← / → (body) | Nhảy đầu trang trước/sau (J24 — label optimistic, lazy render trang đích) | preventDefault |
| ↑ / ↓ (body/canvas) | Cuộn `#content.scrollBy` ±1 bước (~64px), tự scroll thay vì native để không double-scroll | preventDefault |
| Space / Shift+Space | Xuống/lên 1 viewport (`#content.clientHeight × ~0.9`) — SPEC mục 3.5 "Space = xuống trang ở view PDF" | preventDefault, trừ khi target là button |
| PageUp / PageDown | ±1 viewport (trang đổi theo scroll position, không gắn phím) | preventDefault |
| Home / End | Đầu / cuối tài liệu | preventDefault |
| Shift+←/→/↑/↓ | Không nuốt — để extend selection (mục 5) | đi qua |
| Tab / Shift+Tab | Native traversal viewbar → pdf-bar → canvas | đi qua |
| Ctrl+1..4 | Nhảy view, renumber Ctrl+1=PDF (SPEC mục 3.3) — xử lý bởi `installMainKeyboard` main.ts:722-740, có sẵn `closeModal` trước khi nhảy | nuốt (không đổi) |
| Esc | `hide_popup` qua Esc stack hiện có main.ts:758-764 — "pdf" không phải "timer" nên tự nhiên rơi nhánh `hide_popup`, đúng SPEC mục 3.6 | nuốt (không đổi) |
| Gõ chữ | No-op — type-to-switch chỉ active ở Timer view (main.ts:765-767 gọi `handleTimerKey`); SPEC mục 3.7 chỉ định route từ Timer khi `last=pdf` → glyphs | đi qua |
| Ctrl+C | Không nuốt — intercept Ctrl+A/C/X/V hiện chỉ áp Timer view (main.ts:750-756) → PDF view copy selection native | đi qua |

**Chốt J16/J17 (parent 2026-12-25, review B5/D1):** mọi nav keys (←/→/↑/↓/Space/PageUp/PageDown/Home/End) **skip khi `event.shiftKey`** — giữ native extend selection, Shift+Home/End/PageUp/PageDown không bị nuốt; nav keys **no-op khi focus nằm trên nút chrome PDF bar** (guard `closest("button")`) — Space giữ guard native click có sẵn. Handler PDF **check `event.defaultPrevented` đầu hàm** (2 document listeners chồng nhau — arch §6.5).

Space cần giữ đúng luật Timer đã chốt: Space trên button/input thì native click, chỉ Space trên body mới toggle/scroll (pattern main.ts:692-696 `if (target && (isInputLike(target) || target.closest("button"))) return;`) — Space trên nút chrome PDF không cuộn.

**Điểm phải sửa khi thêm view** (implementation note cho T1):

- Whitelist viewbar `navigateViewbar` đang chặn view lạ: keyboard-navigation.ts:93 `if (nextView !== "timer" && nextView !== "icons" && nextView !== "glyphs") return;` — phải thêm `"pdf"` nếu không ←/→ hàng tiêu đề sẽ không sang được PDF.
- `navigateViewbar` ArrowDown hiện chỉ biết `.i-timer-btn` / search input (keyboard-navigation.ts:98-102) — thêm nhánh: active view pdf → focus nút đầu chrome PDF bar.
- `focusSearchInput` (keyboard-navigation.ts:387-390) query `.i-search-input` toàn cục — không gọi ở PDF view (không có input); thay bằng đích PDF controls.
- `activateView` luôn `scrollTo({ top: 0 })` (main.ts:620) — carve-out: khi view pdf có `last_pdf` hợp lệ, restore page + scroll_ratio thay vì về đầu (SPEC mục 3.6 "PDF tham gia lastPickerView như picker thường" nhưng restore vị trí là feature chính theo principle 8).

## 4. Chỉ số trang + progress

- **"X / Y" trong chrome là toàn bộ progress surface.** Cập nhật qua hàm kiểu `updateTimerTabLabel` (view-bar.ts:41-44 — sửa `textContent` trực tiếp, không re-render bar, không mất focus). Ba nguồn cập nhật: ←/→ đổi trang (optimistic), scroll cross trang boundary (scroll listener tính trang từ page offsets), restore lúc mở view.
- **Không thêm thanh progress bar** — số trang đã nói hết tiến độ, thêm bar là chrome trùng chức năng (baseline principle 1, evidence dashboard UAT 2026-12-13). Đề xuất này chưa có câu owner tường minh → nằm ở danh sách adjudicate.
- Trang đang render không spinner: pdf.js render trang đơn thường <100ms; giữ canvas trang cũ cho tới render xong (không flash trắng, không status churn). **Ngoại lệ J23:** lần mở đầu file lớn (>2s chưa có canvas gì) hiển thị một dòng muted "Đang mở file…" (style `.i-empty`) thay chỗ trống; câu "không spinner" chỉ áp re-render.

## 5. Text selection/copy

- Body toàn app đang `user-select: none` (styles.css:29) — viewer container override `user-select: text` qua class `.i-pdf-text` (1 block mới, không token).
- pdf.js text layer (spans absolute trên canvas) cho chọn chữ native bằng chuột: double-click chọn từ, kéo chọn đa dòng xuyên nhiều trang — **các trang trong cửa sổ render (visible ± buffer 2 trang, J24)**; selection xuyên các trang đã render kề nhau; trang ngoài cửa sổ có text layer khi render tới nơi (continuous scroll — ui-flow §4 + verify A9 khớp).
- **Ctrl+C = native clipboard của WebView2**, không qua bridge `copy_glyph` (clipboard-bridge.ts:1-8 chỉ wrap invoke cho glyph copy — selection copy là path platform, MVP không cần bridge mới). Verify matrix phải đo thật: chọn đoạn → Ctrl+C → paste khớp.
- Không nút "Copy" trong chrome — selection + Ctrl+C là đủ; thêm nút là action trung gian thừa (baseline direct action principle 3).
- Drag selection ≠ drop file: kéo text sinh drag với `dataTransfer.types` không chứa `"Files"` → drop handler chỉ accept khi types chứa `"Files"` (mục 7) — không tự drop-chính-nó.
- Shift+phím carve-out đã ghi ở mục 3b.

## 6. Focus flow

- **Mở view PDF có file** (activateView → `focusViewLanding` main.ts:283-287, mở rộng nhánh pdf): focus vào **container vùng đọc** (canvas wrapper, `tabindex="0"`, `aria-label` = tên file). Lý do: job chính khi mở là đọc tiếp — ↑/↓/Space phải cuộn ngay; nếu landing là nút thì Space bị nuốt thành click nút (luật main.ts:692-696). Focus vô hình trên canvas: deviation có chủ đích khỏi "keyboard focus phải nhìn thấy" (baseline principle 2) vì outline quanh cả vùng đọc là noise và không có state đổi nào tại canvas — flag adjudicate (phương án B: focus nút ›, có cue nhưng Space nuốt).
- **Mở view PDF empty**: focus nút "Chọn file PDF" (nhánh timer-pattern trong `focusViewLanding` — main.ts:283-287).
- **Chiều dọc**:
  - Từ nút chrome PDF bar: ↑ → nút viewbar đang chọn (`focusSelectedViewButton` view-bar.ts:46-51; pattern `navigateTimerZone` ArrowUp run→viewbar keyboard-navigation.ts:144-152); ↓ → canvas.
  - Từ viewbar ↓ khi active = pdf: → nút đầu chrome PDF bar (mở rộng keyboard-navigation.ts:98-102 như mục 3b).
  - Từ canvas: ↑/↓ là scroll (không nav); Shift+Tab → pdf bar; Tab → wrap về viewbar (native). Canvas `tabindex="0"` để nằm trong Tab order.
- **Modal**: PDF view không có modal riêng. Khi icon modal đang mở (Icons view), mọi PDF handler đứng sau guard `modalState` (main.ts:742-748): chỉ Escape đóng modal (icon-modal.ts:261-286 tự xử) và Ctrl+1..4 vẫn đóng modal rồi nhảy (main.ts:726-740 giữ nguyên). Drag-drop khi modal mở: **ignore câm — chốt parent 2026-12-25 khớp arch §3** (modal là detail view Icons; drop không được đổi ngữ cảnh tranh focus; code `pdf-dragdrop.ts` guard đúng).
- **Esc stack**: PDF là picker thường → Esc ẩn app (main.ts:758-764, SPEC mục 3.6). Không thêm tầng Esc "về view khác trước".

## 7. Drag-drop feedback

- Handler ở **window level** (dragenter/dragover/dragleave/drop) — `#app` có border-radius và `#drag-region` riêng (styles.css:38-66); drop phải ăn cả khi trỏ nằm ở drag-region/title strip.
- **Overlay khi kéo vào**: full `#app`, nền trắng gần đặc `rgba(255,255,255,0.92)` + một dòng text giữa **"Thả để mở PDF"** (13px, `--text-soft` — cùng họ `.i-empty` styles.css:327-333). Không dashed border, không icon (baseline Divider/border: không border trang trí; nền + chữ là đủ affordance cho drop target). 1 block CSS mới `.i-pdf-drop`.
- Chỉ hiện khi `event.dataTransfer.types` chứa `"Files"` — kéo text selection không trigger overlay (mục 5).
- dragleave dùng counter enter/leave để không nhấp nháy khi vượt phần tử con; drop/dragend luôn remove overlay.
- **Drop hợp lệ (.pdf, case-insensitive)**: load bytes + `activateView("pdf")` kể cả khi đang ở view khác (drop = intent mở PDF, direct action principle 3; owner quyết 3.8 file mới thay file cũ).
- **Drop sai loại**: đang có file mở → ignore im lặng, giữ file cũ (baseline "lỗi từng phần thì degrade im lặng tại phần đó" — notice UAT vòng 13); đang empty → dòng hint đổi thành **"Chỉ nhận file PDF"** (nói đúng vấn đề, nút chọn file vẫn còn).

---

## điểm gu đã được owner chốt

1. Thứ tự view **PDF trái cùng**, Ctrl+1=PDF … Ctrl+4=Glyphs (SPEC mục 3.2-3.3).
2. Default cửa sổ **700×928**, không tự nở/thu theo view; app ghi nhớ size kéo (master §3.4, sửa lần 2 theo ảnh owner) — chrome PDF phải dùng được ở min 420×320.
3. MVP đọc thuần: fit-width mặc định + Ctrl+wheel zoom + reset fit-width; chọn chữ + copy; **không** Ctrl+F (SPEC mục 3.5).
4. ←/→ hàng tiêu đề clamp không wrap — đã ship (keyboard-navigation.ts:80-97), PDF tham gia 4 view, không đổi behavior.
5. Esc từ PDF → ẩn; mở lại land theo pin (SPEC mục 3.6; main.ts:758-764 chạy đúng không cần sửa).
6. Type-to-switch từ Timer khi `last=pdf` → route glyphs (SPEC mục 3.7).
7. File mới thay file cũ; file mất → empty state có nút chọn lại (SPEC mục 3.8).
8. Space = xuống trang ở PDF; Space-toggle Timer chỉ active ở Timer (SPEC mục 3.5; main.ts:692-698).
9. Chỉ số trang "X / Y" nằm trong chrome (SPEC mục 5 liệt kê đích danh).
10. Empty state tối giản không icon/chrome thừa, nút pill nền surface/hover, focus-visible outline riêng — Owner UI Baseline (White-first, Controls) + token styles.css:300-339.

## điểm flow còn mở — ĐÃ ADJUDICATE (master §3b, 2026-12-25)

1. Landing focus khi có file → **canvas wrapper** (J1). 2. Progress bar → **không** (J2). 3. Drop ở view khác → **nhảy thẳng PDF** (J3). 4. Drop sai loại khi có file → **ignore im lặng**; empty → hint "Chỉ nhận file PDF" (J4). 5. Basename file mất → **hiện muted** (J5).
