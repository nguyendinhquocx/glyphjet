// @vitest-environment jsdom
// tests/pagination.test.ts — Task 5: phân trang thay trang (≤120/render).
// Chạy: pnpm test
// DOM thật được đo ở lượt chụp app (số node trong #content với group kaomoji
// 1.538 ô); file này khoá phần logic thuần quyết định trang/cột.

import { describe, expect, it } from "vitest";
import { BROWSE_PAGE_SIZE, pageColumnTarget, paginateItems, renderPagedGrid } from "../src/ui/grid";
import { getItemsInGroup } from "../src/taxonomy";

describe("paginateItems", () => {
  it("largest group (kaomoji animals-nature, 1538) renders 120 max, 13 pages", () => {
    const items = getItemsInGroup("kaomoji", "animals-nature");
    expect(items).toHaveLength(1538);
    const first = paginateItems(items, 0);
    expect(first.pageCount).toBe(13);
    expect(first.items).toHaveLength(BROWSE_PAGE_SIZE);
    expect(first.items[0]?.t).toBe(items[0]?.t);
    const last = paginateItems(items, 12);
    expect(last.items).toHaveLength(1538 - 12 * BROWSE_PAGE_SIZE);
    expect(last.items[last.items.length - 1]?.t).toBe(items[1537]?.t);
  });

  it("clamps page into range and handles empty/small lists", () => {
    expect(paginateItems([1, 2, 3], 99)).toMatchObject({ page: 0, pageCount: 1, start: 0 });
    expect(paginateItems([], 5)).toMatchObject({ page: 0, pageCount: 1, items: [] });
    expect(paginateItems(Array.from({ length: 120 }, (_, i) => i), 1)).toMatchObject({
      page: 0,
      pageCount: 1,
    });
    expect(paginateItems(Array.from({ length: 121 }, (_, i) => i), 1)).toMatchObject({
      page: 1,
      pageCount: 2,
      start: 120,
    });
  });
});

describe("pager slot (header, replace-not-append)", () => {
  const many = getItemsInGroup("emoji", "smileys");
  const few = many.slice(0, 5);

  it("re-rendering keeps exactly one pager in the slot with Page label", () => {
    document.body.innerHTML = '<span id="browse-pager-slot"></span>';
    const slot = document.getElementById("browse-pager-slot")!;
    const noop = () => {};
    renderPagedGrid(many, 0, noop, noop);
    renderPagedGrid(many, 1, noop, noop);
    renderPagedGrid(many, 0, noop, noop);
    expect(slot.querySelectorAll(".i-pager")).toHaveLength(1);
    expect(slot.textContent).toContain("Page 1/");
    expect(slot.textContent).not.toContain("Trang");
  });

  it("single-page render clears a stale pager from the slot", () => {
    document.body.innerHTML = '<span id="browse-pager-slot"></span>';
    const slot = document.getElementById("browse-pager-slot")!;
    const noop = () => {};
    renderPagedGrid(many, 0, noop, noop);
    expect(slot.querySelectorAll(".i-pager")).toHaveLength(1);
    renderPagedGrid(few, 0, noop, noop);
    expect(slot.querySelectorAll(".i-pager")).toHaveLength(0);
  });
});

describe("pageColumnTarget (PageUp/PageDown keep column)", () => {
  it("keeps the same local index when the destination page is full", () => {
    expect(pageColumnTarget(120, 10, 37)).toBe(37);
    expect(pageColumnTarget(120, 3, 119)).toBe(119);
  });

  it("clamps to the last row of a short destination page, same column", () => {
    // 25 items, 10 cols: rows are 0-9, 10-19, 20-24. Local 37 (row 3, col 7)
    // clamps to row 2 col 7 = 27... 27 >= 25 so falls back to last cell 24? No:
    // last row start = 20, col 7 -> 27 which is >= destCount, so last cell.
    expect(pageColumnTarget(25, 10, 37)).toBe(24);
    // Local 25 (row 2, col 5) -> last row start 20 + 5 = 25 >= 25 -> last cell.
    // (Rows beyond a short page's last row clamp by construction.)
    expect(pageColumnTarget(25, 10, 25)).toBe(24);
    // Local on row 2 col 3 exists as-is.
    expect(pageColumnTarget(25, 10, 23)).toBe(23);
    // 3-col kaomoji, last page 98 items: local 119 (row 39 col 2) -> row 32 col 2 = 98? 32*3+2=98 >=98 -> 97.
    expect(pageColumnTarget(98, 3, 119)).toBe(97);
    expect(pageColumnTarget(98, 3, 95)).toBe(95);
  });

  it("handles degenerate counts", () => {
    expect(pageColumnTarget(0, 10, 5)).toBe(0);
    expect(pageColumnTarget(1, 10, 50)).toBe(0);
  });
});
