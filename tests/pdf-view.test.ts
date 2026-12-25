// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildLastPdfProgress } from "../src/pdf-state";
import { PdfViewController } from "../src/ui/pdf-view";

const viewers: PdfViewController[] = [];

function createViewer(readFile: () => Promise<ArrayBuffer | Uint8Array>): PdfViewController {
  const viewer = new PdfViewController({
    readFile,
    pickFile: async () => null,
    onProgress: () => {},
    onDocumentChange: () => {},
  });
  viewers.push(viewer);
  return viewer;
}

afterEach(() => {
  for (const viewer of viewers.splice(0)) viewer.unmount();
  document.body.replaceChildren();
});

describe("PDF empty and missing-file states", () => {
  it("shows one clear next action and the drop hint when no file is saved", () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    createViewer(() => Promise.reject(new Error("should not read without saved progress"))).mount(root, null);

    expect(root.querySelector(".i-pdf-empty button")?.textContent).toBe("Chọn file PDF");
    expect(root.querySelector(".i-pdf-empty-hint")?.textContent).toBe(
      "hoặc kéo-thả file PDF vào cửa sổ"
    );
  });

  it("keeps the basename and recovery action when the saved file is missing", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const viewer = createViewer(() => Promise.reject("not_found"));
    const saved = buildLastPdfProgress("C:/docs/missing-notes.pdf", 12, 0.5, 1.25);
    viewer.mount(root, saved);

    await vi.waitFor(() => {
      expect(root.textContent).toContain("File không còn tồn tại");
    });
    expect(root.querySelector(".i-pdf-missing-name")?.textContent).toBe("missing-notes.pdf");
    expect(root.querySelector(".i-pdf-empty button")?.textContent).toBe("Chọn file khác");
  });
});
