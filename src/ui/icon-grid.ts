// ui/icon-grid.ts — Icons view: ô search riêng + lọc nguồn + lưới ảnh.
//
// Lưới render <img loading="lazy"> + tên (cấm inline SVG hàng loạt), phân
// trang THAY trang ≤120 ô như browse đợt 1: pager Prev/Page x/y/Next nằm
// ở cuối hàng lọc nguồn (#icons-pager-slot), replace-not-append.

import {
  assetUrlFor,
  stableIconId,
  type IconEntry,
  type IconSourceFilter,
} from "../icon-catalog";
import { BROWSE_PAGE_SIZE, paginateItems, type BrowsePageRequest } from "./grid";

export type IconPickHandler = (entry: IconEntry, cell: HTMLButtonElement) => void;

const SOURCE_FILTERS: { id: IconSourceFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "tabler", label: "Tabler" },
  { id: "material", label: "Material" },
];

export function renderIconsChrome(options: {
  query: string;
  source: IconSourceFilter;
  onQuery: (query: string) => void;
  onSourceChange: (source: IconSourceFilter) => void;
}): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "i-search-bar";

  const input = document.createElement("input");
  input.className = "i-search-input";
  input.type = "text";
  input.value = options.query;
  input.dataset.navZone = "search";
  input.dataset.pickerView = "icons";
  input.setAttribute("aria-label", "Search icons");
  input.autocomplete = "off";
  input.spellcheck = false;
  input.addEventListener("input", () => options.onQuery(input.value));
  wrap.appendChild(input);

  const row = document.createElement("div");
  row.className = "i-filter-row i-icon-filter-row";
  row.setAttribute("aria-label", "Icon source");
  for (const [index, item] of SOURCE_FILTERS.entries()) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "i-filter" + (item.id === options.source ? " i-filter-active" : "");
    chip.dataset.navZone = "iconfilter";
    chip.dataset.navIndex = String(index);
    chip.dataset.source = item.id;
    chip.textContent = item.label;
    chip.setAttribute("aria-pressed", String(item.id === options.source));
    chip.addEventListener("click", () => options.onSourceChange(item.id));
    row.appendChild(chip);
  }
  const slot = document.createElement("span");
  slot.id = "icons-pager-slot";
  slot.className = "i-pager-slot";
  row.appendChild(slot);
  wrap.appendChild(row);
  return wrap;
}

/** Đổi selected của lọc nguồn tại chỗ (giữ focus trên nút vừa bấm). */
export function markIconSourceSelected(source: IconSourceFilter): void {
  document.querySelectorAll<HTMLButtonElement>("[data-nav-zone='iconfilter']").forEach((chip) => {
    const selected = chip.dataset.source === source;
    chip.classList.toggle("i-filter-active", selected);
    chip.setAttribute("aria-pressed", String(selected));
  });
}

export function renderIconGridPaged(
  entries: IconEntry[],
  page: number,
  onPick: IconPickHandler,
  onPage: BrowsePageRequest
): HTMLElement {
  const slice = paginateItems(entries, page, BROWSE_PAGE_SIZE);
  const wrap = document.createElement("div");
  wrap.className = "i-icon-paged";
  wrap.dataset.iconPaged = "true";
  wrap.dataset.page = String(slice.page);
  wrap.dataset.pageCount = String(slice.pageCount);
  wrap.dataset.totalItems = String(entries.length);

  const grid = document.createElement("div");
  grid.className = "i-grid i-grid-icons";
  for (const [localIndex, entry] of slice.items.entries()) {
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "i-cell i-icon-cell";
    cell.dataset.navZone = "grid";
    cell.dataset.navIndex = String(localIndex);
    cell.dataset.globalIndex = String(slice.start + localIndex);
    cell.dataset.stableId = stableIconId(entry);
    const stable = stableIconId(entry);
    cell.title = stable;
    cell.setAttribute("aria-label", `${entry.localId} (${entry.catalogId})`);

    const img = document.createElement("img");
    img.className = "i-icon-img";
    img.src = assetUrlFor(entry, entry.defaultVariantId);
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    img.draggable = false;
    cell.appendChild(img);

    const name = document.createElement("span");
    name.className = "i-icon-name";
    name.textContent = entry.localId;
    cell.appendChild(name);

    cell.addEventListener("click", () => onPick(entry, cell));
    grid.appendChild(cell);
  }
  wrap.appendChild(grid);

  const slot = document.getElementById("icons-pager-slot");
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
    prev.addEventListener("click", () => onPage(slice.page - 1, slice.start - 1));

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
    next.addEventListener("click", () =>
      onPage(slice.page + 1, Math.min(slice.start + BROWSE_PAGE_SIZE, entries.length - 1))
    );
    pager.append(prev, label, next);
    // Replace, never append (bài học pager browse đợt 1).
    if (slot) slot.replaceChildren(pager);
    else wrap.appendChild(pager);
  } else if (slot) {
    slot.replaceChildren();
  }
  return wrap;
}
