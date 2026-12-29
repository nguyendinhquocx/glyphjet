// ui/view-bar.ts — thanh chuyển view PDF | Timer | Icons | Glyphs trên cùng
// (SPEC đợt 2 Task 7). Text-only, selected đậm theo D3. ArrowLeft/Right
// đổi view liền kề và giữ focus (xử lý ở keyboard-navigation); Enter/Space
// kích hoạt bằng click native.

import type { AppView } from "../types";
import { VIEW_ORDER } from "../view-routing";

const LABELS: Record<AppView, string> = { code: "Code", pdf: "PDF", timer: "Timer", icons: "Icons", glyphs: "Glyphs" };
const VIEWS = VIEW_ORDER.map((id) => ({ id, label: LABELS[id] }));

export function renderViewBar(
  activeView: AppView,
  timerLabel: string,
  onSelect: (view: AppView) => void
): HTMLElement {
  const bar = document.createElement("div");
  bar.className = "i-view-bar";
  bar.setAttribute("aria-label", "View");
  for (const [index, view] of VIEWS.entries()) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "i-view-btn" + (view.id === activeView ? " i-view-btn-active" : "");
    btn.dataset.navZone = "viewbar";
    btn.dataset.navIndex = String(index);
    btn.dataset.view = view.id;
    if (view.id === "timer") btn.id = "view-btn-timer";
    btn.setAttribute("aria-pressed", String(view.id === activeView));
    // Nhãn Timer hiện giờ đang chạy/giữ số (D1); cập nhật text bằng
    // updateTimerTabLabel mà không re-render bar (giữ focus).
    btn.textContent = view.id === "timer" ? timerLabel : view.label;
    btn.addEventListener("click", () => onSelect(view.id));
    bar.appendChild(btn);
  }
  return bar;
}

/** Cập nhật nhãn Timer trên thanh view mà không đụng focus/DOM khác. */
export function updateTimerTabLabel(label: string): void {
  const btn = document.getElementById("view-btn-timer");
  if (btn && btn.textContent !== label) btn.textContent = label;
}

export function captureFocusedViewButton(): AppView | null {
  const active = document.activeElement;
  const view = active instanceof HTMLElement
    ? active.closest<HTMLElement>("[data-nav-zone='viewbar'][data-view]")?.dataset.view
    : undefined;
  return VIEWS.some((candidate) => candidate.id === view) ? (view as AppView) : null;
}

export function restoreFocusedViewButton(root: HTMLElement, view: AppView | null): void {
  if (!view) return;
  root.querySelector<HTMLElement>(`[data-nav-zone='viewbar'][data-view='${view}']`)
    ?.focus({ preventScroll: true });
}

export function focusSelectedViewButton(): void {
  const btn =
    document.querySelector<HTMLElement>("[data-nav-zone='viewbar'].i-view-btn-active") ??
    document.querySelector<HTMLElement>("[data-nav-zone='viewbar']");
  btn?.focus({ preventScroll: true });
}
