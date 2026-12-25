---
artifact_type: "completed-spec"
spec_id: "SPEC-2026-12-25-glyphjet-view-arrow-nav"
status: "archived"
title: "←/→ đổi view ở hàng tiêu đề"
archived_at: "2026-12-25T16:09:46+07:00"
source_file: "SPEC-2026-12-25-glyphjet-view-arrow-nav.md"
source_sha256: "2f3db7396e9fc6e77ef88ba30fb851e7242a1ecb295d7a9488438ef2ad075153"
implementation_ref: "f2142486b5fefda2ffa24b01511f3b229cf0520b"
working_tree: "clean"
related_paths: ["src/keyboard-navigation.ts", "src/ui/view-bar.ts", "src/main.ts", "tests/pdf-viewbar.test.ts"]
---

# SPEC-2026-12-25-glyphjet-view-arrow-nav — ←/→ đổi view ở hàng tiêu đề

Status: FROZEN (owner chốt 2 quyết định gu 2026-12-25, đã ủy quyền implement — Luna)
Repo: `D:\pcloud\workspace\code\window\glyphjet` (HEAD `e55ee09`)

## 1. Context Snapshot

- App: GlyphJet (Tauri + Vite/TS). 3 view trên hàng tiêu đề: Timer | Icons | Glyphs (`src/ui/view-bar.ts:7-11`, thứ tự VIEWS cố định).
- Đổi view hiện tại: click nút view, hoặc `Ctrl+1/2/3` = Timer/Icons/Glyphs (`src/main.ts:726-740`, kể cả khi modal mở — đóng modal rồi nhảy).
- Mở popup: pin-on-open → Timer (focus nút run), tắt → `lastPickerView` (focus ô search, caret cuối) — `openSequence` (`src/main.ts:635-649`) + `focusViewLanding` (`src/main.ts:278-286`).
- Keyboard zones (`src/keyboard-navigation.ts`): search input chỉ `↑/↓` rời ô, `←/→` giữ caret native (dòng 20-37); filter/tab/chip/iconfilter `←/→` = activate sibling ngay (`activateHorizontalSibling`, dòng 311-326, kẹp clamp + rAF refocus nút replacement); grid `←/→` di ô/qua trang (dòng 179+).
- **Hàng tiêu đề (zone `viewbar`) là zone ngang duy nhất KHÔNG activate**: `navigateViewbar` (dòng 74-93) `←/→` chỉ chuyển focus giữa 3 nút, clamp không wrap; comment ở `view-bar.ts:3-5` ghi cố ý như vậy. `↑` ở ô search và ở nút run Timer đều về hàng tiêu đề (`focusSelectedViewButton`, `view-bar.ts:46-51`); `↓` từ hàng tiêu đề xuống ô search (picker) hoặc nút run (Timer).
- `renderChrome()` (`src/main.ts:236-272`) phá toàn bộ DOM chrome mỗi lần đổi view → nút đang focus bị hủy, phải refocus bằng rAF (cơ chế sẵn có ở `activateHorizontalSibling:318-324`).
- Timer không dừng khi rời view: `activateView` (`src/main.ts:611-627`) chỉ start loop nếu đang chạy; nhãn giờ trên tab Timer tự cập nhật (`updateTimerTabLabel`).
- tests/: vitest, không có harness DOM cho keyboard-navigation (không test nào chạm viewbar). Verify bắt buộc bằng browser/app thật.
- Scripts: `pnpm test` (`vitest run`), `pnpm build` (`tsc && vite build`).

## 2. Objective

Khi focus đang ở hàng tiêu đề (3 nút Timer/Icons/Glyphs), `←/→` **đổi view** sang nút kề và giữ focus trên hàng tiêu đề — chuyển qua lại giữa các view bằng mũi tên, không cần `Ctrl+1/2/3` hay chuột. Mọi hành vi phím khác giữ nguyên tuyệt đối.

## 3. Quyết định đã chốt (owner, 2026-12-25)

1. **Clamp, không wrap** — ở đầu mút (Timer bấm `←`, Glyphs bấm `→`) đứng yên, nhất quán với filter/tab/chip/iconfilter.
2. **Focus ở lại hàng tiêu đề** sau khi đổi view bằng mũi tên (khác click/Ctrl+1 vốn nhảy xuống ô search/nút run). Bấm tiếp `←/→` đổi tiếp được; muốn xuống dùng `↓` như flow dọc hiện tại.
3. Giữ nguyên `Ctrl+1/2/3` (kể cả luật đóng modal rồi nhảy).

## 4. Scope

- **Trong scope:** hành vi `←/→` của zone `viewbar` trong `src/keyboard-navigation.ts` (`navigateViewbar`) + điểm nối tối thiểu để keyboard-navigation gọi được đổi view (inject callback từ `src/main.ts` khi install — tránh vòng import `main.ts` ↔ `keyboard-navigation.ts`); cập nhật 2 comment lỗi thời (`view-bar.ts:3-5`, comment trong `navigateViewbar`) cho khớp hành vi mới.
- **Ngoài scope (cấm đụng):** caret `←/→` ở ô search; grid/filter/tab/chip/iconfilter/pin-segmented; modal + Tab trap; `Ctrl+1/2/3`; semantics của `activateView` với `{focus:true}` (click/enhanced landing giữ nguyên); type-to-switch của Timer; thứ tự VIEWS; layout/CSS.

