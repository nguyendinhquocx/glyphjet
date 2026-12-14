// ui/search-results.ts — All search được group theo type thay vì trộn glyph
// vào một grid. Thứ tự khoá cứng (SPEC Task 3): engine trả danh sách đã sort
// đầy đủ theo tuple -> group theo section giữ nguyên thứ tự đó -> cap
// 36/section sau cùng. Cấm cắt candidate/global trước sort hay trước group.

import type { IconItem, IconType } from "../types";
import { renderGrid, type GridPickHandler } from "./grid";

const TYPE_ORDER: IconType[] = ["emoji", "symbol", "kaomoji"];
const TYPE_LABEL: Record<IconType, string> = {
  emoji: "Emoji",
  symbol: "Symbols",
  kaomoji: "Kaomoji",
};

/** Max cells rendered per section, applied AFTER grouping (never globally). */
export const SEARCH_SECTION_CAP = 36;

export interface SearchSection {
  type: IconType;
  items: IconItem[];
}

/** Pure grouping used by both render and tests: preserves the engine's sorted
 * order inside each section, sections in TYPE_ORDER, cap last. */
export function groupSearchResults(
  items: IconItem[],
  filter: IconType | "all"
): SearchSection[] {
  const types = filter === "all" ? TYPE_ORDER : [filter];
  const sections: SearchSection[] = [];
  for (const type of types) {
    const matches = items.filter((item) => item.y === type).slice(0, SEARCH_SECTION_CAP);
    if (matches.length > 0) sections.push({ type, items: matches });
  }
  return sections;
}

/** First cell a user sees (and Enter copies): first item of the first section. */
export function firstVisibleResult<T>(sections: Array<{ items: T[] }>): T | undefined {
  return sections[0]?.items[0];
}

export function renderSearchResults(
  items: IconItem[],
  filter: IconType | "all",
  onPick: GridPickHandler
): HTMLElement {
  const root = document.createElement("div");
  root.className = "i-search-results";

  for (const section of groupSearchResults(items, filter)) {
    const wrapper = document.createElement("section");
    wrapper.className = "i-search-section";

    if (filter === "all") {
      const heading = document.createElement("h2");
      heading.className = "i-search-section-title";
      heading.textContent = TYPE_LABEL[section.type];
      wrapper.appendChild(heading);
    }

    wrapper.appendChild(renderGrid(section.items, onPick));
    root.appendChild(wrapper);
  }

  return root;
}
