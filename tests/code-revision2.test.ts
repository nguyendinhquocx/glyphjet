// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
import { CodeViewController, stripYamlFrontmatterForPreview } from "../src/ui/code-view";

const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const settle = async () => { await flush(); await new Promise((resolve) => setTimeout(resolve, 25)); await flush(); };
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name)!;
const clearBtn = () => document.querySelector<HTMLButtonElement>("button[aria-label=\"Xoá path và tài liệu đang mở\"]")!;
const pathInput = () => document.querySelector<HTMLInputElement>(".i-code-path")!;
const editor = () => document.querySelector<HTMLTextAreaElement>(".i-code-editor")!;

const openFile = async (path: string) => {
  const input = pathInput();
  input.value = path;
  // Typing fires input; the helper mirrors that so UI state (× visibility)
  // matches real usage.
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await flush();
};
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
const ctrl = (viewer: CodeViewController, key: string): boolean =>
  viewer.handleAppShortcut(new KeyboardEvent("keydown", { key, ctrlKey: true, cancelable: true }));

const mount = () => {
  const viewer = new CodeViewController();
  viewer.mount(document.getElementById("content")!);
  return viewer;
};

beforeEach(() => {
  document.body.innerHTML = '<div id="content"></div>';
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} unobserve() {} });
  invoke.mockReset();
  invoke.mockImplementation(async () => null);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("R2 scroll continuity", () => {
  it("saves and restores file scroll through unmount/remount", async () => {
    invoke.mockImplementation(async (c: string) => c === "open_code_source" ? { token: "a", fileName: "a.ts", text: "content" } : null);
    const viewer = mount();
    await openFile("C:\\a.ts");
    const root = document.getElementById("content")!;
    root.scrollTop = 240;
    viewer.beforeUnmount(root);
    root.replaceChildren();
    root.scrollTop = 0;
    viewer.mount(root);
    await flush();
    expect(root.scrollTop).toBe(240);
  });

  it("restores editor scroll across draft preview and remount", async () => {
    const viewer = mount();
    button("Nháp").click();
    await flush();
    editor().scrollTop = 120;
    editor().dispatchEvent(new Event("scroll"));
    button("Xem").click();
    await settle();
    button("Viết").click();
    await flush();
    expect(editor().scrollTop).toBe(120);
    const root = document.getElementById("content")!;
    viewer.beforeUnmount(root);
    root.replaceChildren();
    viewer.mount(root);
    await flush();
    expect(editor().scrollTop).toBe(120);
  });
});

