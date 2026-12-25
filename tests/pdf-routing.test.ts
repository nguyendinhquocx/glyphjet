import { describe, expect, it } from "vitest";
import { resolveLandingView, routeTypeSwitch, viewForHotkey } from "../src/view-routing";

describe("PDF view routing", () => {
  it("maps Ctrl+1..4 to PDF, Timer, Icons, Glyphs", () => {
    expect(["1", "2", "3", "4"].map(viewForHotkey)).toEqual([
      "pdf",
      "timer",
      "icons",
      "glyphs",
    ]);
    expect(viewForHotkey("5")).toBeNull();
    expect(viewForHotkey("toString")).toBeNull();
  });

  it("routes type-to-switch away from PDF to Glyphs", () => {
    expect(routeTypeSwitch("pdf")).toBe("glyphs");
    expect(routeTypeSwitch("icons")).toBe("icons");
    expect(routeTypeSwitch("glyphs")).toBe("glyphs");
  });

  it("keeps PDF on reopen even with pin-on-open Timer, others land Timer", () => {
    expect(resolveLandingView("pdf", "pdf", true)).toBe("pdf");
    expect(resolveLandingView("pdf", "glyphs", true)).toBe("pdf");
    expect(resolveLandingView("timer", "pdf", true)).toBe("timer");
    expect(resolveLandingView("icons", "icons", true)).toBe("timer");
    expect(resolveLandingView("glyphs", "glyphs", true)).toBe("timer");
  });

  it("lands the last picker when pin-on-open is off (PDF included)", () => {
    expect(resolveLandingView("pdf", "pdf", false)).toBe("pdf");
    expect(resolveLandingView("timer", "icons", false)).toBe("icons");
    expect(resolveLandingView("timer", "glyphs", false)).toBe("glyphs");
  });
});
