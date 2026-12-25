// tests/settings-bridge.test.ts — Task 9 race: các lệnh save_settings bay
// song song có thể hoàn tất lệch thứ tự ở Rust khiến bản ghi cũ thắng.
// Bridge phải tuần tự hoá invoke và cộng dồn patch lên cache mới nhất.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const hoisted = vi.hoisted(() => ({
  saves: [] as Array<{ settings: Record<string, unknown>; gate: Deferred<unknown> }>,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn((cmd: string, args?: { settings?: Record<string, unknown> }) => {
    if (cmd === "get_settings") {
      return Promise.resolve({
        hotkey: "Alt+;",
        launch_on_startup: true,
        popup_position: "center",
        last_type: "emoji",
        last_category: "smileys",
        pin_on_open: true,
        last_picker_view: "glyphs",
        future_field: "keep-me",
      });
    }
    if (cmd === "save_settings") {
      const gate = deferred<unknown>();
      hoisted.saves.push({ settings: args?.settings ?? {}, gate });
      return gate.promise;
    }
    return Promise.resolve(null);
  }),
}));

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  hoisted.saves.length = 0;
  vi.resetModules();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("settings bridge save serialization", () => {
  it("patch liên tiếp không ghi đè nhau và invoke chạy tuần tự theo thứ tự gọi", async () => {
    const bridge = await import("../src/settings-bridge");
    const loaded = await bridge.getSettings();
    expect(loaded.last_picker_view).toBe("glyphs");
    expect(loaded.pin_on_open).toBe(true);

    const p1 = bridge.savePickerView("icons");
    const p2 = bridge.savePickerView("glyphs");
    const p3 = bridge.savePinOnOpen(false);
    await tick();

    // Chỉ lệnh save đầu tiên được phát; các lệnh sau chờ trong hàng đợi.
    expect(hoisted.saves).toHaveLength(1);
    expect(hoisted.saves[0]?.settings.last_picker_view).toBe("icons");

    hoisted.saves[0]?.gate.resolve(null);
    await tick();
    expect(hoisted.saves).toHaveLength(2);
    expect(hoisted.saves[1]?.settings.last_picker_view).toBe("glyphs");

    hoisted.saves[1]?.gate.resolve(null);
    await tick();
    expect(hoisted.saves).toHaveLength(3);
    // Patch pin cộng dồn trên lựa chọn picker mới nhất, không snapshot cũ.
    expect(hoisted.saves[2]?.settings.pin_on_open).toBe(false);
    expect(hoisted.saves[2]?.settings.last_picker_view).toBe("glyphs");

    hoisted.saves[2]?.gate.resolve(null);
    await Promise.all([p1, p2, p3]);

    const final = await bridge.getSettings();
    expect(final.last_picker_view).toBe("glyphs");
    expect(final.pin_on_open).toBe(false);
    // Field lạ từ bản settings gốc sống sót qua mọi lần ghi phía TS.
    expect((final as unknown as Record<string, unknown>).future_field).toBe("keep-me");
    expect(hoisted.saves.every((s) => s.settings.future_field === "keep-me")).toBe(true);
  });

  it("recordPdfProgress stamps an epoch timestamp before persisting the LRU entry", async () => {
    const bridge = await import("../src/settings-bridge");
    await bridge.getSettings();
    vi.spyOn(Date, "now").mockReturnValue(1730000000123);
    bridge.recordPdfProgress({
      path: "C:/docs/read.pdf",
      page: 9,
      scroll_ratio: 0.5,
      page_ratio: 0.6,
      page_x_ratio: 0.5,
      zoom: 1.4,
    });
    await tick();
    expect(hoisted.saves[0]?.settings.last_pdf).toMatchObject({
      path: "C:/docs/read.pdf",
      at: 1730000000123,
      page_ratio: 0.6,
    });
    expect((hoisted.saves[0]?.settings.pdf_progress as Record<string, { at: number }>)
      ["C:/docs/read.pdf"]?.at).toBe(1730000000123);
  });

  it("lệnh save lỗi không làm kẹt hàng đợi của lệnh sau", async () => {
    const bridge = await import("../src/settings-bridge");
    await bridge.getSettings();
    const p1 = bridge.savePinOnOpen(false).catch(() => "failed");
    const p2 = bridge.savePickerView("icons");
    await tick();
    expect(hoisted.saves).toHaveLength(1);
    hoisted.saves[0]?.gate.reject(new Error("disk busy"));
    await tick();
    expect(hoisted.saves).toHaveLength(2);
    hoisted.saves[1]?.gate.resolve(null);
    await Promise.all([p1, p2]);
    const final = await bridge.getSettings();
    expect(final.pin_on_open).toBe(false); // cache vẫn giữ patch đã thử ghi
    expect(final.last_picker_view).toBe("icons");
  });
});
