// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { installKeyboardNavigation } from "../src/keyboard-navigation";
import { renderViewBar } from "../src/ui/view-bar";

describe("four-view navigation", () => {
  it("renders PDF first and clamps viewbar arrows at both ends", () => {
    document.body.replaceChildren();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    });
    const onViewChange = vi.fn();
    installKeyboardNavigation(onViewChange);
    document.body.append(renderViewBar("pdf", "Timer", onViewChange));
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>(".i-view-btn"));
    expect(buttons.map((button) => button.dataset.view)).toEqual([
      "pdf",
      "timer",
      "icons",
      "glyphs",
    ]);

    buttons[0]!.focus();
    buttons[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    expect(onViewChange).not.toHaveBeenCalled();

    buttons[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(onViewChange).toHaveBeenCalledWith("timer");

    onViewChange.mockClear();
    buttons[3]!.focus();
    buttons[3]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(onViewChange).not.toHaveBeenCalled();
  });
});
