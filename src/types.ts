// types.ts — TypeScript types cho GlyphJet frontend.
// IconItem schema theo data.json + search.ts SearchItem (line 14 có cp?).

export type IconType = "emoji" | "symbol" | "kaomoji";

export interface IconItem {
  t: string; // text glyph (copy target)
  y: IconType; // type
  c: string; // category
  s: string; // subcategory
  n: string; // display name
  g: string; // tags (searchable)
  cp?: string; // codepoint, optional — có ở symbol items
}

export interface TaxonomyGroup {
  id: string;
  label: string;
  categories: string[];
}

export type Taxonomy = Record<IconType, TaxonomyGroup[]>;

export interface LastPdf {
  path: string;
  page: number;
  scroll_ratio: number;
  page_ratio: number;
  /** J29: vị trí viewport-center theo trục ngang trong trang (0..1, 0.5 = giữa). */
  page_x_ratio: number;
  zoom: number;
  at?: number;
}

export interface Settings {
  hotkey: string;
  launch_on_startup: boolean;
  popup_position: string;
  last_type: IconType;
  last_category: string;
  /** Đợt 2: mở app vào Timer (mặc định Bật). Migration: field thiếu -> true. */
  pin_on_open: boolean;
  /** Picker gần nhất (không bao giờ Timer). Thiếu -> glyphs. */
  last_picker_view: PickerView;
  /** PDF cuối cùng và vị trí đọc đã lưu; null khi chưa mở file. */
  last_pdf: LastPdf | null;
  /** J27: tiến độ theo từng file (LRU 12 file gần nhất) — quay lại file cũ restore đúng chỗ. */
  pdf_progress: Record<string, LastPdf>;
}

/** Năm view của popup: Code + PDF + Timer + hai picker. */
export type AppView = "code" | "pdf" | "timer" | "icons" | "glyphs";

/** Picker gần nhất — nguồn sự thật duy nhất khi ghim Tắt / Esc / type-to-switch. */
export type PickerView = "pdf" | "icons" | "glyphs";

export type UIMode = "browse" | "search";

export interface UIState {
  mode: UIMode;
  query: string;
  currentType: IconType;
  currentGroup: string; // taxonomy group id
  results: IconItem[];
  isLoading: boolean;
}
