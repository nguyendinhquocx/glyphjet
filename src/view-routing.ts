import type { AppView, PickerView } from "./types";

export const VIEW_ORDER: readonly AppView[] = ["code", "pdf", "timer", "icons", "glyphs"];

/** Maps Ctrl+1..5 to the physical view order. */
export function viewForHotkey(key: string): AppView | null {
  if (!/^[1-5]$/.test(key)) return null;
  return VIEW_ORDER[Number(key) - 1] ?? null;
}

/** PDF has no search field, so typing from Timer routes to Glyphs instead. */
export function routeTypeSwitch(lastPickerView: PickerView): Exclude<PickerView, "pdf"> {
  return lastPickerView === "pdf" ? "glyphs" : lastPickerView;
}

/**
 * View đích khi popup mở lại (owner UAT 2026-12-26):
 * - pin_on_open BẬT: đang ở PDF thì giữ PDF (Timer-on không cướp view PDF);
 *   mọi view khác (Timer/Icons/Glyphs) land Timer như cũ.
 * - pin_on_open TẮT: land lastPickerView (pdf/icons/glyphs) như cũ.
 */
export function resolveLandingView(
  activeView: AppView,
  lastPickerView: PickerView,
  pinOnOpen: boolean
): AppView {
  if (activeView === "code") return "code";
  if (!pinOnOpen) return lastPickerView;
  return activeView === "pdf" ? "pdf" : "timer";
}
