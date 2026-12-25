// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LastPdf } from "../src/types";
import { buildLastPdfProgress } from "../src/pdf-state";
import { installPdfKeyboard, PdfViewController } from "../src/ui/pdf-view";

const viewers: PdfViewController[] = [];

interface ViewerOverrides {
  resolveProgress?: (path: string) => LastPdf | null;
  flushProgress?: () => void;
  onProgress?: (progress: LastPdf | null) => void;
  onDocumentChange?: () => void;
  loadPdfJs?: () => Promise<unknown>;
}

function createViewer(
  readFile: (path: string) => Promise<ArrayBuffer | Uint8Array>,
  overrides: ViewerOverrides = {}
): PdfViewController {
  const viewer = new PdfViewController({
    readFile,
    pickFile: async () => null,
    resolveProgress: overrides.resolveProgress ?? (() => null),
    flushProgress: overrides.flushProgress ?? (() => {}),
    onProgress: overrides.onProgress ?? (() => {}),
    onDocumentChange: overrides.onDocumentChange ?? (() => {}),
    loadPdfJs: overrides.loadPdfJs as never,
  });
  viewers.push(viewer);
  return viewer;
}

afterEach(() => {
  for (const viewer of viewers.splice(0)) viewer.unmount();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("PDF empty and missing-file states", () => {
  it("shows one clear next action and the drop hint when no file is saved", () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    createViewer(() => Promise.reject(new Error("should not read without saved progress"))).mount(root, null);

    expect(root.querySelector(".i-pdf-empty button")?.textContent).toBe("Chọn file PDF");
    expect(root.querySelector(".i-pdf-empty-hint")?.textContent).toBe(
      "hoặc kéo-thả file PDF vào cửa sổ"
    );
  });

  it("keeps the basename and recovery action when the saved file is missing", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const viewer = createViewer(() => Promise.reject("not_found"));
    const saved = buildLastPdfProgress("C:/docs/missing-notes.pdf", 12, 0.5, 1.25);
    viewer.mount(root, saved);

    await vi.waitFor(() => {
      expect(root.textContent).toContain("File không còn tồn tại");
    });
    expect(root.querySelector(".i-pdf-missing-name")?.textContent).toBe("missing-notes.pdf");
    expect(root.querySelector(".i-pdf-empty button")?.textContent).toBe("Chọn file khác");

    viewer.noteRejectedDrop();
    expect(root.textContent).toContain("File không còn tồn tại");
    expect(root.querySelector(".i-pdf-missing-name")?.textContent).toBe("missing-notes.pdf");
    expect(root.querySelector(".i-pdf-empty button")?.textContent).toBe("Chọn file khác");
    expect(root.querySelector(".i-pdf-empty-hint")?.textContent).toBe("Chỉ nhận file PDF");
  });
});

