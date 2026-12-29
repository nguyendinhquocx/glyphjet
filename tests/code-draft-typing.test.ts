// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
import { CodeViewController } from "../src/ui/code-view";

const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const editor = () => document.querySelector<HTMLTextAreaElement>(".i-code-editor")!;
const key = (init: KeyboardEventInit) => editor().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));

const mountDraft = async (initial: string) => {
  const viewer = new CodeViewController();
  viewer.mount(document.getElementById("content")!);
  [...document.querySelectorAll("button")].find((b) => b.textContent === "Nháp")!.click();
  await flush();
  const ed = editor();
  ed.value = initial;
  ed.dispatchEvent(new Event("input", { bubbles: true }));
  return viewer;
};

beforeEach(() => {
  document.body.innerHTML = '<div id="content"></div>';
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} unobserve() {} });
  invoke.mockReset();
  invoke.mockImplementation(async () => null);
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (document as unknown as { execCommand?: unknown }).execCommand;
});

describe("draft wrap selection (Side Browser Note parity)", () => {
  it("typing a pair char wraps the selection", async () => {
    await mountDraft("hello world");
    const ed = editor();
    ed.focus();
    ed.setSelectionRange(0, 5);
    key({ key: "*" });
    await flush();
    expect(ed.value).toBe("*hello* world");
  });

  it("Ctrl+B wraps bold, Ctrl+I italic, Ctrl+U strikethrough", async () => {
    await mountDraft("aa bb cc");
    const ed = editor();
    ed.focus();
    ed.setSelectionRange(0, 2);
    key({ key: "b", ctrlKey: true });
    ed.setSelectionRange(7, 9);
    key({ key: "i", ctrlKey: true });
    ed.setSelectionRange(12, 14);
    key({ key: "u", ctrlKey: true });
    await flush();
    expect(ed.value).toBe("**aa** *bb* ~~cc~~");
  });

  it("already-wrapped selection is not double-wrapped", async () => {
    await mountDraft("**bold** plain");
    const ed = editor();
    ed.focus();
    ed.setSelectionRange(0, 8);
    const ev = new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true, cancelable: true });
    ed.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(ed.value).toBe("**bold** plain");
  });

  it("execCommand primary path inserts exactly once (stubbed browser)", async () => {
    await mountDraft("hello");
    const ed = editor();
    const stub = vi.fn((_cmd: string, _ui: boolean, text: string) => {
      const s = ed.selectionStart ?? 0;
      const e = ed.selectionEnd ?? s;
      ed.setRangeText(text, s, e, "end");
      return true;
    });
    (document as unknown as { execCommand: unknown }).execCommand = stub;
    ed.focus();
    ed.setSelectionRange(0, 5);
    key({ key: "b", ctrlKey: true });
    await flush();
    expect(stub).toHaveBeenCalledTimes(1);
    expect(ed.value).toBe("**hello**");
    expect(ed.selectionStart).toBe(ed.value.length);
  });

  it("pair char without selection types normally (native)", async () => {
    await mountDraft("ab");
    const ed = editor();
    ed.focus();
    ed.setSelectionRange(1, 1);
    const ev = new KeyboardEvent("keydown", { key: "(", bubbles: true, cancelable: true });
    ed.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(ed.value).toBe("ab");
  });
});

describe("draft Markdown list continuation on Enter", () => {
  it("continues bullet and numbered lists", async () => {
    await mountDraft("- one\n2. two");
    const ed = editor();
    ed.focus();
    ed.setSelectionRange(5, 5); // end of "- one"
    key({ key: "Enter" });
    expect(ed.value).toBe("- one\n- \n2. two");
    ed.setSelectionRange(ed.value.length, ed.value.length);
    key({ key: "Enter" });
    expect(ed.value).toBe("- one\n- \n2. two\n3. ");
  });

  it("continues checkbox and blockquote", async () => {
    await mountDraft("- [x] done\n> quoted");
    const ed = editor();
    ed.focus();
    ed.setSelectionRange(10, 10);
    key({ key: "Enter" });
    expect(ed.value).toBe("- [x] done\n- [ ] \n> quoted");
    ed.setSelectionRange(ed.value.length, ed.value.length);
    key({ key: "Enter" });
    expect(ed.value).toBe("- [x] done\n- [ ] \n> quoted\n> ");
  });

  it("empty item + Enter exits the list", async () => {
    await mountDraft("- one\n- ");
    const ed = editor();
    ed.focus();
    ed.setSelectionRange(ed.value.length, ed.value.length);
    key({ key: "Enter" });
    expect(ed.value).toBe("- one\n\n");
  });

  it("does not continue lists inside fenced code", async () => {
    await mountDraft("```\n- shell item");
    const ed = editor();
    ed.focus();
    ed.setSelectionRange(ed.value.length, ed.value.length);
    const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    ed.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(ed.value).toBe("```\n- shell item");
  });

  it("bare empty checkbox exits on Enter instead of looping", async () => {
    await mountDraft("- [x] done\n- [ ] ");
    const ed = editor();
    ed.focus();
    ed.setSelectionRange(ed.value.length, ed.value.length);
    key({ key: "Enter" });
    expect(ed.value).toBe("- [x] done\n\n");
  });

  it("continues lists inside blockquotes keeping prefix + checkbox", async () => {
    await mountDraft("> - [ ] task");
    const ed = editor();
    ed.focus();
    ed.setSelectionRange(ed.value.length, ed.value.length);
    key({ key: "Enter" });
    expect(ed.value).toBe("> - [ ] task\n> - [ ] ");
  });

  it("does not continue lists inside tilde fences", async () => {
    await mountDraft("~~~\n- shell item");
    const ed = editor();
    ed.focus();
    ed.setSelectionRange(ed.value.length, ed.value.length);
    const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    ed.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(ed.value).toBe("~~~\n- shell item");
  });

  it("preserves indent for nested items", async () => {
    await mountDraft("  - nested");
    const ed = editor();
    ed.focus();
    ed.setSelectionRange(ed.value.length, ed.value.length);
    key({ key: "Enter" });
    expect(ed.value).toBe("  - nested\n  - ");
  });
});
