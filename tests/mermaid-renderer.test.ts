// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderMermaidSvg, sanitizeMermaidSvg } from "../src/ui/mermaid-renderer";

describe("Mermaid safety", () => {
  it("strips active SVG elements, external links, images and event handlers", () => {
    const clean = sanitizeMermaidSvg('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><foreignObject><div>bad</div></foreignObject><image href="https://example.com/x"/><a href="https://example.com"><text>link</text></a><rect onclick="alert(1)" fill="url(https://example.com/x)"/><path marker-end="url(#arrow)"/></svg>');
    expect(clean).not.toMatch(/script|foreignObject|example\.com|onclick|<image|<a\b/i);
    expect(clean).toContain("url(#arrow)");
  });
  it("rejects external URLs and imports in styles", () => {
    expect(() => sanitizeMermaidSvg('<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://example.com/x)</style></svg>')).toThrow();
  });
  it("refuses user configuration and oversized source before loading Mermaid", async () => {
    await expect(renderMermaidSvg('%%{init: {"securityLevel":"loose"}}%%\ngraph TD; A-->B')).rejects.toThrow("diagram_config_not_allowed");
    await expect(renderMermaidSvg('--- \nconfig:\n  theme: forest\n---\ngraph TD\nA-->B')).rejects.toThrow("diagram_config_not_allowed");
    await expect(renderMermaidSvg("x".repeat(8_001))).rejects.toThrow("invalid_diagram_size");
    await expect(renderMermaidSvg("A\n".repeat(251))).rejects.toThrow("invalid_diagram_size");
  });
});
