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
