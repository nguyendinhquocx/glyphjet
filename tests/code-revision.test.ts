// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
import { CodeViewController } from "../src/ui/code-view";

const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name)!;
const open = async (path: string) => {
  const input = document.querySelector<HTMLInputElement>(".i-code-path")!;
  input.value = path;
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await flush();
};
const pathInput = () => document.querySelector<HTMLInputElement>(".i-code-path")!;
const pressEnter = (input: HTMLInputElement) =>
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
const pasteInto = (input: HTMLInputElement, text: string): Event => {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { getData: (type: string) => (type === "text/plain" ? text : "") },
  });
  input.dispatchEvent(event);
  return event;
};

beforeEach(() => {
  document.body.innerHTML = '<div id="content"></div>';
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} unobserve() {} });
  invoke.mockReset();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Code revision 1", () => {
  it("does not show an error or open a file on an empty Enter", async () => {
    new CodeViewController().mount(document.getElementById("content")!);
    await open("   ");
    expect(document.querySelector<HTMLElement>(".i-code-error")!.hidden).toBe(true);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("switches file and draft without losing content or caret; only draft toggles", async () => {
    invoke.mockImplementation(async (cmd: string) => cmd === "open_code_source" ? { token: "a", fileName: "a.ts", text: "file content" } : null);
    new CodeViewController().mount(document.getElementById("content")!);
    expect(document.querySelector<HTMLInputElement>(".i-code-path")!.placeholder).toBe("");
    expect(button("Mở")).toBeUndefined();
    button("Nháp").click();
    const editor = document.querySelector<HTMLTextAreaElement>(".i-code-editor")!;
    editor.value = "draft text";
    editor.setSelectionRange(3, 3);
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    await open("C:\\a.ts");
    expect(editor.hidden).toBe(true);
    expect(document.querySelector<HTMLElement>(".i-code-raw")!.hidden).toBe(false);
    button("Nháp").click();
    await flush();
    expect(editor.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>(".i-code-raw")!.hidden).toBe(true);
    expect(editor.value).toBe("draft text");
    expect(editor.selectionStart).toBe(3);
    button("Xem").click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(editor.hidden).toBe(true);
    expect(document.querySelector<HTMLElement>(".i-code-preview")!.hidden).toBe(false);
    button("Viết").click();
    await flush();
    expect(editor.selectionStart).toBe(3);
  });

  it("ignores pending open when draft is selected and preserves draft on open error", async () => {
    let resolve!: (value: unknown) => void;
    invoke.mockImplementation((cmd: string) => cmd === "open_code_source" ? new Promise((r) => { resolve = r; }) : Promise.resolve(null));
    new CodeViewController().mount(document.getElementById("content")!);
    void open("C:\\slow.ts");
    button("Nháp").click();
    resolve({ token: "a", fileName: "slow.ts", text: "old" });
    await flush();
    expect(document.querySelector<HTMLTextAreaElement>(".i-code-editor")!.hidden).toBe(false);
    invoke.mockRejectedValueOnce("not_found");
    await open("C:\\missing.ts");
    expect(document.querySelector<HTMLTextAreaElement>(".i-code-editor")!.hidden).toBe(false);
    expect(document.querySelector(".i-code-error")!.textContent).toContain("Không tìm thấy");
  });

  it("does not let an old copy retry erase a newer failed save recovery", async () => {
    vi.useFakeTimers();
    let exports = 0;
    let copies = 0;
    let resolveRetry!: () => void;
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "export_code_draft") return Promise.resolve({ path: `C:\\draft${++exports}.md` });
      if (cmd === "copy_glyph") {
        copies++;
        if (copies === 2) return new Promise<void>((resolve) => { resolveRetry = resolve; });
        return Promise.reject(new Error("clipboard"));
      }
      return Promise.resolve(null);
    });
    new CodeViewController().mount(document.getElementById("content")!);
    button("Nháp").click();
    button("Lưu + copy path").click();
    await flush();
    button("Copy lại").click();
    button("Lưu + copy path").click();
    await flush();
    const status = document.querySelector<HTMLElement>(".i-code-saved")!;
    expect(status.textContent).toContain("C:\\draft2.md");
    resolveRetry();
    await flush();
    vi.advanceTimersByTime(2000);
    expect(status.hidden).toBe(false);
    expect(status.textContent).toContain("C:\\draft2.md");
    expect(button("Copy lại")).toBeDefined();
  });

  it("shows temporary path-free success and keeps recovery on copy failure", async () => {
    vi.useFakeTimers();
    invoke.mockImplementation(async (cmd: string) => cmd === "export_code_draft" ? { path: "C:\\secret.md" } : null);
    new CodeViewController().mount(document.getElementById("content")!);
    button("Nháp").click();
    button("Lưu + copy path").click();
    await flush();
    const status = document.querySelector<HTMLElement>(".i-code-saved")!;
    expect(status.textContent).toBe("Đã lưu · Đã copy");
    vi.advanceTimersByTime(1500);
    expect(status.hidden).toBe(true);
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "export_code_draft") return { path: "C:\\secret.md" };
      throw new Error("clipboard");
    });
    button("Lưu + copy path").click();
    await flush();
    expect(status.hidden).toBe(false);
    expect(status.textContent).toContain("C:\\secret.md");
    expect(button("Copy lại")).toBeDefined();
    vi.advanceTimersByTime(5000);
    expect(status.hidden).toBe(false);
  });
});

