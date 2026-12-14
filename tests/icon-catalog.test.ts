// tests/icon-catalog.test.ts — Task 6/7/8 phần thuần + loader:
// parse compact tuples, build theo lát chỉ publish khi hoàn chỉnh,
// search qua engine production, transform copy SVG theo variant (D6).

import { afterEach, describe, expect, it } from "vitest";
import {
  assetUrlFor,
  buildIconCopyText,
  ensureIconCatalogLoaded,
  isIconIndexReady,
  parseCompactIndex,
  resetIconCatalogLoad,
  searchIconEntries,
  stripSvgHeaderComment,
  variantsOf,
  type IconEntry,
} from "../src/icon-catalog";

const TABLER_HOME: IconEntry = {
  catalogId: "tabler",
  catalogVersion: "3.44.0",
  localId: "home",
  searchText: "home house dashboard",
  category: "buildings",
  variantMask: 0b11,
  defaultVariantId: "outline",
};
const MATERIAL_HOME: IconEntry = {
  catalogId: "material-symbols",
  catalogVersion: "0.47.1",
  localId: "home",
  searchText: "home home",
  category: null,
  variantMask: 0b01,
  defaultVariantId: "outlined",
};

afterEach(() => {
  resetIconCatalogLoad();
});

describe("parseCompactIndex + variant helpers", () => {
  it("đọc đúng tuple [catalogId, version, localId, searchText, category, mask, default]", () => {
    const data = parseCompactIndex({
      schemaVersion: 1,
      catalogRevision: "abc123",
      items: [
        ["tabler", "3.44.0", "home", "home house", "buildings", 3, "outline"],
        ["material-symbols", "0.47.1", "home", "home home", null, 1, "outlined"],
      ],
    });
    expect(data.revision).toBe("abc123");
    expect(data.entries).toHaveLength(2);
    expect(data.entries[0]).toMatchObject({ localId: "home", category: "buildings" });
    expect(data.entries[1]?.category).toBeNull();
  });

  it("fail cứng khi defaultVariantId không nằm trong mask / trùng stable id", () => {
    expect(() =>
      parseCompactIndex({
        schemaVersion: 1,
        items: [["tabler", "3.44.0", "home", "home", null, 1, "filled"]],
      })
    ).toThrow(/not in variantMask/);
    expect(() =>
      parseCompactIndex({
        schemaVersion: 1,
        items: [
          ["tabler", "3.44.0", "home", "home", null, 1, "outline"],
          ["tabler", "3.44.0", "home", "home", null, 1, "outline"],
        ],
      })
    ).toThrow(/duplicate/);
  });

  it("variantsOf theo mask và assetUrl versioned khớp quy ước web", () => {
    expect(variantsOf(TABLER_HOME)).toEqual(["outline", "filled"]);
    expect(variantsOf(MATERIAL_HOME)).toEqual(["outlined"]);
    expect(assetUrlFor(TABLER_HOME, "outline")).toBe(
      "icons/catalogs/tabler/3.44.0/icons/outline/home.svg"
    );
    expect(assetUrlFor(MATERIAL_HOME, "outlined")).toBe(
      "icons/catalogs/material-symbols/0.47.1/icons/outlined/home.svg"
    );
  });
});

