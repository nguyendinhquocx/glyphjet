// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

const webview = vi.hoisted(() => ({
  listener: null as ((event: unknown) => void) | null,
}));

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async (listener: (event: unknown) => void) => {
      webview.listener = listener;
      return () => {};
    },
  }),
}));

import { installPdfDragDrop } from "../src/pdf-dragdrop";

afterEach(() => {
  document.body.replaceChildren();
  webview.listener = null;
  vi.restoreAllMocks();
});

describe("native PDF drag-drop overlay", () => {
  it("does not arm over a modal and clears an already-armed overlay when modal opens", async () => {
    document.body.innerHTML = '<div id="app"></div>';
    const onPdfDrop = vi.fn();
    const onRejectedDrop = vi.fn();
    let modalOpen = true;
    await installPdfDragDrop({ onPdfDrop, onRejectedDrop, isModalOpen: () => modalOpen });
    const send = (payload: unknown): void => webview.listener?.({ payload });

    send({ type: "enter", paths: ["C:/docs/test.pdf"] });
    expect(document.querySelector(".i-pdf-drop")).toBeNull();

    modalOpen = false;
    send({ type: "enter", paths: ["C:/docs/test.pdf"] });
    expect(document.querySelector(".i-pdf-drop")).not.toBeNull();

    modalOpen = true;
    send({ type: "over", position: { x: 1, y: 1 } });
    expect(document.querySelector(".i-pdf-drop")).toBeNull();
    send({ type: "drop", paths: ["C:/docs/test.pdf"], position: { x: 1, y: 1 } });
    expect(onPdfDrop).not.toHaveBeenCalled();
    expect(onRejectedDrop).not.toHaveBeenCalled();
  });
});
