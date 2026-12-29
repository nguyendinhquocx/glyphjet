import { describe, expect, it, vi } from "vitest";
import { isCodeIntentCurrent } from "../src/ui/code-view";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("deferred Code mount and focus", () => {
  it.each([
    { view: "pdf", generation: 1, focusUnchanged: true, mount: false, focus: false },
    { view: "code", generation: 2, focusUnchanged: true, mount: false, focus: false },
    { view: "code", generation: 1, focusUnchanged: false, mount: true, focus: false },
    { view: "code", generation: 1, focusUnchanged: true, mount: true, focus: true },
  ])("checks view, generation and focus before applying $view/$generation/$focusUnchanged", async (state) => {
    const pending = deferred<void>();
    const mount = vi.fn();
    const focus = vi.fn();
    const result = pending.promise.then(() => {
      if (isCodeIntentCurrent(1, state.generation, state.view)) mount();
      if (isCodeIntentCurrent(1, state.generation, state.view, state.focusUnchanged)) focus();
    });
    pending.resolve();
    await result;
    expect(mount).toHaveBeenCalledTimes(state.mount ? 1 : 0);
    expect(focus).toHaveBeenCalledTimes(state.focus ? 1 : 0);
  });
});