describe("buildIconCopyText (D6 + ma trận modal)", () => {
  const outlineRaw = `<!--\ntags: [home]\n-->\n<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" stroke-width="2"><path d="M0 0"/></svg>`;
  const filledRaw = `<!-- unicode: "eac1" -->\n<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="currentColor"><path d="M0 0"/></svg>`;
  const materialRaw = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 -960 960 960"><path d="M0 0"/></svg>`;

  it("strip header comment, giữ nguyên khi không có comment", () => {
    expect(stripSvgHeaderComment(outlineRaw).startsWith("<svg")).toBe(true);
    expect(stripSvgHeaderComment(materialRaw)).toBe(materialRaw);
  });

  it("Tabler outline copy từ lưới: strip + stroke-width=1 + size 32", () => {
    const out = buildIconCopyText(TABLER_HOME, "outline", outlineRaw);
    expect(out).toContain('stroke-width="1"');
    expect(out).toContain('width="32"');
    expect(out).toContain('height="32"');
    expect(out).not.toContain("<!--");
  });

  it("Tabler filled copy từ lưới: strip comment, giữ nguyên file còn lại", () => {
    const out = buildIconCopyText(TABLER_HOME, "filled", filledRaw);
    expect(out).toContain('width="24"');
    expect(out).not.toContain("stroke-width");
    expect(out).not.toContain("<!--");
  });

  it("Material copy từ lưới: nguyên file (không comment để strip)", () => {
    expect(buildIconCopyText(MATERIAL_HOME, "outlined", materialRaw)).toBe(materialRaw);
  });

  it("modal filled: Size áp width/height, không đụng stroke", () => {
    const raw = filledRaw.replace('fill="currentColor"', 'fill="currentColor" stroke-width="2"');
    const out = buildIconCopyText(TABLER_HOME, "filled", raw, { size: 40 });
    expect(out).toContain('width="40"');
    expect(out).toContain('stroke-width="2"');
  });

  it("modal outline: cả stroke lẫn size theo slider", () => {
    const out = buildIconCopyText(TABLER_HOME, "outline", outlineRaw, {
      strokeWidth: 2.5,
      size: 48,
    });
    expect(out).toContain('stroke-width="2.5"');
    expect(out).toContain('width="48"');
  });
});

describe("loader: fetch + build theo lát, chỉ publish khi hoàn chỉnh", () => {
  const compactDoc = {
    schemaVersion: 1,
    catalogRevision: "rev-1",
    items: [
      ["material-symbols", "0.47.1", "home", "home home", null, 1, "outlined"],
      ["tabler", "3.44.0", "home", "home house dashboard", "buildings", 3, "outline"],
      ["tabler", "3.44.0", "search", "search magnifying glass", "system", 1, "outline"],
    ],
  };

  it("trước khi build xong search trả [] (không publish nửa vời); xong thì tìm đúng nguồn", async () => {
    let releaseSlice!: () => void;
    const sliceGate = new Promise<void>((resolve) => {
      releaseSlice = resolve;
    });
    let sliceCalls = 0;
    const loadPromise = ensureIconCatalogLoaded({
      fetchFn: async () =>
        ({ ok: true, status: 200, json: async () => compactDoc }) as Response,
      scheduleSlice: async () => {
        sliceCalls += 1;
        await sliceGate;
      },
    });

    // Cho fetch + lát đầu chạy tới điểm chờ scheduler.
    await new Promise((r) => setTimeout(r, 0));
    expect(sliceCalls).toBeGreaterThan(0);
    expect(isIconIndexReady()).toBe(false);
    expect(searchIconEntries("home", "all")).toEqual([]);

    releaseSlice();
    const data = await loadPromise;
    expect(data.entries).toHaveLength(3);
    expect(isIconIndexReady()).toBe(true);

    const all = searchIconEntries("home", "all");
    expect(all.map((e) => `${e.catalogId}/${e.localId}`)).toContain("tabler/home");
    expect(all.map((e) => `${e.catalogId}/${e.localId}`)).toContain("material-symbols/home");
    expect(searchIconEntries("home", "tabler").every((e) => e.catalogId === "tabler")).toBe(true);
    expect(searchIconEntries("search", "all")[0]?.localId).toBe("search");
  });

  it("fetch lỗi -> promise reject và lần gọi sau thử lại được (không cache chết)", async () => {
    let attempts = 0;
    const flakyFetch = async (): Promise<Response> => {
      attempts += 1;
      if (attempts === 1) return { ok: false, status: 404, json: async () => ({}) } as Response;
      return { ok: true, status: 200, json: async () => compactDoc } as unknown as Response;
    };
    const immediate = async (): Promise<void> => undefined;
    await expect(
      ensureIconCatalogLoaded({ fetchFn: flakyFetch, scheduleSlice: immediate })
    ).rejects.toThrow(/404/);
    expect(isIconIndexReady()).toBe(false);
    const data = await ensureIconCatalogLoaded({ fetchFn: flakyFetch, scheduleSlice: immediate });
    expect(data.entries).toHaveLength(3);
    expect(attempts).toBe(2);
  });
});