describe("Wrapped clipboard paste (path input)", () => {
  it("leaves ordinary paste (spaces, no newline) fully native", () => {
    new CodeViewController().mount(document.getElementById("content")!);
    const input = pathInput();
    const event = pasteInto(input, "D:\\repo\\docs\\sp ecs\\.working\\SPEC.md");
    expect(event.defaultPrevented).toBe(false);
    expect(input.value).toBe("");
    expect(document.querySelector<HTMLElement>(".i-code-error")!.hidden).toBe(true);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("stages wrapped paste without probing; Enter resolves then opens once", async () => {
    const resolveArgs: string[][] = [];
    invoke.mockImplementation(async (cmd: string, args?: any) => {
      if (cmd === "resolve_wrapped_code_path") {
        resolveArgs.push(args.candidates);
        return "D:\\repo\\docs\\specs\\.working\\SPEC.md";
      }
      if (cmd === "open_code_source") return { token: "a", fileName: "spec.txt", text: "content" };
      return null;
    });
    new CodeViewController().mount(document.getElementById("content")!);
    const input = pathInput();
    const event = pasteInto(input, "D:\\repo\\docs\\sp\n ecs\\.working\\SPEC.md");
    expect(event.defaultPrevented).toBe(true);
    expect(input.value).toBe("D:\\repo\\docs\\specs\\.working\\SPEC.md");
    expect(invoke).not.toHaveBeenCalled(); // Enter-only: no probe or open on paste
    pressEnter(input);
    await flush();
    expect(resolveArgs).toEqual([["D:\\repo\\docs\\specs\\.working\\SPEC.md", "D:\\repo\\docs\\sp ecs\\.working\\SPEC.md"]]);
    expect(input.value).toBe("D:\\repo\\docs\\specs\\.working\\SPEC.md");
    expect(document.querySelector<HTMLElement>(".i-code-raw")!.hidden).toBe(false);
    expect(invoke.mock.calls.filter(([cmd]) => cmd === "open_code_source")).toHaveLength(1);
  });

  it("replaces the selection like native paste and stages quote/file-URL-canonicalized candidates", async () => {
    let seenCandidates: string[] | null = null;
    invoke.mockImplementation((cmd: string, args?: any) => {
      if (cmd === "resolve_wrapped_code_path") {
        seenCandidates = args.candidates;
        return Promise.resolve("C:\\a b.md");
      }
      if (cmd === "open_code_source") return Promise.resolve({ token: "a", fileName: "b.txt", text: "x" });
      return Promise.resolve(null);
    });
    new CodeViewController().mount(document.getElementById("content")!);
    const input = pathInput();
    input.value = '"C:\\old\\x.md"';
    input.setSelectionRange(0, input.value.length);
    pasteInto(input, '"C:\\a\nb.md"');
    expect(input.value).toBe("C:\\ab.md");
    pressEnter(input);
    await flush();
    expect(seenCandidates).toEqual(["C:\\ab.md", "C:\\a b.md"]);
    expect(input.value).toBe("C:\\a b.md");
    expect(invoke.mock.calls.some(([cmd, args]) => cmd === "open_code_source" && args?.path === "C:\\a b.md")).toBe(true);
  });

  it("stages a partial paste around existing caret text", async () => {
    let seenCandidates: string[] | null = null;
    invoke.mockImplementation((cmd: string, args?: any) => {
      if (cmd === "resolve_wrapped_code_path") {
        seenCandidates = args.candidates;
        return Promise.resolve("C:\\pre\\spec.md");
      }
      if (cmd === "open_code_source") return Promise.resolve({ token: "a", fileName: "spec.txt", text: "x" });
      return Promise.resolve(null);
    });
    new CodeViewController().mount(document.getElementById("content")!);
    const input = pathInput();
    input.value = "C:\\pre\\";
    input.setSelectionRange(input.value.length, input.value.length);
    pasteInto(input, "sp\n    ec.md");
    expect(input.value).toBe("C:\\pre\\spec.md");
    pressEnter(input);
    await flush();
    expect(seenCandidates).toEqual(["C:\\pre\\spec.md", "C:\\pre\\sp ec.md"]);
    expect(invoke.mock.calls.some(([cmd]) => cmd === "open_code_source")).toBe(true);
  });

  it("canonicalizes a wrapped file URL paste", () => {
    new CodeViewController().mount(document.getElementById("content")!);
    const input = pathInput();
    pasteInto(input, "file:///C:/sp\necs/a.md");
    expect(input.value).toBe("C:\\specs\\a.md");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("rejects excessive wraps explicitly and keeps the input untouched", () => {
    new CodeViewController().mount(document.getElementById("content")!);
    const input = pathInput();
    input.value = "C:\\keep.md";
    pasteInto(input, "a\nb\nc\nd\ne\nf");
    expect(input.value).toBe("C:\\keep.md");
    const error = document.querySelector<HTMLElement>(".i-code-error")!;
    expect(error.hidden).toBe(false);
    expect(error.textContent).toContain("quá nhiều");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("rejects unsafe wrapped candidates and keeps doc and draft unchanged", async () => {
    invoke.mockImplementation(async (cmd: string) => (cmd === "open_code_source" ? { token: "a", fileName: "doc.txt", text: "doc" } : null));
    new CodeViewController().mount(document.getElementById("content")!);
    await open("C:\\doc.txt");
    button("Nháp").click();
    await flush();
    const editor = document.querySelector<HTMLTextAreaElement>(".i-code-editor")!;
    editor.value = "draft text";
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    const input = pathInput();
    input.value = ""; // candidates must be structurally invalid on their own
    pasteInto(input, "\\\\server\\share\\\na.md");
    const error = document.querySelector<HTMLElement>(".i-code-error")!;
    expect(error.hidden).toBe(false);
    expect(input.value).toBe("");
    expect(editor.hidden).toBe(false);
    expect(editor.value).toBe("draft text");
    expect(invoke.mock.calls.every(([cmd]) => cmd === "open_code_source")).toBe(true);
  });

  it("discards a stale resolve result after the user types; Enter then parses manually", async () => {
    let releaseResolve!: (value: string) => void;
    invoke.mockImplementation((cmd: string, args?: any) => {
      if (cmd === "resolve_wrapped_code_path") return new Promise<string>((resolve) => { releaseResolve = resolve; });
      if (cmd === "open_code_source") return Promise.resolve({ token: "a", fileName: "a.txt", text: "x" });
      return Promise.resolve(null);
    });
    new CodeViewController().mount(document.getElementById("content")!);
    const input = pathInput();
    pasteInto(input, "C:\\sp\necs.md");
    pressEnter(input);
    await flush();
    expect(invoke).toHaveBeenCalledTimes(1);
    input.value = "C:\\manual.md";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    releaseResolve("C:\\resolved.md");
    await flush();
    expect(invoke).toHaveBeenCalledTimes(1); // stale resolve opened nothing
    expect(input.value).toBe("C:\\manual.md");
    expect(document.querySelector<HTMLElement>(".i-code-raw")!.hidden).toBe(true);
    pressEnter(input);
    await flush();
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke.mock.calls[1][0]).toBe("open_code_source");
    expect(invoke.mock.calls[1][1]?.path).toBe("C:\\manual.md");
  });

  it("discards the pending resolve after opening the draft", async () => {
    let release!: (value: string) => void;
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "resolve_wrapped_code_path") return new Promise<string>((resolve) => { release = resolve; });
      return Promise.resolve(null);
    });
    new CodeViewController().mount(document.getElementById("content")!);
    const input = pathInput();
    pasteInto(input, "C:\\sp\necs.md");
    pressEnter(input);
    button("Nháp").click();
    release("C:\\resolved.md");
    await flush();
    expect(invoke.mock.calls.every(([cmd]) => cmd === "resolve_wrapped_code_path")).toBe(true);
    expect(document.querySelector<HTMLTextAreaElement>(".i-code-editor")!.hidden).toBe(false);
  });

  it("shows a clear actionable error on ambiguous resolve and never opens", async () => {
    invoke.mockImplementation((cmd: string) => (cmd === "resolve_wrapped_code_path" ? Promise.reject("ambiguous_path") : Promise.resolve(null)));
    new CodeViewController().mount(document.getElementById("content")!);
    const input = pathInput();
    pasteInto(input, "C:\\sp\n ecs.md");
    pressEnter(input);
    await flush();
    const error = document.querySelector<HTMLElement>(".i-code-error")!;
    expect(error.hidden).toBe(false);
    expect(error.textContent).toContain("nhiều cách nối");
    expect(error.textContent).toContain("Enter");
    expect(invoke.mock.calls.every(([cmd]) => cmd === "resolve_wrapped_code_path")).toBe(true);
    expect(document.querySelector<HTMLElement>(".i-code-raw")!.hidden).toBe(true);
  });

  it("maps resolver not_found to a clear message", async () => {
    invoke.mockImplementation((cmd: string) => (cmd === "resolve_wrapped_code_path" ? Promise.reject("not_found") : Promise.resolve(null)));
    new CodeViewController().mount(document.getElementById("content")!);
    const input = pathInput();
    pasteInto(input, "C:\\sp\necs.md");
    pressEnter(input);
    await flush();
    expect(document.querySelector<HTMLElement>(".i-code-error")!.textContent).toContain("Không tìm thấy file");
  });

  it("does not duplicate the resolve invoke on repeated Enter while in flight", async () => {
    let resolves = 0;
    let release!: (value: string) => void;
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "resolve_wrapped_code_path") {
        resolves += 1;
        return new Promise<string>((resolve) => { release = resolve; });
      }
      return Promise.resolve({ token: "a", fileName: "a.txt", text: "x" });
    });
    new CodeViewController().mount(document.getElementById("content")!);
    const input = pathInput();
    pasteInto(input, "C:\\sp\necs.md");
    pressEnter(input);
    pressEnter(input);
    await flush();
    expect(resolves).toBe(1);
    release("C:\\sp ecs.md");
    await flush();
    expect(invoke.mock.calls.filter(([cmd]) => cmd === "open_code_source")).toHaveLength(1);
    expect(input.value).toBe("C:\\sp ecs.md");
  });
});
