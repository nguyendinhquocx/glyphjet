import { describe, expect, it } from "vitest";
import MarkdownIt from "markdown-it";
import {
  classifyImageRef,
  classifyLinkHref,
  createPreviewRenderer,
  scanMarkdownImageRefs,
  slugifyHeading,
} from "../src/ui/code-view";

function render(src: string) {
  return createPreviewRenderer(
    new MarkdownIt({ html: false, linkify: false, breaks: false, typographer: false }),
  )(src);
}

describe("Code Markdown preview safety", () => {
  it("escapes raw HTML instead of emitting markup", () => {
    const { html } = render('<script>alert(1)</script><img src=x onerror=alert(1)>');
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
  });

  it("never emits a javascript: href", () => {
    const { html } = render("[bad](javascript:alert(1))");
    expect(html).not.toContain('href="javascript:');
  });

  it("marks https links external-copy instead of navigating", () => {
    const { html } = render("[web](https://example.com/a)");
    expect(html).toContain('href="https://example.com/a"');
    expect(html).toContain("data-code-external");
  });

  it("renders https images as click-only placeholders with no remote src", () => {
    const { html } = render("![remote](https://example.com/a.png)");
    expect(html).toContain('data-code-https="https://example.com/a.png"');
    expect(html).not.toMatch(/<img[^>]*\ssrc="https:/);
  });

  it("renders local images as lazy placeholders without any src", () => {
    const { html } = render("![local](<img/ảnh 1.png>)");
    expect(html).toContain("data-code-asset=");
    expect(html).toContain("i-code-img");
    expect(html).not.toMatch(/<img[^>]*\ssrc=/);
  });

  it("blocks data: images and absolute refs", () => {
    expect(render("![x](data:image/png;base64,AAA)").html).toContain("i-code-img-blocked");
    expect(classifyImageRef("/abs.png")).toBe("blocked");
    expect(classifyImageRef("//cdn.example.com/a.png")).toBe("blocked");
    expect(classifyImageRef("http://example.com/a.png")).toBe("blocked");
    expect(classifyImageRef("img/a.png")).toBe("local");
    expect(classifyImageRef("https://example.com/a.png")).toBe("https");
  });

  it("keeps fence source verbatim for copy and escapes it in HTML", () => {
    const { html, fences } = render("```ts\nconst x = '<tag>';\n```");
    expect(fences).toEqual(["const x = '<tag>';\n"]);
    expect(html).toContain('data-code-copy="0"');
    expect(html).toContain("&lt;tag&gt;");
  });

  it("marks Mermaid fences while retaining escaped source and copy button (hidden after render)", () => {
    const source = "graph TD\n  A --> B\n";
    const { html, fences } = render(`\`\`\`mermaid\n${source}\`\`\``);
    expect(fences).toEqual([source]);
    expect(html).toContain('data-code-mermaid="0"');
    expect(html).toContain('data-code-copy="0"');
    expect(html).toContain('A --&gt; B');
    expect(render("```ts\nmermaid\n```").html).not.toContain("data-code-mermaid");
  });

  it("adds slug ids to headings for in-page anchors", () => {
    const { html } = render("# Xin chào Việt");
    expect(html).toContain('id="xin-chao-viet"');
    expect(slugifyHeading("Hướng dẫn Cài Đặt!")).toBe("huong-dan-cai-dat");
  });

  it("scans image refs including angle form and ignores plain links", () => {
    expect(
      scanMarkdownImageRefs("![a](pasted-1.png) [link](other.md) ![b](<img/ảnh 1.png>) ![c](https://e.com/x.png \"t\")"),
    ).toEqual(["pasted-1.png", "img/ảnh 1.png", "https://e.com/x.png"]);
  });

  it("classifies link hrefs", () => {
    expect(classifyLinkHref("#muc-1")).toBe("anchor");
    expect(classifyLinkHref("https://example.com")).toBe("external");
    expect(classifyLinkHref("http://example.com")).toBe("external");
    expect(classifyLinkHref("javascript:alert(1)")).toBe("blocked");
    expect(classifyLinkHref("file:///C:/a.md")).toBe("blocked");
    expect(classifyLinkHref("relative/page.md")).toBe("blocked");
  });
});
