// tests/search-results.test.ts — Task 3: sort đầy đủ -> group -> cap 36/section.
// Chạy: pnpm test

import { beforeAll, describe, expect, it } from "vitest";
import { initSearch, search, type SearchItem } from "../src/search";
import {
  SEARCH_SECTION_CAP,
  firstVisibleResult,
  groupSearchResults,
} from "../src/ui/search-results";
import data from "../src/data.json";
import type { IconItem } from "../src/types";

function fake(y: IconItem["y"], i: number): IconItem {
  return { t: `${y}-${i}`, y, c: "cat", s: "", n: `${y} ${i}`, g: `${y} ${i}` };
}

describe("groupSearchResults (pure)", () => {
  it("caps 36 per section AFTER grouping — no global cut", () => {
    // 100 emoji first, then 50 kaomoji: a global cut at 108 would drop most
    // kaomoji; per-section cap keeps all 36 kaomoji.
    const items = [
      ...Array.from({ length: 100 }, (_, i) => fake("emoji", i)),
      ...Array.from({ length: 50 }, (_, i) => fake("kaomoji", i)),
    ];
    const sections = groupSearchResults(items, "all");
    expect(sections.map((s) => s.type)).toEqual(["emoji", "kaomoji"]);
    expect(sections[0]?.items).toHaveLength(SEARCH_SECTION_CAP);
    expect(sections[1]?.items).toHaveLength(SEARCH_SECTION_CAP);
    expect(sections[1]?.items[0]?.t).toBe("kaomoji-0");
    expect(sections[1]?.items[35]?.t).toBe("kaomoji-35");
  });

  it("preserves sorted order within section and respects type filter", () => {
    const items = [fake("symbol", 2), fake("emoji", 1), fake("symbol", 1), fake("emoji", 0)];
    expect(groupSearchResults(items, "all").map((s) => s.items.map((i) => i.t))).toEqual([
      ["emoji-1", "emoji-0"],
      ["symbol-2", "symbol-1"],
    ]);
    expect(groupSearchResults(items, "symbol").map((s) => s.items.map((i) => i.t))).toEqual([
      ["symbol-2", "symbol-1"],
    ]);
  });

  it("firstVisibleResult is the first item of the first section", () => {
    const sections = groupSearchResults([fake("kaomoji", 0), fake("emoji", 0)], "all");
    expect(firstVisibleResult(sections)?.t).toBe("emoji-0");
    expect(firstVisibleResult([])).toBeUndefined();
  });
});

describe("engine -> group integration (real data)", () => {
  beforeAll(() => {
    initSearch(data);
  });

  it("full sorted list groups to <=36/section with order preserved", () => {
    const full = search("cat", { limit: Number.POSITIVE_INFINITY }) as unknown as IconItem[];
    expect(full.length).toBeGreaterThan(SEARCH_SECTION_CAP * 3);
    const sections = groupSearchResults(full, "all");
    for (const section of sections) {
      expect(section.items.length).toBeLessThanOrEqual(SEARCH_SECTION_CAP);
      const expected = (full.filter((i) => i.y === section.type) as SearchItem[])
        .slice(0, SEARCH_SECTION_CAP)
        .map((i) => i.t);
      expect(section.items.map((i) => i.t)).toEqual(expected);
    }
    // Enter-copy target = first visible cell contents.
    expect(firstVisibleResult(sections)?.t).toBe(sections[0]?.items[0]?.t);
  });
});
