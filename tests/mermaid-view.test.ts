// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("../src/ui/mermaid-renderer", () => ({ renderMermaidSvg: vi.fn(async () => '<svg xmlns="http://www.w3.org/2000/svg"/>') }));
import { CodeViewController } from "../src/ui/code-view";

beforeEach(() => {
  document.body.innerHTML = '<div id="content"></div>';
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} unobserve() {} });
  class TestURL extends URL {
    static createObjectURL(): string { return "blob:test"; }
    static revokeObjectURL(): void { /* no-op */ }
  }
  vi.stubGlobal("URL", TestURL);
  invoke.mockImplementation(async (cmd: string) =>
    cmd === "open_code_source"
      ? { token: "a", fileName: "a.md", text: "```mermaid\ngraph TD\nA-->B\n```\n\n```ts\nconst x = 1;\n```" }
      : null);
});
afterEach(() => { vi.unstubAllGlobals(); invoke.mockReset(); });

const openFixture = async () => {
  new CodeViewController().mount(document.getElementById("content")!);
  const input = document.querySelector<HTMLInputElement>(".i-code-path")!;
  input.value = "C:\\a.md";
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
};

it("renders Mermaid full-width (no inline width pin); hides source + copy button on load", async () => {
  await openFixture();
  await vi.waitFor(() => expect(document.querySelector(".i-code-mermaid-image")).toBeTruthy());
  const image = document.querySelector<HTMLImageElement>(".i-code-mermaid-image")!;
  const btn = document.querySelector<HTMLButtonElement>("[data-code-mermaid] .i-code-copy")!;
  expect(btn.hidden).toBe(false); // present until the diagram actually renders
  Object.defineProperty(image, "naturalWidth", { value: 102 });
  image.dispatchEvent(new Event("load"));
  expect(image.style.width).toBe("");
  expect(document.querySelector<HTMLElement>("[data-code-mermaid] pre")!.hidden).toBe(true);
  expect(btn.hidden).toBe(true);
});

it("code fence has an icon-only copy button with Vietnamese labels", async () => {
  await openFixture();
  await vi.waitFor(() => expect(document.querySelector(".i-code-fencewrap")).toBeTruthy());
  const btn = [...document.querySelectorAll<HTMLButtonElement>(".i-code-copy")].find((b) => !b.closest("[data-code-mermaid]"))!;
  expect(btn).toBeTruthy();
  expect(btn.textContent.trim()).toBe("");
  expect(btn.querySelector("svg")).toBeTruthy();
  expect(btn.getAttribute("aria-label")).toBe("Sao chép khối code");
});

it("code copy swaps the icon to a check with updated aria-label on success", async () => {
  await openFixture();
  await vi.waitFor(() => expect(document.querySelector(".i-code-copy")).toBeTruthy());
  const btn = [...document.querySelectorAll<HTMLButtonElement>(".i-code-copy")].find((b) => !b.closest("[data-code-mermaid]"))!;
  btn.click();
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("copy_glyph", { text: "const x = 1;\n" }));
  await vi.waitFor(() => expect(btn.getAttribute("aria-label")).toBe("Đã sao chép"));
  expect(btn.innerHTML).toContain("M5 12.5");
});
