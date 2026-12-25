// tests/settings-migration.test.ts — Task 9 migration phía TS:
// settings cũ thiếu pin_on_open/last_picker_view vẫn load với mặc định
// mới (pin Bật, lastPickerView Glyphs) và giữ nguyên field cũ.

import { describe, expect, it } from "vitest";
import { normalizeSettings } from "../src/settings-bridge";
import type { LastPdf, Settings } from "../src/types";

const OLD_SETTINGS = {
  hotkey: "Ctrl+J",
  launch_on_startup: false,
  popup_position: "center",
  last_type: "symbol",
  last_category: "math",
} as unknown as Settings;

describe("normalizeSettings (migration)", () => {
  it("settings cũ thiếu field mới: giữ hotkey/startup/category, nhận mặc định đợt 2", () => {
    const normalized = normalizeSettings(OLD_SETTINGS);
    expect(normalized.hotkey).toBe("Ctrl+J");
    expect(normalized.launch_on_startup).toBe(false);
    expect(normalized.last_type).toBe("symbol");
    expect(normalized.last_category).toBe("math");
    expect(normalized.pin_on_open).toBe(true);
    expect(normalized.last_picker_view).toBe("glyphs");
    expect(normalized.last_pdf).toBeNull();
  });

  it("giữ pin/lastPickerView đã lưu (round-trip không đổi)", () => {
    const saved: Settings = {
      ...OLD_SETTINGS,
      pin_on_open: false,
      last_picker_view: "icons",
      last_pdf: null,
      pdf_progress: {},
    };
    expect(normalizeSettings(saved)).toEqual(saved);
    expect(normalizeSettings(normalizeSettings(OLD_SETTINGS))).toEqual(
      normalizeSettings(OLD_SETTINGS)
    );
  });

  it("giữ last_picker_view=pdf qua normalize", () => {
    const saved = { ...OLD_SETTINGS, last_picker_view: "pdf" } as unknown as Settings;
    expect(normalizeSettings(saved).last_picker_view).toBe("pdf");
  });

  it("last_picker_view không bao giờ là timer/giá trị lạ -> glyphs", () => {
    const weird = { ...OLD_SETTINGS, last_picker_view: "timer" } as unknown as Settings;
    expect(normalizeSettings(weird).last_picker_view).toBe("glyphs");
  });

  it("last_pdf sai shape không làm mất settings khác", () => {
    const weird = {
      ...OLD_SETTINGS,
      pin_on_open: false,
      last_picker_view: "pdf",
      last_pdf: { path: "C:/x.pdf", page: -1, scroll_ratio: 1.2, zoom: 1 },
    } as unknown as Settings;
    const normalized = normalizeSettings(weird);
    expect(normalized.last_pdf).toBeNull();
    expect(normalized.hotkey).toBe("Ctrl+J");
    expect(normalized.pin_on_open).toBe(false);
    expect(normalized.last_picker_view).toBe("pdf");
  });

  it("last_pdf hợp lệ giữ tiến độ và clamp zoom", () => {
    const saved = {
      ...OLD_SETTINGS,
      last_picker_view: "pdf",
      last_pdf: { path: "C:/x.pdf", page: 4, scroll_ratio: 0.25, zoom: 4 },
    } as unknown as Settings;
    expect(normalizeSettings(saved).last_pdf).toEqual({
      path: "C:/x.pdf",
      page: 4,
      scroll_ratio: 0.25,
      zoom: 3,
    });
  });

  it("pin_on_open không phải boolean -> true; null/undefined -> toàn mặc định", () => {
    const weird = { ...OLD_SETTINGS, pin_on_open: "yes" } as unknown as Settings;
    expect(normalizeSettings(weird).pin_on_open).toBe(true);
    expect(normalizeSettings(null).pin_on_open).toBe(true);
    expect(normalizeSettings(undefined).last_picker_view).toBe("glyphs");
  });

  it("pdf_progress: entry hỏng bị lọc, entry hợp lệ giữ nguyên (J27)", () => {
    const saved = {
      ...OLD_SETTINGS,
      pdf_progress: {
        "C:/a.pdf": { path: "C:/a.pdf", page: 7, scroll_ratio: 0.5, zoom: 1.2 },
        "C:/bad.pdf": { path: "", page: 3, scroll_ratio: 0.5, zoom: 1 },
        "C:/bad2.pdf": { path: "C:/bad2.pdf", page: -1, scroll_ratio: 0.5, zoom: 1 },
        "C:/junk.pdf": "not-an-object",
      },
    } as unknown as Settings;
    const normalized = normalizeSettings(saved).pdf_progress;
    expect(Object.keys(normalized)).toEqual(["C:/a.pdf"]);
    expect(normalized["C:/a.pdf"]).toEqual({ path: "C:/a.pdf", page: 7, scroll_ratio: 0.5, zoom: 1.2 });
  });

  it("pdf_progress: LRU giữ tối đa 12 entry gần nhất (J27)", () => {
    const map: Record<string, LastPdf> = {};
    for (let i = 1; i <= 14; i++) {
      map[`C:/b${String(i).padStart(2, "0")}.pdf`] = { path: `C:/b${String(i).padStart(2, "0")}.pdf`, page: i, scroll_ratio: 0.5, zoom: 1 };
    }
    const normalized = normalizeSettings({ ...OLD_SETTINGS, pdf_progress: map } as unknown as Settings).pdf_progress;
    const keys = Object.keys(normalized);
    expect(keys.length).toBe(12);
    expect(keys[0]).toBe("C:/b03.pdf");
    expect(keys[11]).toBe("C:/b14.pdf");
  });
});
