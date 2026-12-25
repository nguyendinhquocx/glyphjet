import { describe, expect, it } from "vitest";
import {
  buildLastPdfProgress,
  clampPdfPage,
  clampPdfScrollRatio,
  clampPdfZoom,
  isPdfPath,
  resolvePdfLanding,
} from "../src/pdf-state";

describe("PDF state math", () => {
  it("clamps zoom to 0.5..3 and uses 1 for invalid input", () => {
    expect(clampPdfZoom(0.2)).toBe(0.5);
    expect(clampPdfZoom(3.5)).toBe(3);
    expect(clampPdfZoom(Number.NaN)).toBe(1);
  });

  it("clamps scroll ratio and page to valid document bounds", () => {
    expect(clampPdfScrollRatio(-0.1)).toBe(0);
    expect(clampPdfScrollRatio(1.1)).toBe(1);
    expect(clampPdfPage(0, 12)).toBe(1);
    expect(clampPdfPage(13, 12)).toBe(12);
    expect(clampPdfPage(4.8, 12)).toBe(4);
  });

  it("builds the normalized progress payload", () => {
    expect(buildLastPdfProgress("C:/docs/a.pdf", 0, 0.4, 9)).toEqual({
      path: "C:/docs/a.pdf",
      page: 1,
      scroll_ratio: 0.4,
      zoom: 3,
    });
  });

  it("validates PDF paths case-insensitively", () => {
    expect(isPdfPath("C:/docs/notes.PDF")).toBe(true);
    expect(isPdfPath("C:/docs/notes.txt")).toBe(false);
    expect(isPdfPath("  ")).toBe(false);
  });

  it("resolves missing or absent progress to the empty state", () => {
    const progress = buildLastPdfProgress("C:/docs/a.pdf", 2, 0.25, 1.5);
    expect(resolvePdfLanding(progress, true)).toBe("viewer");
    expect(resolvePdfLanding(progress, false)).toBe("empty");
    expect(resolvePdfLanding(null, false)).toBe("empty");
  });
});
