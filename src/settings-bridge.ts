// settings-bridge.ts — wrap invoke('get_settings')/save_settings.

import { invoke } from "@tauri-apps/api/core";
import type { LastPdf, PickerView, Settings } from "./types";

let cached: Settings | null = null;

const DEFAULT_SETTINGS: Settings = {
  hotkey: "Alt+;",
  launch_on_startup: true,
  popup_position: "center",
  last_type: "emoji",
  last_category: "smileys",
  // Đợt 2 migration: settings cũ thiếu 2 field này phải load với mặc định
  // pin Bật + lastPickerView Glyphs, giữ nguyên mọi field cũ (Task 9).
  pin_on_open: true,
  last_picker_view: "glyphs",
  last_pdf: null,
  pdf_progress: {},
};

/** Chuẩn hoá settings thô (kể cả bản cũ thiếu field đợt 2 hoặc giá trị lạ)
 * về Settings đầy đủ — pure, test được không cần Tauri runtime. */
export function normalizeSettings(raw: Partial<Settings> | null | undefined): Settings {
  const base = { ...DEFAULT_SETTINGS, ...(raw ?? {}) };
  if (
    base.last_picker_view !== "pdf" &&
    base.last_picker_view !== "icons" &&
    base.last_picker_view !== "glyphs"
  ) {
    base.last_picker_view = "glyphs";
  }
  base.last_pdf = normalizeLastPdf(base.last_pdf);
  base.pdf_progress = normalizePdfProgressMap(base.pdf_progress);
  if (typeof base.pin_on_open !== "boolean") base.pin_on_open = true;
  if (base.last_type !== "emoji" && base.last_type !== "symbol" && base.last_type !== "kaomoji") {
    base.last_type = "emoji";
  }
  return base;
}

/** J27: persisted timestamps preserve LRU recency across BTreeMap serialization/restart. */
function normalizePdfProgressMap(value: unknown): Record<string, LastPdf> {
  if (!value || typeof value !== "object") return {};
  const entries = Object.values(value as Record<string, unknown>)
    .map(normalizeLastPdf)
    .filter(Boolean) as LastPdf[];
  // Stable sort preserves source order for timestamp ties; keep the newest 12.
  entries.sort((a, b) => b.at! - a.at!);
  return Object.fromEntries(entries.slice(0, 12).map((entry) => [entry.path, entry]));
}

/** Tiến độ đã nhớ của một path: map trước, last_pdf nếu trùng path sau. */
export function lookupPdfProgress(path: string): LastPdf | null {
  const fromMap = cached?.pdf_progress[path];
  if (fromMap) return fromMap;
  if (cached?.last_pdf && cached.last_pdf.path === path) return cached.last_pdf;
  return null;
}

/** Ghi tiến độ file đang đọc vào last_pdf + map lịch sử (LRU reorder qua normalize). */
export function recordPdfProgress(snapshot: LastPdf): void {
  const current = cached ?? DEFAULT_SETTINGS;
  const recorded: LastPdf = { ...snapshot, at: Date.now() };
  const history = { ...current.pdf_progress };
  delete history[recorded.path];
  history[recorded.path] = recorded;
  void updateSettings({ last_pdf: recorded, pdf_progress: history }).catch((error: unknown) => {
    console.warn("[glyphjet] cannot save PDF progress", error);
  });
}

function normalizeLastPdf(value: unknown): LastPdf | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<LastPdf>;
  if (
    typeof candidate.path !== "string" ||
    !candidate.path.trim() ||
    !Number.isInteger(candidate.page) ||
    candidate.page! < 1 ||
    !Number.isFinite(candidate.scroll_ratio) ||
    candidate.scroll_ratio! < 0 ||
    candidate.scroll_ratio! > 1 ||
    !Number.isFinite(candidate.zoom) ||
    candidate.zoom! <= 0
  ) {
    return null;
  }
  return {
    path: candidate.path,
    page: candidate.page as number,
    scroll_ratio: candidate.scroll_ratio!,
    page_ratio: Number.isFinite(candidate.page_ratio)
      ? Math.min(1, Math.max(0, candidate.page_ratio!))
      : 0,
    page_x_ratio: Number.isFinite(candidate.page_x_ratio)
      ? Math.min(1, Math.max(0, candidate.page_x_ratio!))
      : 0.5,
    zoom: Math.min(3, Math.max(0.5, candidate.zoom!)),
    at: Number.isSafeInteger(candidate.at) ? Math.max(0, candidate.at!) : 0,
  };
}

export async function getSettings(): Promise<Settings> {
  if (cached) return cached;
  try {
    cached = normalizeSettings(await invoke<Settings>("get_settings"));
  } catch (error) {
    // Settings hỏng không được phép giết toàn bộ popup ở first-run.
    console.error("[glyphjet] cannot read settings; using defaults", error);
    cached = { ...DEFAULT_SETTINGS };
  }
  return cached;
}

// Ghi settings được tuần tự hoá: các lệnh save_settings bay song song có
// thể hoàn tất lệch thứ tự ở Rust (mỗi lệnh chạy trên thread riêng) khiến
// bản ghi cũ thắng bản mới trên đĩa dù cache đã đúng. Chuỗi promise này
// ép invoke sau chờ invoke trước — thứ tự ghi cuối cùng = thứ tự gọi.
let saveChain: Promise<unknown> = Promise.resolve();

function enqueueSave(next: Settings): Promise<void> {
  const run = saveChain.then(() => invoke("save_settings", { settings: next }));
  saveChain = run.then(
    () => undefined,
    () => undefined
  );
  return run.then(() => undefined);
}

export async function saveSettings(s: Settings): Promise<void> {
  cached = normalizeSettings(s);
  await enqueueSave(cached);
}

/** Ghi một phần settings lên bản cache hiện tại (không ghi đè field lạ). */
export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  const current = cached ?? (await getSettings());
  const next = normalizeSettings({ ...current, ...patch });
  // Cache cập nhật đồng bộ trước invoke: các patch liên tiếp luôn thấy
  // snapshot mới nhất, không dựa vào thứ tự hoàn tất của invoke.
  cached = next;
  await enqueueSave(next);
  return next;
}

export async function saveBrowseState(
  type: Settings["last_type"],
  category: string
): Promise<void> {
  const current = await getSettings();
  if (current.last_type === type && current.last_category === category) return;
  await updateSettings({ last_type: type, last_category: category });
}

/** Persist lastPickerView (Task 9: một nguồn sự thật, cập nhật mỗi khi
 * picker trở thành view active). Giá trị không đổi thì không ghi. */
export async function savePickerView(view: PickerView): Promise<void> {
  const current = cached ?? (await getSettings());
  if (current.last_picker_view === view) return;
  await updateSettings({ last_picker_view: view });
}

/** Persist pin-on-open ngay khi người dùng bấm segmented (Task 9). */
export async function savePinOnOpen(pin: boolean): Promise<void> {
  const current = cached ?? (await getSettings());
  if (current.pin_on_open === pin) return;
  await updateSettings({ pin_on_open: pin });
}