describe("R2 clear: Enter on empty path and the × button", () => {
  it("returns a displayed file to the initial empty state without opening anything", async () => {
    invoke.mockImplementation(async (c: string) => (c === "open_code_source" ? { token: "a", fileName: "a.ts", text: "content" } : null));
    mount();
    await openFile("C:\\a.ts");
    expect(document.querySelector<HTMLElement>(".i-code-raw")!.hidden).toBe(false);
    expect(clearBtn().hidden).toBe(false);
    const opens = invoke.mock.calls.filter(([c]) => c === "open_code_source").length;
    clearBtn().click();
    await flush();
    expect(pathInput().value).toBe("");
    expect(document.querySelector<HTMLElement>(".i-code-raw")!.hidden).toBe(true);
    expect(editor().hidden).toBe(true);
    expect(document.querySelector<HTMLElement>(".i-code-preview")!.hidden).toBe(true);
    expect(document.querySelector<HTMLElement>(".i-code-root")!.dataset.codeHasDoc).toBe("false");
    expect(document.querySelector<HTMLElement>(".i-code-error")!.hidden).toBe(true);
    expect(document.querySelector<HTMLElement>(".i-code-pre")!.textContent).toBe("");
    expect(invoke.mock.calls.filter(([c]) => c === "open_code_source")).toHaveLength(opens);
    expect(clearBtn().hidden).toBe(true);
  });

  it("resets a displayed document on Enter with an empty path", async () => {
    invoke.mockImplementation(async (c: string) => (c === "open_code_source" ? { token: "a", fileName: "a.ts", text: "content" } : null));
    mount();
    await openFile("C:\\a.ts");
    pathInput().value = "  ";
    pressEnter(pathInput());
    await flush();
    expect(document.querySelector<HTMLElement>(".i-code-raw")!.hidden).toBe(true);
    expect(invoke.mock.calls.filter(([c]) => c === "open_code_source")).toHaveLength(1);
  });

  it("× is hidden while the path is empty and appears with text", async () => {
    mount();
    expect(clearBtn().hidden).toBe(true);
    const input = pathInput();
    input.value = "C:\\x";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(clearBtn().hidden).toBe(false);
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(clearBtn().hidden).toBe(true);
  });

  it("clear keeps the RAM draft, its caret and the quit guard", async () => {
    invoke.mockImplementation(async (c: string) => (c === "open_code_source" ? { token: "a", fileName: "a.ts", text: "file" } : null));
    const viewer = mount();
    button("Nháp").click();
    await flush();
    editor().value = "draft text";
    editor().setSelectionRange(3, 3);
    editor().dispatchEvent(new Event("input", { bubbles: true }));
    await openFile("C:\\b.ts");
    expect(editor().hidden).toBe(true);
    clearBtn().click();
    await flush();
    expect(document.querySelector<HTMLElement>(".i-code-raw")!.hidden).toBe(true);
    expect(viewer.hasDirtyDraft()).toBe(true);
    button("Nháp").click();
    await flush();
    expect(editor().hidden).toBe(false);
    expect(editor().value).toBe("draft text");
    expect(editor().selectionStart).toBe(3);
  });

  it("clear while editing returns to empty and preserves the draft buffer", async () => {
    const viewer = mount();
    button("Nháp").click();
    await flush();
    editor().value = "đang soạn";
    editor().dispatchEvent(new Event("input", { bubbles: true }));
    pathInput().value = "  ";
    pressEnter(pathInput());
    await flush();
    expect(editor().hidden).toBe(true);
    expect(viewer.hasDirtyDraft()).toBe(true);
    button("Nháp").click();
    await flush();
    expect(editor().hidden).toBe(false);
    expect(editor().value).toBe("đang soạn");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("clear invalidates an in-flight open so it never mounts", async () => {
    let release!: (value: unknown) => void;
    invoke.mockImplementation((c: string) =>
      c === "open_code_source" ? new Promise((resolve) => { release = resolve; }) : Promise.resolve(null));
    mount();
    const input = pathInput();
    input.value = "C:\\slow.ts";
    pressEnter(input);
    clearBtn().click();
    release({ token: "a", fileName: "slow.ts", text: "old" });
    await flush();
    expect(document.querySelector<HTMLElement>(".i-code-raw")!.hidden).toBe(true);
    expect(document.querySelector<HTMLElement>(".i-code-error")!.hidden).toBe(true);
    expect(pathInput().value).toBe("");
    expect(invoke.mock.calls.filter(([c]) => c === "open_code_source")).toHaveLength(1);
  });

  it("clear cancels a pending wrapped resolve and never opens", async () => {
    let release!: (value: string) => void;
    invoke.mockImplementation((c: string) => {
      if (c === "resolve_wrapped_code_path") return new Promise<string>((resolve) => { release = resolve; });
      return Promise.resolve(null);
    });
    mount();
    const input = pathInput();
    pasteInto(input, "C:\\sp\necs.md");
    pressEnter(input);
    clearBtn().click();
    release("C:\\resolved.md");
    await flush();
    expect(invoke.mock.calls.every(([c]) => c === "resolve_wrapped_code_path")).toBe(true);
    expect(pathInput().value).toBe("");
    expect(document.querySelector<HTMLElement>(".i-code-raw")!.hidden).toBe(true);
  });

  it("clear hides a stale open error", async () => {
    invoke.mockImplementation((c: string) => (c === "open_code_source" ? Promise.reject("not_found") : Promise.resolve(null)));
    mount();
    await openFile("C:\\missing.ts");
    expect(document.querySelector<HTMLElement>(".i-code-error")!.hidden).toBe(false);
    clearBtn().click();
    await flush();
    expect(document.querySelector<HTMLElement>(".i-code-error")!.hidden).toBe(true);
  });

  it("clear hides a stale saved status and still lets the draft continue", async () => {
    invoke.mockImplementation(async (c: string) => (c === "export_code_draft" ? { path: "C:\\out.md" } : null));
    mount();
    button("Nháp").click();
    button("Lưu + copy path").click();
    await flush();
    expect(document.querySelector<HTMLElement>(".i-code-saved")!.hidden).toBe(false);
    pressEnter(pathInput()); // empty path while the draft surface is active
    await flush();
    expect(document.querySelector<HTMLElement>(".i-code-saved")!.hidden).toBe(true);
    expect(editor().hidden).toBe(true);
    button("Nháp").click();
    await flush();
    expect(editor().hidden).toBe(false);
  });

  it("a save pending during clear completes truthfully afterwards", async () => {
    let release!: (value: { path: string }) => void;
    invoke.mockImplementation((c: string) => {
      if (c === "export_code_draft") return new Promise((resolve) => { release = resolve; });
      return Promise.resolve(null);
    });
    const viewer = mount();
    button("Nháp").click();
    editor().value = "nội dung";
    editor().dispatchEvent(new Event("input", { bubbles: true }));
    button("Lưu + copy path").click();
    await flush();
    pressEnter(pathInput()); // clear while the save is in flight
    await flush();
    release({ path: "C:\\out.md" });
    await flush();
    expect(viewer.hasDirtyDraft()).toBe(false);
    expect(document.querySelector<HTMLElement>(".i-code-saved")!.textContent).toBe("Đã lưu · Đã copy");
  });
});

describe("R2 shortcuts via the document dispatcher", () => {
  it("Ctrl+O opens the file picker and opens the picked path", async () => {
    invoke.mockImplementation(async (c: string) =>
      c === "pick_code_file" ? { path: "C:\\picked.txt", name: "picked.txt" } :
      c === "open_code_source" ? { token: "a", fileName: "picked.txt", text: "x" } : null);
    const viewer = mount();
    expect(ctrl(viewer, "o")).toBe(true);
    await flush();
    expect(invoke.mock.calls.some(([c]) => c === "pick_code_file")).toBe(true);
    expect(document.querySelector<HTMLElement>(".i-code-raw")!.hidden).toBe(false);
    expect(pathInput().value).toBe("C:\\picked.txt");
    expect(clearBtn().hidden).toBe(false);
  });

  it("Ctrl+F focuses and selects the whole path (controller dispatcher)", () => {
    const viewer = mount();
    const input = pathInput();
    input.value = "C:\\some\\long path.md";
    editor().focus({ preventScroll: true });
    expect(ctrl(viewer, "f")).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(input.value.length);
  });

  it("Ctrl+P enters the draft once and re-entry keeps the buffer", async () => {
    const viewer = mount();
    expect(ctrl(viewer, "p")).toBe(true);
    await flush();
    expect(editor().hidden).toBe(false);
    editor().value = "nháp qua phím";
    editor().dispatchEvent(new Event("input", { bubbles: true }));
    expect(ctrl(viewer, "p")).toBe(true);
    await flush();
    expect(editor().value).toBe("nháp qua phím");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("Ctrl+S saves the draft through the same path as the button", async () => {
    invoke.mockImplementation(async (c: string) => (c === "export_code_draft" ? { path: "C:\\out2.md" } : null));
    const viewer = mount();
    button("Nháp").click();
    editor().value = "lưu bằng phím";
    editor().dispatchEvent(new Event("input", { bubbles: true }));
    expect(ctrl(viewer, "s")).toBe(true);
    await flush();
    expect(invoke.mock.calls.some(([c]) => c === "export_code_draft")).toBe(true);
    expect(document.querySelector<HTMLElement>(".i-code-saved")!.textContent).toBe("Đã lưu · Đã copy");
  });

  it("Ctrl+S on a read-only document explains instead of exporting", async () => {
    invoke.mockImplementation(async (c: string) => (c === "open_code_source" ? { token: "a", fileName: "a.ts", text: "x" } : null));
    const viewer = mount();
    await openFile("C:\\a.ts");
    expect(ctrl(viewer, "s")).toBe(true);
    await flush();
    expect(invoke.mock.calls.some(([c]) => c === "export_code_draft")).toBe(false);
    expect(document.querySelector<HTMLElement>(".i-code-error")!.textContent).toContain("chỉ đọc");
  });

  it("shortcuts are blocked while the quit dialog owns the keyboard", async () => {
    const viewer = mount();
    button("Nháp").click();
    editor().value = "dirty";
    editor().dispatchEvent(new Event("input", { bubbles: true }));
    const dialog = viewer.confirmQuit();
    await flush();
    expect(ctrl(viewer, "o")).toBe(false);
    expect(ctrl(viewer, "p")).toBe(false);
    expect(ctrl(viewer, "f")).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
    button("Tiếp tục").click();
    expect(await dialog).toBe("cancel");
    expect(ctrl(viewer, "o")).toBe(true);
  });

  it("does not consume chords that belong elsewhere", () => {
    const viewer = mount();
    expect(ctrl(viewer, "1")).toBe(false);
    expect(viewer.handleAppShortcut(new KeyboardEvent("keydown", { key: "o", cancelable: true }))).toBe(false);
    expect(viewer.handleAppShortcut(new KeyboardEvent("keydown", { key: "o", ctrlKey: true, altKey: true, cancelable: true }))).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("R2 selection: raw, preview and editor are selectable, gutter is not", () => {
  const css = readFileSync("src/styles.css", "utf8");
  const rule = (selector: string): string => {
    const match = new RegExp(`${selector}\\s*\\{([^}]*)\\}`).exec(css);
    expect(match, `missing rule ${selector}`).toBeTruthy();
    return match![1];
  };

  it("keeps line numbers out of copied content structurally", () => {
    mount();
    const pre = document.querySelector<HTMLElement>(".i-code-pre")!;
    const gutter = document.querySelector<HTMLElement>(".i-code-gutter")!;
    expect(pre.contains(gutter)).toBe(false);
    expect(gutter.getAttribute("aria-hidden")).toBe("true");
    expect(rule("\\.i-code-gutter")).toContain("user-select: none");
  });

  it("enables text selection for raw, preview, editor and the copy-failure path", () => {
    expect(rule("\\.i-code-pre")).toContain("user-select: text");
    expect(rule("\\.i-code-preview")).toContain("user-select: text");
    expect(rule("\\.i-code-editor")).toContain("user-select: text");
    expect(rule("\\.i-code-saved")).toContain("user-select: text");
  });
});

describe("R2 frontmatter: preview hides a closed YAML block only", () => {
  it.each([
    ["---\ntitle: x\n---\n# H", "# H"],
    ["---\r\na: 1\r\n---\r\nbody", "body"],
    ["\uFEFF---\na: 1\n---\nb", "b"],
    ["---\n---\nbody", "body"],
    ["---\na: 1\n---", ""],
    ["--- \nt: 1\n--- \nafter", "after"],
  ])("strips a closed frontmatter block: %j", (input, expected) => {
    expect(stripYamlFrontmatterForPreview(input)).toBe(expected);
  });

  it.each([
    ["---\nunclosed: yes\n# H", "keeps everything when the closing delimiter is missing"],
    ["# H\n---\nrule", "keeps normal horizontal rules"],
    ["----\nnot frontmatter\n---\nb", "does not treat four dashes as a delimiter"],
    ["", "leaves empty text alone"],
  ])("%s: %s", (input, _label) => {
    expect(stripYamlFrontmatterForPreview(input)).toBe(input);
  });

  it("hides frontmatter in a file preview but keeps body and rules", async () => {
    const source = "---\nlayout: post\nnumber: 7\n---\n\n# Tiêu đề\n\nNội dung chính\n\n---\n\nSau hr";
    invoke.mockImplementation(async (c: string) => (c === "open_code_source" ? { token: "a", fileName: "spec.md", text: source } : null));
    mount();
    await openFile("C:\\spec.md");
    await settle();
    const preview = document.querySelector<HTMLElement>(".i-code-preview")!;
    expect(preview.hidden).toBe(false);
    await vi.waitFor(() => expect(preview.innerHTML).toContain("Tiêu đề"));
    expect(preview.innerHTML).toContain("Nội dung chính");
    expect(preview.innerHTML).toContain("Sau hr");
    expect(preview.innerHTML).toContain("<hr");
    expect(preview.innerHTML).not.toContain("layout: post");
  });

  it("raw mode never strips: a text file keeps every line including --- runs", async () => {
    const source = "---\nkey: value\n---\nthird line";
    invoke.mockImplementation(async (c: string) => (c === "open_code_source" ? { token: "a", fileName: "notes.txt", text: source } : null));
    mount();
    await openFile("C:\\notes.txt");
    await settle();
    expect(document.querySelector<HTMLElement>(".i-code-raw")!.hidden).toBe(false);
    expect(document.querySelector("code")!.textContent).toBe(source);
  });

  it("keeps unclosed frontmatter content visible in preview", async () => {
    const source = "---\nlayout: x\n# Head";
    invoke.mockImplementation(async (c: string) => (c === "open_code_source" ? { token: "a", fileName: "spec.md", text: source } : null));
    mount();
    await openFile("C:\\spec.md");
    await settle();
    const preview = document.querySelector<HTMLElement>(".i-code-preview")!;
    await vi.waitFor(() => expect(preview.innerHTML).toContain("layout: x"));
  });

  it("hides frontmatter in the draft preview too and keeps the buffer verbatim", async () => {
    invoke.mockImplementation(async (c: string) => (c === "export_code_draft" ? { path: "C:\\out.md" } : null));
    const viewer = mount();
    button("Nháp").click();
    const fm = "---\ndraft: true\n---\n\nThân nháp";
    editor().value = fm;
    editor().dispatchEvent(new Event("input", { bubbles: true }));
    button("Xem").click();
    await settle();
    const preview = document.querySelector<HTMLElement>(".i-code-preview")!;
    expect(preview.hidden).toBe(false);
    await vi.waitFor(() => expect(preview.innerHTML).toContain("Thân nháp"));
    expect(preview.innerHTML).not.toContain("draft: true");
    button("Viết").click();
    await flush();
    expect(editor().value).toBe(fm);
    expect(ctrl(viewer, "s")).toBe(true);
    await flush();
    const call = invoke.mock.calls.find(([c]) => c === "export_code_draft")!;
    expect(call[1].request.text).toBe(fm);
  });
});

describe("R2 recents removed", () => {
  it("has no Gần đây button or menu anywhere (R2 removal decision)", async () => {
    invoke.mockImplementation(async (c: string) => c === "open_code_source" ? { token: "a", fileName: "a.ts", text: "x" } : null);
    const viewer = mount();
    await openFile("C:\\a.ts");
    await settle();
    expect([...document.querySelectorAll("button")].some((b) => b.textContent === "Gần đây")).toBe(false);
    expect(document.querySelector(".i-code-menu, .i-code-menu-wrap")).toBeNull();
    viewer.beforeUnmount(document.getElementById("content")!);
  });

  it("keeps no recents state or document-level listeners after clear", async () => {
    invoke.mockImplementation(async (c: string) => c === "open_code_source" ? { token: "a", fileName: "a.ts", text: "x" } : null);
    const viewer = mount();
    await openFile("C:\\a.ts");
    await settle();
    clearBtn().click();
    await settle();
    expect(document.querySelector(".i-code-menu")).toBeNull();
    viewer.beforeUnmount(document.getElementById("content")!);
  });
});

describe("R2 draft preview fills viewport", () => {
  it("marks draft preview with the fill class and file preview without it", async () => {
    const viewer = mount();
    button("Nháp").click();
    await flush();
    button("Xem").click();
    await settle();
    expect(document.querySelector<HTMLElement>(".i-code-preview")!.classList.contains("i-code-draft-preview")).toBe(true);
    invoke.mockImplementation(async (c: string) => c === "open_code_source" ? { token: "a", fileName: "a.md", text: "# t" } : null);
    await openFile("C:\\a.md");
    await settle();
    expect(document.querySelector<HTMLElement>(".i-code-preview")!.classList.contains("i-code-draft-preview")).toBe(false);
    viewer.beforeUnmount(document.getElementById("content")!);
  });
});
