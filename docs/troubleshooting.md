# GlyphJet Troubleshooting — DRAFT

> STATUS: draft authored trong SPEC-2026-10-03 T2 — CHƯA owner-reviewed.
> Topic `troubleshooting` giữ owner_blocked cho tới khi owner OK.

## Hotkey không mở launcher

- Kiểm tra `Alt+;` không bị app khác chiếm (clipboard manager, công cụ đặt lại
  phím tắt toàn cục là thủ phạm thường gặp).
- Chạy GlyphJet trực tiếp để loại trừ MSI cài thiếu; launcher là app local,
  không cần network để mở.

## Emoji hiện thiếu / cũ

- Catalog load từ data local; dùng tính năng refresh screenshots/data sources
  trong app (xem README mục "Refreshing screenshots").
- Kaomoji/symbol catalogs lớn hơn emoji mặc định — chọn đúng tab catalog.

## Copy không dán được vào app đích

- GlyphJet copy vào clipboard; app đích phải hỗ trợ paste text/Unicode. Một số
  app chỉ nhận Unicode tối giản (với emoji nhiều thành phần có thể mất variation
  selector) — thử app khác để phân biệt lỗi bên nào.

## Gỡ cài đặt

- Gỡ qua Windows Apps; không có service nền ngoài app chính (local-first).

> Owner review checklist: xác nhận hotkey mặc định đúng README, bổ sung lỗi
> thường gặp từ support thật trước khi grounding.
