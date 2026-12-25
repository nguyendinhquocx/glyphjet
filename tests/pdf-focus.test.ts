// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { installKeyboardNavigation } from "../src/keyboard-navigation";
import { captureFocusedViewButton, renderViewBar, restoreFocusedViewButton } from "../src/ui/view-bar";
import type { AppView } from "../src/types";

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("PDF viewbar focus recovery", () => {
  it("keeps Timer→PDF focus through chrome replacement and the arrow rAF", () => {
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    });
    const previousRaf = window.requestAnimationFrame;
    Object.defineProperty(window, "requestAnimationFrame", {
      configurable: true,
      value: (callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      },
    });
    const chrome = document.createElement("div");
    document.body.append(chrome);
    let activeView: AppView = "timer";
    const render = (view: AppView): HTMLElement => renderViewBar(view, "Timer", onViewChange);
    const onViewChange = (view: AppView): void => {
      activeView = view;
      const focusedView = captureFocusedViewButton();
      chrome.replaceChildren(render(view));
      restoreFocusedViewButton(chrome, focusedView);
    };
    chrome.append(render(activeView));
    chrome.querySelector<HTMLElement>("[data-view='timer']")!.focus();
    installKeyboardNavigation(onViewChange);

    chrome.querySelector<HTMLElement>("[data-view='timer']")!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })
    );

    expect(activeView).toBe("pdf");
    expect((document.activeElement as HTMLElement).dataset.view).toBe("pdf");
    if (previousRaf) {
      Object.defineProperty(window, "requestAnimationFrame", { configurable: true, value: previousRaf });
    }
  });
});