## 5. Technical approach

Thay nhánh `←/→` trong `navigateViewbar`: tính index hiện tại trong các nút `[data-nav-zone='viewbar']`, clamp delta ±1; nếu index không đổi (đầu mút) → no-op. Nếu đổi: gọi callback đổi view với `view` đích lấy từ `dataset.view` của nút đích, theo kiểu **focus:false** (không gọi `focusViewLanding`); sau đó rAF focus nút `[data-nav-zone='viewbar'][data-nav-index='<đích>']` trong DOM mới (đúng tiền lệ `activateHorizontalSibling`). Không gọi `.click()` lên nút sibling vì click handler truyền `{focus:true}`.

`↑` ở hàng tiêu đề: giữ nguyên (nuốt phím, không có đích). `↓`: giữ nguyên đích theo view đang active (search picker / nút run Timer) — đã đúng sau khi đổi view vì đọc view hiện tại tại thời điểm bấm.

## 6. Tasks

| # | Việc | Acceptance |
|---|---|---|
| T1 | Sửa `navigateViewbar` + nối callback đổi view focus:false từ main | Mục 7 (1)(2) |
| T2 | Cập nhật comment `view-bar.ts:3-5` + comment trong `navigateViewbar` | Comment mô tả đúng hành vi mới, không còn chữ "chỉ chuyển focus, KHÔNG đổi view" |

## 7. Acceptance + verify

Verify bằng app thật (Tauri dev hoặc browser build từ `pnpm build`), đi từng kịch bản, ghi kết quả kèm ảnh/trạng thái focus:

1. Từ hàng tiêu đề: `→` Timer→Icons→Glyphs đổi view từng bước, nút active + nội dung đổi theo, focus vẫn trên nút view của view vừa chọn; `→` tiếp ở Glyphs đứng yên (clamp); `←←←` về Timer rồi đứng yên. Lặp với pin-on-open bật và tắt (landing khác nhau) — đều tới được hàng tiêu đề bằng `↑` từ ô search/nút run.
2. Flow dọc nguyên vẹn: ô search `↑` lên hàng tiêu đề; hàng tiêu đề `↓` xuống ô search (Icons/Glyphs) hoặc nút run (Timer) của view **hiện tại sau khi vừa đổi bằng mũi tên**.
3. Không hồi quy: ô search `←/→` di chuyển caret; đang ở grid `←/→` di ô và qua trang đúng như cũ; filter/tab/chip/iconfilter `←/→` activate như cũ; Timer pin `←/→` chuyển focus on/off (không đổi view); nút run/pin `↑/↓` như cũ; gõ chữ ở Timer vẫn type-to-switch; modal mở thì mũi tên trong modal không đổi view; `Ctrl+1/2/3` nhảy đúng view (kể cả modal mở).
4. Timer đang chạy: đổi view qua lại bằng mũi tên không dừng/reset timer; quay về Timer thấy số vẫn chạy, nhãn tab Timer cập nhật.
5. `pnpm test` PASS và `pnpm build` PASS (tsc + vite). Không thêm test DOM mới.

## 8. Execution Strategy

1 lane EP solo (Luna), 1 task code tuyến tính trong 1 file chính + parent verify bằng app thật theo mục 7 rồi mới commit. Không song song (single ownership `keyboard-navigation.ts`), không cần owner duyệt thêm điểm nào (2 quyết định gu đã chốt ở mục 3).

## 9. External Review Brief

Review rút gọn: parent đã đối chiếu code-truth trực tiếp tại Context Snapshot (file:dòng) trước khi đóng băng; diff dự kiến 1 hàm + 1 điểm nối nên không dispatch reviewer độc lập riêng — Final Gate của parent gồm chạy mục 7 trên app thật. Rủi ro chính cần soi khi review diff: (a) có lỡ đổi semantics `{focus:true}` của click/Ctrl+1 không, (b) refocus rAF có trúng nút đích không khi render chậm, (c) không chạm caret/grid/pin/modal.

## 10. Implementation Handoff (cho Luna)

- Skills: implement
- Đọc trước: `src/keyboard-navigation.ts` (toàn bộ, đặc biệt `navigateViewbar:74-93`, `activateHorizontalSibling:311-326`), `src/ui/view-bar.ts`, `activateView` + `installKeyboardNavigation` call-site trong `src/main.ts`, `renderChrome:236-272`.
- Làm đúng mục 5; không tự mở rộng scope (mục 4). Nếu phát hiện `activateView` không gọi được không vòng import theo cách khác rẻ hơn, chọn cách rẻ nhất và ghi vào receipt.
- Verify theo mục 7 trên app thật, báo cáo từng kịch bản PASS/FAIL kèm bằng chứng (ảnh hoặc ghi trạng thái focus/view sau từng phím). Chạy `pnpm test` + `pnpm build`.
- Workaround phát sinh phải tự ghi vào receipt (việc gì — workaround gì — nên thành tool/script gì); không có thì ghi rõ "Không có workaround".

## 11. Rủi ro / rollback

Diff nhỏ, cục bộ; rollback = revert 1 commit. Rủi ro còn lại: vòng import khi nối callback (đã có hướng inject ở mục 5) và refocus trượt nhịp render (rAF theo tiền lệ sẵn có).
