// tests/settings-migration.test.ts — Task 9 migration phía TS:
// settings cũ thiếu pin_on_open/last_picker_view vẫn load với mặc định
// mới (pin Bật, lastPickerView Glyphs) và giữ nguyên field cũ.

import { describe, expect, it } from "vitest";
import { normalizeSettings } from "../src/settings-bridge";
import type { Settings } from "../src/types";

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
  });

  it("giữ pin/lastPickerView đã lưu (round-trip không đổi)", () => {
    const saved: Settings = {
      ...OLD_SETTINGS,
      pin_on_open: false,
      last_picker_view: "icons",
    };
    expect(normalizeSettings(saved)).toEqual(saved);
    expect(normalizeSettings(normalizeSettings(OLD_SETTINGS))).toEqual(
      normalizeSettings(OLD_SETTINGS)
    );
  });

  it("last_picker_view không bao giờ là timer/giá trị lạ -> glyphs", () => {
    const weird = { ...OLD_SETTINGS, last_picker_view: "timer" } as unknown as Settings;
    expect(normalizeSettings(weird).last_picker_view).toBe("glyphs");
  });

  it("pin_on_open không phải boolean -> true; null/undefined -> toàn mặc định", () => {
    const weird = { ...OLD_SETTINGS, pin_on_open: "yes" } as unknown as Settings;
    expect(normalizeSettings(weird).pin_on_open).toBe(true);
    expect(normalizeSettings(null).pin_on_open).toBe(true);
    expect(normalizeSettings(undefined).last_picker_view).toBe("glyphs");
  });
});
