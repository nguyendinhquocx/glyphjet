// keyboard-navigation.ts — arrow-key movement across search, controls, and glyphs.
// Search input keeps native left/right caret behavior; only Up/Down leave it.

import { getState } from "./state";
import { BROWSE_PAGE_SIZE, pageColumnTarget, requestBrowsePage, requestIconPage } from "./ui/grid";
import { focusSelectedViewButton } from "./ui/view-bar";
import type { AppView } from "./types";

type NavZone = "filter" | "tab" | "chip" | "grid" | "viewbar" | "iconfilter" | "timer";

export function installKeyboardNavigation(onViewChange: (view: AppView) => void): void {
  document.addEventListener("keydown", (event) => handleKeydown(event, onViewChange));
}

function handleKeydown(event: KeyboardEvent, onViewChange: (view: AppView) => void): void {
  if (event.altKey || event.ctrlKey || event.metaKey) return;

  const target = event.target;
  if (!(target instanceof HTMLElement)) return;

  // Do not intercept left/right in the text field: they must always move the
  // caret. Down moves to the first relevant navigation layer instead.
  if (target instanceof HTMLInputElement && target.matches(".i-search-input")) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusBelowSearch();
    } else if (event.key === "ArrowUp") {
      // Đợt 2: chiều dọc search <-> thanh view (áp cả hai picker).
      event.preventDefault();
      focusSelectedViewButton();
    } else if (event.key === "Enter" && !event.isComposing) {
      // Task 3: Enter in the search box copies the first visible result.
      event.preventDefault();
      if (!event.repeat) {
        document.querySelector<HTMLButtonElement>("#content .i-cell")?.click();
      }
    }
    return;
  }

  const zone = navZoneOf(target);
  if (!zone) return;

  if (zone === "grid" && event.key === "Enter") {
    event.preventDefault();
    if (!event.repeat) (target as HTMLButtonElement).click();
    return;
  }

  switch (zone) {
    case "filter":
      navigateFilter(target, event);
      break;
    case "tab":
      navigateTab(target, event);
      break;
    case "chip":
      navigateChip(target, event);
      break;
    case "grid":
      navigateGrid(target as HTMLButtonElement, event);
      break;
    case "viewbar":
      navigateViewbar(target, event, onViewChange);
      break;
    case "iconfilter":
      navigateIconFilter(target, event);
      break;
    case "timer":
      navigateTimerZone(target, event);
      break;
  }
}

function navigateViewbar(
  current: HTMLElement,
  event: KeyboardEvent,
  onViewChange: (view: AppView) => void
): void {
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    // Mũi tên đổi view liền kề, clamp không wrap, rồi giữ focus trên view mới.
    event.preventDefault();
    const siblings = Array.from(document.querySelectorAll<HTMLElement>("[data-nav-zone='viewbar']"));
    const index = siblings.indexOf(current);
    if (index < 0) return;
    const next = Math.max(0, Math.min(siblings.length - 1, index + (event.key === "ArrowRight" ? 1 : -1)));
    if (next === index) return;

    const nextView = siblings[next]!.dataset.view;
    if (nextView !== "code" && nextView !== "pdf" && nextView !== "timer" && nextView !== "icons" && nextView !== "glyphs") return;
    onViewChange(nextView);
    window.requestAnimationFrame(() => {
      const replacement = document.querySelector<HTMLElement>(
        `[data-nav-zone='viewbar'][data-nav-index='${next}']`
      );
      if (replacement) focus(replacement);
    });
  } else if (event.key === "ArrowDown") {
    // PDF: xuống control đầu trong chrome; Timer: nút chạy/dừng; picker: search.
    event.preventDefault();
    if (current.dataset.view === "code") {
      const hasDoc = document.querySelector<HTMLElement>(".i-code-root")?.dataset.codeHasDoc === "true";
      const candidates = Array.from(document.querySelectorAll<HTMLElement>(".i-code-preview, .i-code-pre, .i-code-editor"));
      const reader = hasDoc ? (candidates.find((el) => !el.hidden && el.closest("[hidden]") === null) ?? null) : null;
      (reader ?? document.querySelector<HTMLElement>(".i-code-path"))?.focus({ preventScroll: true });
      return;
    }
    if (current.dataset.view === "pdf") {
      const pdfControl = document.querySelector<HTMLElement>(
        ".i-pdf-bar button:not(:disabled), .i-pdf-empty button"
      );
      if (pdfControl) focus(pdfControl);
      return;
    }
    const timerBtn = document.querySelector<HTMLElement>(".i-timer-btn");
    if (timerBtn) focus(timerBtn);
    else focusSearchInput();
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
  }
}

function navigateIconFilter(current: HTMLElement, event: KeyboardEvent): void {
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    activateHorizontalSibling(current, "iconfilter", event.key === "ArrowRight" ? 1 : -1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    focusSearchInput();
  } else if (event.key === "ArrowDown") {
    event.preventDefault();
    focusFirstGridCell();
  }
}

