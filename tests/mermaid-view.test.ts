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
  invoke.mockImplementation(async (cmd: string) => cmd === "open_code_source" ? { token: "a", fileName: "a.md", text: "```mermaid\ngraph TD\nA-->B\n```" } : null);
});
afterEach(() => { vi.unstubAllGlobals(); invoke.mockReset(); });

it("keeps a small loaded Mermaid diagram at its natural width", async () => {
  new CodeViewController().mount(document.getElementById("content")!);
  const input = document.querySelector<HTMLInputElement>(".i-code-path")!;
  input.value = "C:\\a.md";
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await vi.waitFor(() => expect(document.querySelector(".i-code-mermaid-image")).toBeTruthy());
  const image = document.querySelector<HTMLImageElement>(".i-code-mermaid-image")!;
  Object.defineProperty(image, "naturalWidth", { value: 102 });
  image.dispatchEvent(new Event("load"));
  expect(image.style.width).toBe("102px");
  expect(document.querySelector<HTMLElement>("[data-code-mermaid] pre")!.hidden).toBe(true);
});
