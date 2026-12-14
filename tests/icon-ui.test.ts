// @vitest-environment jsdom
// tests/icon-ui.test.ts — Task 7/9 phần DOM: lưới Icons (img lazy + tên,
// pager slot không nhân đôi), thanh view (nhãn Timer), segmented pin.

import { beforeEach, describe, expect, it } from "vitest";
import type { IconEntry } from "../src/icon-catalog";
import { renderIconGridPaged } from "../src/ui/icon-grid";
import { renderTimerView, updateTimerView } from "../src/ui/timer-view";
import { renderViewBar, updateTimerTabLabel } from "../src/ui/view-bar";

function entry(localId: string, catalogId: IconEntry["catalogId"]): IconEntry {
  return {
    catalogId,
    catalogVersion: catalogId === "tabler" ? "3.44.0" : "0.47.1",
    localId,
    searchText: localId,
    category: null,
    variantMask: catalogId === "tabler" ? 0b11 : 0b01,
    defaultVariantId: catalogId === "tabler" ? "outline" : "outlined",
  };
}

beforeEach(() => {
  document.body.innerHTML = '<div id="app"><span id="icons-pager-slot"></span></div>';
});

describe("renderIconGridPaged", () => {
  it("ô icon chứa img lazy + tên hiển thị, aria-label đầy đủ, global index đúng", () => {
    const many = Array.from({ length: 130 }, (_, i) => entry(`icon-${i}`, "tabler"));
    const grid = renderIconGridPaged(many, 1, () => {}, () => {});
    const cells = grid.querySelectorAll(".i-icon-cell");
    expect(cells).toHaveLength(10); // trang 2 của 130 item, thay trang
    const first = cells[0] as HTMLButtonElement;
    expect(first.dataset.globalIndex).toBe("120");
    expect(first.dataset.stableId).toBe("tabler/icon-120");
    expect(first.getAttribute("aria-label")).toBe("icon-120 (tabler)");
    const img = first.querySelector("img") as HTMLImageElement;
    expect(img.loading).toBe("lazy");
    expect(img.src).toContain("/icons/catalogs/tabler/3.44.0/icons/outline/icon-120.svg");
    expect(first.querySelector(".i-icon-name")?.textContent).toBe("icon-120");
    // Không inline SVG hàng loạt.
    expect(grid.querySelectorAll("svg")).toHaveLength(0);
  });

  it("pager vào slot đúng một cái kể cả render lại (replace-not-append)", () => {
    const many = Array.from({ length: 250 }, (_, i) => entry(`icon-${i}`, "tabler"));
    renderIconGridPaged(many, 0, () => {}, () => {});
    renderIconGridPaged(many, 1, () => {}, () => {});
    const slot = document.getElementById("icons-pager-slot")!;
    expect(slot.querySelectorAll(".i-pager")).toHaveLength(1);
    expect(slot.textContent).toContain("Page 2/3");
  });
});

describe("view bar + timer view", () => {
  it("nhãn Timer cập nhật giờ mà không đổi nút (updateTimerTabLabel)", () => {
    const bar = renderViewBar("timer", "Timer", () => {});
    document.body.appendChild(bar);
    expect(bar.querySelector('[data-view="timer"]')?.textContent).toBe("Timer");
    updateTimerTabLabel("Timer 01:23");
    expect(document.getElementById("view-btn-timer")?.textContent).toBe("Timer 01:23");
    expect(bar.querySelector('[data-view="icons"]')?.textContent).toBe("Icons");
  });

  it("timer view: số + nút hành động + segmented Open in Timer + hint; update tại chỗ giữ nút", () => {
    const { root } = renderTimerView({
      timeText: "00:00.00",
      actionLabel: "Start",
      pinOnOpen: true,
      onToggleRun: () => {},
      onPinChange: () => {},
    });
    document.body.appendChild(root);
    expect(root.querySelector(".i-timer-time")?.textContent).toBe("00:00.00");
    expect(root.querySelector(".i-timer-hint")?.textContent).toBe(
      "Space to run/pause · Delete to reset"
    );
    const pinButtons = root.querySelectorAll(".i-segmented-btn");
    expect(pinButtons).toHaveLength(2);
    expect(pinButtons[0]?.getAttribute("aria-pressed")).toBe("true");

    const actionBefore = root.querySelector(".i-timer-btn");
    updateTimerView({ timeText: "01:01.50", actionLabel: "Pause", pinOnOpen: false });
    // Cùng một nút (không re-render) để focus sống sót qua tick.
    expect(root.querySelector(".i-timer-btn")).toBe(actionBefore);
    expect(actionBefore?.textContent).toBe("Pause");
    expect(root.querySelector(".i-timer-time")?.textContent).toBe("01:01.50");
    expect(root.querySelectorAll(".i-segmented-btn")[1]?.getAttribute("aria-pressed")).toBe("true");
  });
});
