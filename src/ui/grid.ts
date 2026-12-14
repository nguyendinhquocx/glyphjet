// ui/grid.ts — render glyph cells. Emoji/symbol dùng square grid; kaomoji dùng
// 3-column text grid để chuỗi dài không phá layout hoặc tạo horizontal scroll.
// Browse dùng phân trang THAY trang (SPEC Task 5): tối đa 120 ô mỗi lần render,
// không append — ngân sách DOM luôn bị chặn kể cả group 1.538 ô.

import type { IconItem } from "../types";

export type GridPickHandler = (item: IconItem, cell: HTMLButtonElement) => void;

export const BROWSE_PAGE_SIZE = 120;

export interface PageSlice<T> {
  items: T[];
  /** Clamped 0-based page actually rendered. */
  page: number;
  pageCount: number;
  /** Global index of items[0] within the full list. */
  start: number;
}

export function paginateItems<T>(items: T[], page: number, pageSize = BROWSE_PAGE_SIZE): PageSlice<T> {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const clamped = Math.min(Math.max(0, page), pageCount - 1);
  const start = clamped * pageSize;
  return { items: items.slice(start, start + pageSize), page: clamped, pageCount, start };
}

/** Local index on a destination page preserving row/column, clamped to the
 * destination page's last row (same column when present, else its last cell). */
export function pageColumnTarget(destCount: number, columns: number, localIndex: number): number {
  if (destCount <= 0) return 0;
  if (localIndex < destCount) return localIndex;
  const cols = Math.max(1, columns);
  const col = localIndex % cols;
  const lastRowStart = Math.floor((destCount - 1) / cols) * cols;
  const candidate = lastRowStart + col;
  return candidate < destCount ? candidate : destCount - 1;
}

// ---- browse page-change bus (keyboard-navigation -> main) ----
export type BrowsePageRequest = (page: number, focusGlobalIndex: number) => void;
let browsePageHandler: BrowsePageRequest | null = null;

export function setBrowsePageHandler(handler: BrowsePageRequest): void {
  browsePageHandler = handler;
}

export function requestBrowsePage(page: number, focusGlobalIndex: number): boolean {
  if (!browsePageHandler) return false;
  browsePageHandler(page, focusGlobalIndex);
  return true;
}

// ---- icon page-change bus (keyboard-navigation -> main, Icons view) ----
let iconPageHandler: BrowsePageRequest | null = null;

export function setIconPageHandler(handler: BrowsePageRequest): void {
  iconPageHandler = handler;
}

export function requestIconPage(page: number, focusGlobalIndex: number): boolean {
  if (!iconPageHandler) return false;
  iconPageHandler(page, focusGlobalIndex);
  return true;
}

export function renderGrid(items: IconItem[], onPick: GridPickHandler): HTMLElement {
  const grid = document.createElement("div");
  const isKaomojiGrid = items.length > 0 && items.every((item) => item.y === "kaomoji");
  grid.className = "i-grid" + (isKaomojiGrid ? " i-grid-kaomoji" : "");

  for (const [index, item] of items.entries()) {
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "i-cell";
    cell.dataset.navZone = "grid";
    cell.dataset.navIndex = String(index);
    cell.title = item.n || item.t;
    cell.setAttribute("aria-label", item.n || item.t);

    if (item.y === "kaomoji") {
      cell.classList.add("i-cell-kaomoji", kaomojiLengthClass(item.t));
    } else if (item.y === "symbol") {
      cell.classList.add("i-cell-symbol");
    }

    cell.textContent = item.t;
    cell.addEventListener("click", () => onPick(item, cell));
    grid.appendChild(cell);
  }
  return grid;
}

/** Browse-only paged grid: one page of cells; pager (Prev/Page x/y/Next)
 * renders into the tab-bar header slot when present. Only when >1 page. */
export function renderPagedGrid(
  items: IconItem[],
  page: number,
  onPick: GridPickHandler,
  onPage: BrowsePageRequest
): HTMLElement {
  const slice = paginateItems(items, page);
  const wrap = document.createElement("div");
  wrap.className = "i-paged-browse";
  wrap.dataset.browsePaged = "true";
  wrap.dataset.page = String(slice.page);
  wrap.dataset.pageCount = String(slice.pageCount);
  wrap.dataset.totalItems = String(items.length);

  const grid = renderGrid(slice.items, onPick);
  grid.querySelectorAll<HTMLButtonElement>(".i-cell").forEach((cell, localIndex) => {
    cell.dataset.globalIndex = String(slice.start + localIndex);
  });
  wrap.appendChild(grid);

  const slot = document.getElementById("browse-pager-slot");
  if (slice.pageCount > 1) {
    const pager = document.createElement("div");
    pager.className = "i-pager";

    const prev = document.createElement("button");
    prev.type = "button";
    prev.className = "i-pager-btn";
    prev.dataset.pager = "prev";
    prev.textContent = "Prev";
    prev.setAttribute("aria-label", "Previous page");
    prev.disabled = slice.page === 0;
    prev.addEventListener("click", () => {
      onPage(slice.page - 1, slice.start - 1);
    });

    const label = document.createElement("span");
    label.className = "i-pager-label";
    label.textContent = `Page ${slice.page + 1}/${slice.pageCount}`;

    const next = document.createElement("button");
    next.type = "button";
    next.className = "i-pager-btn";
    next.dataset.pager = "next";
    next.textContent = "Next";
    next.setAttribute("aria-label", "Next page");
    next.disabled = slice.page >= slice.pageCount - 1;
    next.addEventListener("click", () => {
      onPage(slice.page + 1, Math.min(slice.start + BROWSE_PAGE_SIZE, items.length - 1));
    });

    pager.append(prev, label, next);
    // Replace, never append: re-renders (tab/page switches) must not stack
    // duplicate pagers in the persistent header slot (UAT bug 2026-12-14).
    if (slot) slot.replaceChildren(pager);
    else wrap.appendChild(pager);
  } else if (slot) {
    slot.replaceChildren();
  }

  return wrap;
}

function kaomojiLengthClass(text: string): string {
  const length = Array.from(text).length;
  if (length > 28) return "i-cell-kaomoji-long";
  if (length > 18) return "i-cell-kaomoji-medium";
  return "i-cell-kaomoji-short";
}
