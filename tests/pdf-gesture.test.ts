import { describe, expect, it } from "vitest";
import {
  advancePinchGesture,
  clampPdfPageRatio,
  createPinchGestureState,
  pageAnchorScrollTop,
  visiblePdfPageRange,
} from "../src/ui/pdf-view";

describe("PDF view geometry and pinch classification", () => {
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

  it("only latches pinch after a three-event burst with both excursions", () => {
    let state = createPinchGestureState();
    state = advancePinchGesture(state, 0, 30).state;
    state = advancePinchGesture(state, 40, -30).state;
    expect(state.latched).toBe(false);
    state = advancePinchGesture(state, 80, 4).state;
    expect(state.latched).toBe(true);

    let sameDirection = createPinchGestureState();
    sameDirection = advancePinchGesture(sameDirection, 0, 30).state;
    sameDirection = advancePinchGesture(sameDirection, 40, 4).state;
    sameDirection = advancePinchGesture(sameDirection, 80, 30).state;
    expect(sameDirection.latched).toBe(false);
  });

  it("accumulates small pinch deltas and resets after the burst window expires", () => {
    let state = createPinchGestureState();
    for (const [time, deltaY] of [[0, 30], [40, -30], [80, 30]] as const) {
      state = advancePinchGesture(state, time, deltaY).state;
    }
    expect(state.latched).toBe(true);
    let emitted: number | null = null;
    for (const time of [100, 120, 140]) {
      const update = advancePinchGesture(state, time, 20);
      state = update.state;
      emitted = update.zoomDelta ?? emitted;
    }
    expect(emitted).toBeGreaterThanOrEqual(0.1);
    expect(state.pendingZoomDelta).toBe(0);
    state = advancePinchGesture(state, 600, 20).state;
    expect(state.latched).toBe(false);
    expect(state.pendingZoomDelta).toBe(0);
  });
});
