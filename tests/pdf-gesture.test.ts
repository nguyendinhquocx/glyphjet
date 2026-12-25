import { describe, expect, it } from "vitest";
import {
  clampPdfPageRatio,
  pageAnchorScrollTop,
  pageXAnchorScrollLeft,
  visiblePdfPageRange,
} from "../src/ui/pdf-view";

describe("PDF view geometry (visible range, page anchor)", () => {
  it("clamps and restores a page-local viewport-center anchor", () => {
    expect(clampPdfPageRatio(-0.1)).toBe(0);
    expect(clampPdfPageRatio(1.1)).toBe(1);
    expect(pageAnchorScrollTop(1000, 800, 0.25, 400)).toBe(1000);
    expect(pageAnchorScrollTop(1000, 800, 0.75, 400)).toBe(1400);
    expect(pageAnchorScrollTop(0, 800, 0, 400)).toBe(0);
  });

  it("computes the actual visible page range, not only center±2", () => {
    expect(visiblePdfPageRange(
      [0, 100, 200, 300, 400, 500].map((top) => ({ top, height: 100 })),
      150,
      180
    )).toEqual({ first: 2, last: 4 });
    expect(visiblePdfPageRange([{ top: 0, height: 100 }], 0, 0)).toBeNull();
    expect(visiblePdfPageRange([{ top: 0, height: 0 }], 0, 100)).toBeNull();
  });

  it("anchors the horizontal viewport center inside the page (J29)", () => {
    expect(pageXAnchorScrollLeft(0, 1200, 0.75, 600)).toBe(600);
    expect(pageXAnchorScrollLeft(100, 800, 0.5, 400)).toBe(300);
    expect(pageXAnchorScrollLeft(0, 600, 0.25, 600)).toBe(0);
    expect(pageXAnchorScrollLeft(0, 600, 4, 600)).toBe(300);
  });
});
