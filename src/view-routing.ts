import type { AppView, PickerView } from "./types";

/** Maps the Ctrl+1..4 keys to the four popup views. */
export function viewForHotkey(key: string): AppView | null {
  switch (key) {
    case "1":
      return "pdf";
    case "2":
      return "timer";
    case "3":
      return "icons";
    case "4":
      return "glyphs";
    default:
      return null;
  }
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
  if (!pinOnOpen) return lastPickerView;
  return activeView === "pdf" ? "pdf" : "timer";
}
