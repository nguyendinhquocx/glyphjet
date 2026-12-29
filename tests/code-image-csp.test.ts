import { describe, expect, it } from "vitest";
import config from "../src-tauri/tauri.conf.json";

describe("Code image CSP", () => {
  it("allows app-created blob images without allowing remote image URLs", () => {
    const directives = config.app.security.csp.split(";").map((part) => part.trim());
    const imageSources = directives.find((part) => part.startsWith("img-src "))!.split(/\s+/).slice(1);
    expect(imageSources).toContain("blob:");
    expect(imageSources).not.toContain("https:");
    expect(imageSources).not.toContain("http:");
    expect(imageSources).not.toContain("*");
  });
});