function navigateTimerZone(current: HTMLElement, event: KeyboardEvent): void {
  const zone = current.dataset.timerZone;
  if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && zone === "pin") {
    // Segmented pin: mũi tên chuyển focus giữa on/off (không đặt giá trị).
    event.preventDefault();
    const pins = Array.from(document.querySelectorAll<HTMLElement>("[data-timer-zone='pin']"));
    const index = pins.indexOf(current);
    const next = Math.max(0, Math.min(pins.length - 1, index + (event.key === "ArrowRight" ? 1 : -1)));
    if (next !== index) focus(pins[next]!);
    return;
  }
  // Thứ tự dọc: thanh view -> nút chạy/dừng -> toggle pin (Tab đi cùng thứ tự này).
  if (event.key === "ArrowDown") {
    event.preventDefault();
    if (zone === "run") {
      const pin =
        document.querySelector<HTMLElement>("[data-timer-zone='pin'].i-segmented-btn-active") ??
        document.querySelector<HTMLElement>("[data-timer-zone='pin']");
      if (pin) focus(pin);
    }
    // Ở pin: hint bên dưới không focusable nên xuống tiếp không có đích
    // — clamp tại pin thay vì nhảy ngược lên thanh view.
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    if (zone === "pin") {
      const run = document.querySelector<HTMLElement>("[data-timer-zone='run']");
      if (run) focus(run);
    } else if (zone === "run") {
      focusSelectedViewButton();
    }
  }
}

function navigateFilter(current: HTMLElement, event: KeyboardEvent): void {
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    activateHorizontalSibling(current, "filter", event.key === "ArrowRight" ? 1 : -1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    focusSearchInput();
  } else if (event.key === "ArrowDown") {
    event.preventDefault();
    focusFirstGridCell();
  }
}

function navigateTab(current: HTMLElement, event: KeyboardEvent): void {
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    activateHorizontalSibling(current, "tab", event.key === "ArrowRight" ? 1 : -1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    focusSearchInput();
  } else if (event.key === "ArrowDown") {
    event.preventDefault();
    focusActiveChipOrFirstGrid();
  }
}

function navigateChip(current: HTMLElement, event: KeyboardEvent): void {
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    activateHorizontalSibling(current, "chip", event.key === "ArrowRight" ? 1 : -1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    focusActive("tab");
  } else if (event.key === "ArrowDown") {
    event.preventDefault();
    focusFirstGridCell();
  }
}

function navigateGrid(current: HTMLButtonElement, event: KeyboardEvent): void {
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(event.key)) {
    return;
  }
  event.preventDefault();

  const grid = current.closest<HTMLElement>(".i-grid");
  if (!grid) return;
  const cells = Array.from(grid.querySelectorAll<HTMLButtonElement>(".i-cell"));
  const index = cells.indexOf(current);
  if (index < 0 || cells.length === 0) return;

  // Pagination (Task 5 browse + đợt 2 Icons): crossing a page edge swaps
  // the page and lands on the corresponding cell. Glyph search sections
  // keep the multi-grid behavior.
  const browsePaged = grid.closest<HTMLElement>("[data-browse-paged]");
  const iconPaged = grid.closest<HTMLElement>("[data-icon-paged]");
  const paged = browsePaged ?? iconPaged;
  const requestPage = iconPaged ? requestIconPage : requestBrowsePage;
  const page = paged ? Number(paged.dataset.page ?? "0") : 0;
  const totalItems = paged ? Number(paged.dataset.totalItems ?? "0") : 0;

  if (event.key === "Home") {
    if (paged && totalItems > 0) requestPage(0, 0);
    else focus(cells[0]);
    return;
  }
  if (event.key === "End") {
    if (paged && totalItems > 0) {
      requestPage(Math.ceil(totalItems / BROWSE_PAGE_SIZE) - 1, totalItems - 1);
    } else {
      focus(cells[cells.length - 1]);
    }
    return;
  }
  const globalIndex = page * BROWSE_PAGE_SIZE + index;
  const columns = gridColumnCount(cells);

  if (event.key === "PageDown" || event.key === "PageUp") {
    if (!paged) return;
    const destPage = page + (event.key === "PageDown" ? 1 : -1);
    const destStart = destPage * BROWSE_PAGE_SIZE;
    if (destPage < 0 || destStart >= totalItems) return;
    const destCount = Math.min(BROWSE_PAGE_SIZE, totalItems - destStart);
    const local = pageColumnTarget(destCount, columns, index);
    requestPage(destPage, destStart + local);
    return;
  }

  if (event.key === "ArrowLeft" && index > 0) {
    focus(cells[index - 1]);
    return;
  }
  if (event.key === "ArrowLeft" && paged && globalIndex > 0) {
    requestPage(page - 1, globalIndex - 1);
    return;
  }
  if (event.key === "ArrowRight" && index < cells.length - 1) {
    focus(cells[index + 1]);
    return;
  }
  if (event.key === "ArrowRight" && paged && globalIndex + 1 < totalItems) {
    requestPage(page + 1, globalIndex + 1);
    return;
  }
  if (event.key === "ArrowDown") {
    const next = index + columns;
    if (next < cells.length) {
      focus(cells[next]);
    } else if (paged) {
      const target = globalIndex + columns;
      if (target < totalItems) requestPage(page + 1, target);
    } else {
      focusFirstCellInNextGrid(grid);
    }
    return;
  }
  if (event.key === "ArrowUp") {
    const previous = index - columns;
    if (previous >= 0) {
      focus(cells[previous]);
    } else if (paged && page > 0) {
      requestPage(page - 1, globalIndex - columns);
    } else if (iconPaged) {
      // Hàng đầu trang đầu của Icons: lên hàng lọc nguồn.
      focusActive("iconfilter");
    } else {
      focusLastCellInPreviousGridOrControls(grid);
    }
  }
}