describe("PDF race, progress and remount regressions", () => {
  it("flushes progress before lookup and serializes overlapping openPath calls", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const order: string[] = [];
    let releaseFirst: () => void = () => {};
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const viewer = createViewer(async (path) => {
      order.push(`read:${path}`);
      if (path.endsWith("a.pdf")) await firstGate;
      throw new Error("bad_pdf");
    }, {
      flushProgress: () => order.push("flush"),
      resolveProgress: (path) => {
        order.push(`lookup:${path}`);
        return null;
      },
    });
    (viewer as unknown as { pdfDocument: unknown }).pdfDocument = {};

    const first = viewer.openPath("C:/docs/a.pdf");
    await vi.waitFor(() => expect(order).toContain("read:C:/docs/a.pdf"));
    const second = viewer.openPath("C:/docs/b.pdf");
    expect(order).not.toContain("lookup:C:/docs/b.pdf");
    releaseFirst();
    await Promise.all([first, second]);

    expect(order.indexOf("flush")).toBeLessThan(order.indexOf("lookup:C:/docs/a.pdf"));
    expect(order.indexOf("lookup:C:/docs/b.pdf")).toBeGreaterThan(order.indexOf("read:C:/docs/a.pdf"));
    expect(order.indexOf("read:C:/docs/b.pdf")).toBeGreaterThan(order.indexOf("lookup:C:/docs/b.pdf"));
  });

  it("does not let a stale render sequence replace the newest canvas", async () => {
    const pageResolvers: Array<(page: ReturnType<typeof fakePdfPage>) => void> = [];
    const pdfDocument = {
      numPages: 1,
      getPage: () => new Promise<ReturnType<typeof fakePdfPage>>((resolve) => pageResolvers.push(resolve)),
    };
    class FakeTextLayer {
      cancel = vi.fn();
      constructor(_options: unknown) {}
      render(): Promise<void> { return Promise.resolve(); }
    }
    const viewer = createViewer(async () => new Uint8Array(), {
      loadPdfJs: async () => ({ TextLayer: FakeTextLayer }),
    });
    const root = document.createElement("div");
    const stack = document.createElement("div");
    const element = document.createElement("div");
    document.body.append(root);
    root.append(stack);
    stack.append(element);
    Object.defineProperty(root, "clientWidth", { configurable: true, value: 600 });
    const slot = {
      pageNumber: 1,
      element,
      generation: 0,
      renderSeq: 0,
      loadingScale: null,
      renderedScale: null,
      renderTask: null,
      textRenderer: null,
      page: null,
    };
    const state = viewer as unknown as {
      root: HTMLElement;
      stack: HTMLDivElement;
      slots: typeof slot[];
      pdfDocument: unknown;
      pageCount: number;
      currentPage: number;
      fitWidth: boolean;
      zoom: number;
      pageSizes: Map<number, { width: number; height: number }>;
      renderSlot: (slot: typeof slot) => Promise<void>;
    };
    Object.assign(state, {
      root,
      stack,
      slots: [slot],
      pdfDocument,
      pageCount: 1,
      currentPage: 1,
      fitWidth: false,
      zoom: 1,
      pageSizes: new Map([[1, { width: 600, height: 800 }]]),
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);

    const stalePage = fakePdfPage();
    const latestPage = fakePdfPage();
    const staleRender = state.renderSlot(slot);
    await Promise.resolve();
    const latestRender = state.renderSlot(slot);
    await Promise.resolve();
    expect(pageResolvers).toHaveLength(2);
    pageResolvers[1]!(latestPage);
    await latestRender;
    const latestSurface = element.querySelector(".i-pdf-page-surface");
    pageResolvers[0]!(stalePage);
    await staleRender;

    expect(element.querySelector(".i-pdf-page-surface")).toBe(latestSurface);
    expect(latestSurface?.classList.contains("i-pdf-page-surface-pending")).toBe(false);
    expect(stalePage.cleanup).toHaveBeenCalledOnce();
    expect(latestPage.cleanup).not.toHaveBeenCalled();
  });

  it("skips page re-anchor while CSS interim zoom makes bounding rects visual-space", () => {
    const root = document.createElement("div");
    const stack = document.createElement("div");
    const slotElement = document.createElement("div");
    document.body.append(root);
    root.append(stack);
    stack.append(slotElement);
    Object.defineProperty(root, "clientHeight", { configurable: true, value: 400 });
    Object.defineProperty(slotElement, "offsetHeight", { configurable: true, value: 800 });
    root.scrollTop = 100;
    root.getBoundingClientRect = () => ({ top: 0, bottom: 400, height: 400 } as DOMRect);
    slotElement.getBoundingClientRect = () => ({ top: 0, bottom: 800, height: 800 } as DOMRect);
    stack.style.setProperty("--pdf-zoom-interim", "1.2");
    const viewer = createViewer(async () => new Uint8Array());
    const state = viewer as unknown as {
      root: HTMLElement;
      stack: HTMLDivElement;
      slots: Array<{ element: HTMLDivElement }>;
      restorePageAnchor: (page: number, ratio: number) => void;
    };
    Object.assign(state, { root, stack, slots: [{ element: slotElement }] });

    state.restorePageAnchor(1, 0.5);
    expect(root.scrollTop).toBe(100);
    stack.style.removeProperty("--pdf-zoom-interim");
    state.restorePageAnchor(1, 0.5);
    expect(root.scrollTop).toBe(300);
  });

  it("captures the viewport-center ratio inside the current page", () => {
    const root = document.createElement("div");
    const slotElement = document.createElement("div");
    document.body.append(root);
    root.append(slotElement);
    Object.defineProperty(root, "clientHeight", { configurable: true, value: 600 });
    Object.defineProperty(root, "scrollHeight", { configurable: true, value: 1600 });
    root.scrollTop = 500;
    root.getBoundingClientRect = () => ({ top: 100, bottom: 700, height: 600 } as DOMRect);
    slotElement.getBoundingClientRect = () => ({ top: 300, bottom: 700, height: 400 } as DOMRect);
    const viewer = createViewer(async () => new Uint8Array());
    Object.assign(viewer as unknown as Record<string, unknown>, {
      root,
      pdfDocument: {},
      documentPath: "C:/docs/mixed.pdf",
      currentPage: 1,
      pageCount: 2,
      slots: [{ pageNumber: 1, element: slotElement }],
      fitWidth: false,
      zoom: 1.25,
    });

    expect(viewer.getProgressSnapshot()).toMatchObject({
      path: "C:/docs/mixed.pdf",
      page: 1,
      scroll_ratio: 0.5,
      page_ratio: 0.25,
      page_x_ratio: 0.5,
      zoom: 1.25,
    });
  });

  it("restores and captures the horizontal viewport-center anchor (J29)", () => {
    const root = document.createElement("div");
    const stack = document.createElement("div");
    const slotElement = document.createElement("div");
    document.body.append(root);
    root.append(stack);
    stack.append(slotElement);
    Object.defineProperty(root, "clientWidth", { configurable: true, value: 600 });
    Object.defineProperty(root, "scrollWidth", { configurable: true, value: 1300 });
    root.getBoundingClientRect = () => ({ left: 0, right: 600, width: 600 } as DOMRect);
    slotElement.getBoundingClientRect = () => ({ left: -root.scrollLeft } as DOMRect);
    const viewer = createViewer(async () => new Uint8Array());
    const state = viewer as unknown as {
      root: HTMLElement;
      slots: Array<{ pageNumber: number; element: HTMLElement }>;
      pageSizes: Map<number, { width: number; height: number }>;
      fitWidth: boolean;
      zoom: number;
      stackWidth: () => number;
      restorePageXAnchor: (page: number, ratio: number) => void;
      pageXRatioForPage: (page: number) => number;
    };
    Object.assign(state, {
      root,
      slots: [{ pageNumber: 1, element: slotElement }],
      pageSizes: new Map([[1, { width: 300, height: 400 }]]),
      fitWidth: false,
      zoom: 4,
      stackWidth: () => 1200,
    });

    state.restorePageXAnchor(1, 0.75);
    expect(root.scrollLeft).toBe(600);
    expect(state.pageXRatioForPage(1)).toBeCloseTo(0.75, 5);
  });

  it("keeps remounted toolbar references and leaves one viewer tab stop", () => {
    const root = document.createElement("div");
    const chrome = document.createElement("div");
    document.body.append(root, chrome);
    Object.defineProperty(root, "clientWidth", { configurable: true, value: 600 });
    Object.defineProperty(root, "clientHeight", { configurable: true, value: 400 });
    const viewer = createViewer(async () => new Uint8Array());
    viewer.createToolbar();
    const currentToolbar = viewer.createToolbar();
    chrome.append(currentToolbar);
    const state = viewer as unknown as {
      pdfDocument: unknown;
      pageCount: number;
      currentPage: number;
      pageAtViewportCenter: () => number;
      renderNearbyPages: () => void;
      updateToolbar: () => void;
    };
    state.pdfDocument = { numPages: 3 };
    state.pageCount = 3;
    state.currentPage = 2;
    state.pageAtViewportCenter = () => 2;
    state.renderNearbyPages = () => {};

    viewer.mount(root, null);

    const label = currentToolbar.querySelector(".i-pager-label");
    expect(label?.textContent).toBe("2 / 3");
    expect(currentToolbar.querySelector<HTMLButtonElement>("[aria-label='Previous page']")?.disabled).toBe(false);
    const nextButton = currentToolbar.querySelector<HTMLButtonElement>("[aria-label='Next page']")!;
    expect(nextButton.disabled).toBe(false);
    expect(document.activeElement).toBe(root.querySelector(".i-pdf-stack"));
    const groups = currentToolbar.querySelectorAll(".i-pdf-bar-group");
    expect(groups[1]?.classList.contains("i-pdf-bar-actions")).toBe(true);
    expect(Array.from(groups[1]!.querySelectorAll("button"), (button) => button.getAttribute("aria-label"))).toEqual([
      "Thu nhỏ (hoặc Ctrl+lăn)",
      "Fit page width",
      "Phóng to (hoặc Ctrl+lăn)",
      "Mở file PDF",
    ]);
    nextButton.focus();
    state.currentPage = 1;
    state.updateToolbar();
    expect(currentToolbar.querySelector(".i-pager-label")).toBe(label);
    expect(label?.textContent).toBe("1 / 3");
    expect(document.activeElement).toBe(nextButton);
    expect(root.hasAttribute("tabindex")).toBe(false);
    expect(root.querySelector(".i-pdf-stack")?.getAttribute("tabindex")).toBe("0");
  });

  it("guards PDF keyboard handling for defaultPrevented, modifiers, modal, inactive and controls", () => {
    const calls = {
      page: vi.fn(),
      pixels: vi.fn(),
      viewport: vi.fn(),
      end: vi.fn(),
    };
    let active = true;
    let modal = false;
    installPdfKeyboard({
      viewer: {
        goToRelativePage: calls.page,
        scrollByPixels: calls.pixels,
        scrollByViewport: calls.viewport,
        scrollToDocumentEnd: calls.end,
      } as unknown as PdfViewController,
      isActive: () => active,
      isModalOpen: () => modal,
    });
    const send = (target: HTMLElement, key: string, modifiers: KeyboardEventInit = {}): KeyboardEvent => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers });
      target.dispatchEvent(event);
      return event;
    };

    const left = send(document.body, "ArrowLeft");
    expect(left.defaultPrevented).toBe(true);
    expect(calls.page).toHaveBeenLastCalledWith(-1);
    calls.page.mockClear();

    const alreadyHandled = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true });
    alreadyHandled.preventDefault();
    document.body.dispatchEvent(alreadyHandled);
    expect(calls.page).not.toHaveBeenCalled();
    expect(send(document.body, "ArrowRight", { shiftKey: true }).defaultPrevented).toBe(false);

    const button = document.createElement("button");
    document.body.append(button);
    expect(send(button, " ").defaultPrevented).toBe(false);
    active = false;
    expect(send(document.body, "ArrowDown").defaultPrevented).toBe(false);
    active = true;
    modal = true;
    expect(send(document.body, "ArrowDown").defaultPrevented).toBe(false);
    modal = false;
    const input = document.createElement("input");
    document.body.append(input);
    expect(send(input, "ArrowDown").defaultPrevented).toBe(false);
    expect(calls.pixels).not.toHaveBeenCalled();
  });

  it("bases interim zoom on the displayed canvas and clamps both bounds", () => {
    vi.useFakeTimers();
    const root = document.createElement("div");
    const stack = document.createElement("div");
    document.body.append(root);
    root.append(stack);
    const viewer = createViewer(async () => new Uint8Array());
    const state = viewer as unknown as {
      root: HTMLElement;
      stack: HTMLDivElement;
      zoom: number;
      fitWidth: boolean;
      displayedScale: number | null;
    };
    Object.assign(state, { root, stack, zoom: 1, fitWidth: false, displayedScale: 1 });

    viewer.zoomStep(0.1);
    expect(stack.style.getPropertyValue("--pdf-zoom-interim")).toBe("1.1");
    vi.advanceTimersByTime(80);
    viewer.zoomStep(0.1);
    expect(stack.style.getPropertyValue("--pdf-zoom-interim")).toBe("1.2");

    state.zoom = 0.5;
    state.displayedScale = 0.5;
    viewer.zoomStep(-0.1);
    expect(state.zoom).toBe(0.5);
    state.zoom = 2.9;
    state.displayedScale = 2.9;
    viewer.zoomStep(0.1);
    expect(state.zoom).toBe(3);
    viewer.zoomStep(0.1);
    expect(state.zoom).toBe(3);
  });
});

function fakePdfPage() {
  return {
    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale, scale }),
    streamTextContent: () => ({}),
    render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
    cleanup: vi.fn(),
  };
}
