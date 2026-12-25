import { describe, expect, it } from "vitest";
import { routeTypeSwitch, viewForHotkey } from "../src/view-routing";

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
});