function focusBelowSearch(): void {
  // Icons view: dưới ô search là hàng lọc nguồn.
  if (document.querySelector(".i-search-input[data-picker-view='icons']")) {
    focusActive("iconfilter");
    return;
  }
  if (getState().mode === "search") {
    focusActive("filter");
  } else {
    focusActive("tab");
  }
}

function focusActiveChipOrFirstGrid(): void {
  const chip = activeElement("chip");
  if (chip) focus(chip);
  else focusFirstGridCell();
}

function focusActive(zone: Exclude<NavZone, "grid" | "timer">): void {
  const element = activeElement(zone);
  if (element) focus(element);
}

function activeElement(zone: Exclude<NavZone, "grid" | "timer">): HTMLElement | null {
  const activeClass =
    zone === "filter" || zone === "iconfilter"
      ? ".i-filter-active"
      : zone === "tab"
        ? ".i-tab-active"
        : zone === "viewbar"
          ? ".i-view-btn-active"
          : ".i-chip-active";
  return document.querySelector<HTMLElement>(`${activeClass}[data-nav-zone="${zone}"]`)
    ?? document.querySelector<HTMLElement>(`[data-nav-zone="${zone}"]`);
}

function activateHorizontalSibling(current: HTMLElement, zone: Exclude<NavZone, "grid" | "timer">, delta: number): void {
  const siblings = Array.from(document.querySelectorAll<HTMLButtonElement>(`[data-nav-zone="${zone}"]`));
  const index = siblings.indexOf(current as HTMLButtonElement);
  if (index < 0 || siblings.length === 0) return;

  const nextIndex = Math.max(0, Math.min(siblings.length - 1, index + delta));
  if (nextIndex === index) return;

  // Selecting on arrow movement makes Down always enter the matching children.
  siblings[nextIndex].click();
  window.requestAnimationFrame(() => {
    const replacement = document.querySelector<HTMLElement>(
      `[data-nav-zone="${zone}"][data-nav-index="${nextIndex}"]`
    );
    if (replacement) focus(replacement);
  });
}

function focusFirstGridCell(): void {
  const first = document.querySelector<HTMLButtonElement>("#content .i-cell");
  if (first) focus(first);
}

function focusFirstCellInNextGrid(currentGrid: HTMLElement): void {
  const grids = Array.from(document.querySelectorAll<HTMLElement>("#content .i-grid"));
  const index = grids.indexOf(currentGrid);
  const next = index >= 0 ? grids[index + 1] : undefined;
  const first = next?.querySelector<HTMLButtonElement>(".i-cell");
  if (first) focus(first);
}

function focusLastCellInPreviousGridOrControls(currentGrid: HTMLElement): void {
  const grids = Array.from(document.querySelectorAll<HTMLElement>("#content .i-grid"));
  const index = grids.indexOf(currentGrid);
  const previous = index > 0 ? grids[index - 1] : undefined;
  const cells = previous
    ? Array.from(previous.querySelectorAll<HTMLButtonElement>(".i-cell"))
    : [];

  if (cells.length > 0) {
    focus(cells[cells.length - 1]);
  } else if (getState().mode === "search") {
    focusActive("filter");
  } else {
    focusActive("chip");
  }
}

function gridColumnCount(cells: HTMLButtonElement[]): number {
  if (cells.length <= 1) return 1;
  const firstRowTop = cells[0].offsetTop;
  const nextRowStart = cells.findIndex((cell) => cell.offsetTop !== firstRowTop);
  return nextRowStart > 0 ? nextRowStart : cells.length;
}

function navZoneOf(element: HTMLElement): NavZone | null {
  const zone = element.closest<HTMLElement>("[data-nav-zone]")?.dataset.navZone;
  return zone === "filter" ||
    zone === "tab" ||
    zone === "chip" ||
    zone === "grid" ||
    zone === "viewbar" ||
    zone === "iconfilter" ||
    zone === "timer"
    ? zone
    : null;
}

function focus(element: HTMLElement): void {
  element.focus({ preventScroll: true });
  element.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function focusSearchInput(): void {
  const input = document.querySelector<HTMLInputElement>(".i-search-input");
  if (input) focus(input);
}
