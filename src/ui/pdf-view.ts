import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  PDFPageProxy,
  RenderTask,
  TextLayer,
} from "pdfjs-dist";
import {
  buildLastPdfProgress,
  clampPdfPage,
  clampPdfScrollRatio,
  clampPdfZoom,
  isPdfPath,
} from "../pdf-state";
import type { LastPdf } from "../types";

const PAGE_GAP = 12;
const RENDER_BUFFER_PAGES = 2;
const DEFAULT_PAGE_SIZE = { width: 612, height: 792 };

export function clampPdfPageRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0;
  return Math.min(1, Math.max(0, ratio));
}

export function pageAnchorScrollTop(pageTop: number, pageHeight: number, pageRatio: number, viewportHeight: number): number {
  return Math.max(0, pageTop + clampPdfPageRatio(pageRatio) * pageHeight - viewportHeight / 2);
}

/** J29: scrollLeft để giữ điểm x-ratio của trang tại giữa viewport (anchor ngang). */
export function pageXAnchorScrollLeft(pageLeft: number, pageWidth: number, xRatio: number, viewportWidth: number): number {
  return Math.max(0, pageLeft + clampPdfPageRatio(xRatio) * pageWidth - viewportWidth / 2);
}

export interface PdfPageGeometry {
  top: number;
  height: number;
}

/** Return the 1-based first/last page intersecting the scroll viewport. */
export function visiblePdfPageRange(
  pages: readonly PdfPageGeometry[],
  scrollTop: number,
  viewportHeight: number
): { first: number; last: number } | null {
  if (!Number.isFinite(scrollTop) || !Number.isFinite(viewportHeight) || viewportHeight <= 0) return null;
  const viewportBottom = scrollTop + viewportHeight;
  let first = 0;
  let last = 0;
  pages.forEach(({ top, height }, index) => {
    if (!Number.isFinite(top) || !Number.isFinite(height) || height <= 0) return;
    if (top < viewportBottom && top + height > scrollTop) {
      const page = index + 1;
      if (first === 0) first = page;
      last = page;
    }
  });
  return first === 0 ? null : { first, last };
}

type PdfJsModule = typeof import("pdfjs-dist");

interface PdfFileChoice {
  path: string;
  name: string;
}

interface PdfViewOptions {
  readFile: (path: string) => Promise<ArrayBuffer | Uint8Array>;
  pickFile: () => Promise<PdfFileChoice | null>;
  /** J27: tiến độ đã nhớ của path (quay lại file cũ restore đúng chỗ). */
  resolveProgress: (path: string) => LastPdf | null;
  /** Flush debounce progress hiện tại trước khi lookup history path đích. */
  flushProgress: () => void;
  /** Optional module seam so render races can be tested without a WebView worker. */
  loadPdfJs?: () => Promise<PdfJsModule>;
  onProgress: (progress: LastPdf | null) => void;
  onDocumentChange: () => void;
}

interface PageSize {
  width: number;
  height: number;
}

interface PageSlot {
  pageNumber: number;
  element: HTMLDivElement;
  generation: number;
  renderSeq: number;
  loadingScale: number | null;
  renderedScale: number | null;
  renderTask: RenderTask | null;
  textRenderer: TextLayer | null;
  page: PDFPageProxy | null;
}

interface ToolbarElements {
  previous: HTMLButtonElement;
  next: HTMLButtonElement;
  label: HTMLElement;
  fit: HTMLButtonElement;
  open: HTMLButtonElement;
}

let pdfJsPromise: Promise<PdfJsModule> | null = null;

async function loadPdfJs(): Promise<PdfJsModule> {
  pdfJsPromise ??= Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]).then(([pdfjs, worker]) => {
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    return pdfjs;
  });
  return pdfJsPromise;
}

function fileNameFromPath(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

function isCancelled(error: unknown): boolean {
  return error instanceof Error && error.name === "RenderingCancelledException";
}

const PDF_NAV_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  " ",
  "PageUp",
  "PageDown",
  "Home",
  "End",
]);

export class PdfViewController {
  private root: HTMLElement | null = null;
  private stack: HTMLDivElement | null = null;
  private slots: PageSlot[] = [];
  private pdfDocument: PDFDocumentProxy | null = null;
  private loadingTask: PDFDocumentLoadingTask | null = null;
  private readonly pageSizes = new Map<number, PageSize>();
  private documentPath: string | null = null;
  private documentName = "";
  private pageCount = 0;
  private currentPage = 1;
  private scrollRatio = 0;
  private pageRatio = 0;
  private pageXRatio = 0.5;
  private zoom = 1;
  private displayedScale: number | null = null;
  private fitWidth = true;
  private isLoading = false;
  private loadStartedAt = 0;
  private loadToken = 0;
  private openQueue: Promise<unknown> = Promise.resolve();
  private renderSeqCounter = 0;
  private loadingTimer: number | null = null;
  private scrollFrame: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private toolbar: ToolbarElements | null = null;
  private emptyButton: HTMLButtonElement | null = null;
  private invalidDrop = false;
  private zoomApplyTimer: number | null = null;

  constructor(private readonly options: PdfViewOptions) {}

  get hasDocument(): boolean {
    return this.pdfDocument !== null;
  }

  mount(root: HTMLElement, savedProgress: LastPdf | null): void {
    this.unmount();
    this.root = root;
    root.classList.add("i-pdf-content");
    root.tabIndex = 0;
    root.setAttribute("aria-label", "PDF viewer");

    if (this.pdfDocument) {
      this.buildStack();
      return;
    }
    if (this.isLoading) {
      this.renderLoadingIfDue();
      return;
    }
    if (savedProgress && isPdfPath(savedProgress.path)) {
      void this.openPath(savedProgress.path, savedProgress);
      return;
    }
    this.renderEmpty("none");
  }

  unmount(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.root) {
      this.root.removeEventListener("scroll", this.onScroll);
      this.root.removeEventListener("wheel", this.onWheel);
    }
    if (this.scrollFrame !== null) {
      window.cancelAnimationFrame(this.scrollFrame);
      this.scrollFrame = null;
    }
    if (this.zoomApplyTimer !== null) {
      window.clearTimeout(this.zoomApplyTimer);
      this.zoomApplyTimer = null;
    }
    for (const slot of this.slots) this.clearSlot(slot);
    this.slots = [];
    this.stack = null;
    this.root?.classList.remove("i-pdf-content");
    this.root?.removeAttribute("tabindex");
    this.root?.removeAttribute("aria-label");
    this.root = null;
  }

  createToolbar(): HTMLElement {
    const bar = document.createElement("div");
    bar.className = "i-pdf-bar";
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "PDF controls");

    const pageControls = document.createElement("div");
    pageControls.className = "i-pdf-bar-group";
    const previous = this.createBarButton("‹", "Previous page", () => this.goToPage(this.currentPage - 1));
    const next = this.createBarButton("›", "Next page", () => this.goToPage(this.currentPage + 1));
    const label = document.createElement("span");
    label.className = "i-pager-label";
    label.setAttribute("aria-live", "polite");
    pageControls.append(previous, next, label);

    const fileControls = document.createElement("div");
    fileControls.className = "i-pdf-bar-group i-pdf-bar-actions";
    // J26 (UAT owner 2026-12-25): nút −/+ cho discoverability — Ctrl+wheel vẫn là đường chính.
    const zoomOut = this.createBarButton("−", "Thu nhỏ (hoặc Ctrl+lăn)", () => this.zoomStep(-0.1));
    const zoomIn = this.createBarButton("+", "Phóng to (hoặc Ctrl+lăn)", () => this.zoomStep(0.1));
    const fit = this.createBarButton("Fit", "Fit page width", () => this.resetFitWidth());
    const open = this.createBarButton("Mở file", "Mở file PDF", () => void this.pickAndOpen());
    fileControls.append(zoomOut, fit, zoomIn, open);
    bar.append(pageControls, fileControls);

    this.toolbar = { previous, next, label, fit, open };
    this.updateToolbar();
    return bar;
  }

  getProgressSnapshot(): LastPdf | null {
    if (!this.pdfDocument || !this.documentPath) return null;
    if (this.root) this.currentPage = this.pageAtViewportCenter();
    this.scrollRatio = this.currentScrollRatio();
    this.pageRatio = this.currentPageRatio();
    this.pageXRatio = this.currentPageXRatio();
    return buildLastPdfProgress(
      this.documentPath,
      this.currentPage,
      this.scrollRatio,
      this.currentScale(),
      this.pageRatio,
      this.pageXRatio
    );
  }

  focusLanding(): void {
    if (this.stack) {
      this.stack.focus({ preventScroll: true });
    } else if (this.emptyButton) {
      this.emptyButton.focus({ preventScroll: true });
    } else {
      this.root?.focus({ preventScroll: true });
    }
  }

  scrollByPixels(delta: number): void {
    if (!this.root) return;
    this.root.scrollTop = Math.max(
      0,
      Math.min(this.root.scrollHeight - this.root.clientHeight, this.root.scrollTop + delta)
    );
    this.updateViewportState();
  }

  scrollByViewport(direction: -1 | 1): void {
    if (!this.root) return;
    this.scrollByPixels(direction * Math.max(1, this.root.clientHeight * 0.9));
  }

  scrollToDocumentEnd(end: "start" | "end"): void {
    if (!this.root) return;
    this.root.scrollTop = end === "start" ? 0 : this.root.scrollHeight;
    this.updateViewportState();
  }

  goToRelativePage(delta: number): void {
    this.goToPage(this.currentPage + delta);
  }

  goToPage(requestedPage: number): void {
    if (!this.root || !this.slots.length) return;
    const page = clampPdfPage(requestedPage, this.pageCount);
    const slot = this.slots[page - 1];
    if (!slot) return;

    const rootRect = this.root.getBoundingClientRect();
    const top = slot.element.getBoundingClientRect().top - rootRect.top + this.root.scrollTop;
    this.currentPage = page;
    this.root.scrollTop = top;
    this.updateViewportState();
  }

  zoomByWheel(deltaY: number): void {
    this.zoomStep(deltaY < 0 ? 0.1 : -0.1);
  }

  zoomStep(delta: number): void {
    const currentScale = this.currentScale();
    const nextScale = clampPdfZoom(Math.round((currentScale + delta) * 10) / 10);
    if (nextScale === currentScale) return;
    const displayedScale = this.displayedScale ?? currentScale;
    this.fitWidth = false;
    this.zoom = nextScale;
    // ui-flow §3a: preview luôn tính từ canvas cũ, không cộng lệch qua từng keypress.
    this.stack?.style.setProperty("--pdf-zoom-interim", String(nextScale / displayedScale));
    if (this.zoomApplyTimer !== null) window.clearTimeout(this.zoomApplyTimer);
    this.zoomApplyTimer = window.setTimeout(() => {
      this.zoomApplyTimer = null;
      if (this.root) this.applyLayoutPreservingProgress();
    }, 150);
  }

  resetFitWidth(): void {
    if (!this.pdfDocument || this.fitWidth) return;
    this.fitWidth = true;
    this.displayedScale = null;
    this.applyLayoutPreservingProgress();
  }

  noteRejectedDrop(): void {
    if (this.pdfDocument) return;
    this.invalidDrop = true;
    if (!this.root || this.isLoading) return;
    const empty = this.root.querySelector<HTMLElement>(".i-pdf-empty");
    if (empty?.querySelector(".i-empty")) {
      let hint = empty.querySelector<HTMLElement>(".i-pdf-empty-hint");
      if (!hint) {
        hint = document.createElement("div");
        hint.className = "i-pdf-empty-hint";
        empty.appendChild(hint);
      }
      hint.textContent = "Chỉ nhận file PDF";
      return;
    }
    this.renderEmpty("none");
  }

  openPath(path: string, restoreProgress: LastPdf | null = null): Promise<boolean> {
    if (!isPdfPath(path)) {
      this.noteRejectedDrop();
      return Promise.resolve(false);
    }
    const run = this.openQueue.then(() => this.openPathInner(path, restoreProgress));
    this.openQueue = run.then(() => undefined, () => undefined);
    return run;
  }

  private async openPathInner(path: string, restoreProgress: LastPdf | null): Promise<boolean> {
    if (this.pdfDocument) this.options.flushProgress();
    // J27: tiến độ của file cũ — flush trước lookup để mở lại file đang đọc không lấy snapshot cũ.
    const progress = restoreProgress ?? this.options.resolveProgress(path);

    const token = ++this.loadToken;
    this.invalidDrop = false;
    this.displayedScale = null;
    this.clearLoadingTimer();
    this.isLoading = true;
    this.loadStartedAt = Date.now();
    this.documentPath = path;
    this.documentName = fileNameFromPath(path);
    this.currentPage = progress ? Math.max(1, progress.page) : 1;
    this.scrollRatio = progress ? clampPdfScrollRatio(progress.scroll_ratio) : 0;
    this.pageRatio = progress ? clampPdfPageRatio(progress.page_ratio) : 0;
    this.pageXRatio = progress
      ? (Number.isFinite(progress.page_x_ratio) ? clampPdfPageRatio(progress.page_x_ratio) : 0.5)
      : 0.5;
    this.zoom = progress ? clampPdfZoom(progress.zoom) : 1;
    this.fitWidth = progress === null;
    this.pageSizes.clear();

    await this.destroyDocument();
    if (token !== this.loadToken) return false;
    this.clearMountedContent();
    this.options.onDocumentChange();
    this.loadingTimer = window.setTimeout(() => this.renderLoadingIfDue(), 2000);

    try {
      const bytes = await this.options.readFile(path);
      if (token !== this.loadToken) return false;
      const pdfjs = await loadPdfJs();
      if (token !== this.loadToken) return false;
      const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      const loadingTask = pdfjs.getDocument({ data, wasmUrl: "/pdfjs/wasm/" });
      this.loadingTask = loadingTask;
      const pdfDocument = await loadingTask.promise;
      if (token !== this.loadToken) return false;

      this.pdfDocument = pdfDocument;
      this.pageCount = pdfDocument.numPages;
      const firstPage = await pdfDocument.getPage(1);
      if (token !== this.loadToken) return false;
      const firstViewport = firstPage.getViewport({ scale: 1 });
      this.pageSizes.set(1, { width: firstViewport.width, height: firstViewport.height });
      this.currentPage = clampPdfPage(this.currentPage, this.pageCount);
      if (this.currentPage !== 1) {
        const anchorPage = await pdfDocument.getPage(this.currentPage);
        if (token !== this.loadToken) return false;
        const anchorViewport = anchorPage.getViewport({ scale: 1 });
        this.pageSizes.set(this.currentPage, { width: anchorViewport.width, height: anchorViewport.height });
      }
      this.isLoading = false;
      this.clearLoadingTimer();
      this.options.onDocumentChange();
      if (this.root) this.buildStack();
      else this.reportProgress();
      return true;
    } catch (error) {
      if (token !== this.loadToken) return false;
      this.isLoading = false;
      this.clearLoadingTimer();
      await this.destroyDocument();
      if (!progress) this.options.onProgress(null);
      this.options.onDocumentChange();
      const errorCode = typeof error === "string" ? error : error instanceof Error ? error.message : "";
      this.renderEmpty(progress ? (errorCode === "not_found" ? "missing" : "restore-error") : "error");
      if (errorCode !== "not_found") console.warn("[glyphjet] PDF could not be opened", error);
      return false;
    }
  }

  private readonly onScroll = (): void => {
    if (this.scrollFrame !== null) return;
    this.scrollFrame = window.requestAnimationFrame(() => {
      this.scrollFrame = null;
      this.updateViewportState();
    });
  };

  private readonly onWheel = (event: WheelEvent): void => {
    // J28: pinch 2 ngón đã bỏ (UAT round 3 — heuristic đoán pinch từ wheel làm scroll thường
    // nhảy zoom). Chỉ Ctrl+wheel zoom; wheel thường để native scroll.
    if (!event.ctrlKey) return;
    event.preventDefault();
    this.zoomByWheel(event.deltaY);
  };

  private readonly onResize = (): void => {
    if (!this.fitWidth || !this.pdfDocument || !this.root) return;
    this.applyLayoutPreservingProgress();
  };

  private async pickAndOpen(): Promise<void> {
    try {
      const file = await this.options.pickFile();
      if (!file) return;
      if (!isPdfPath(file.path)) {
        this.noteRejectedDrop();
        return;
      }
      await this.openPath(file.path);
    } catch (error) {
      console.warn("[glyphjet] PDF picker failed", error);
      if (!this.pdfDocument) this.renderEmpty("error");
    }
  }

  private createBarButton(label: string, accessibleName: string, onClick: () => void): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "i-pager-btn";
    button.textContent = label;
    button.setAttribute("aria-label", accessibleName);
    button.addEventListener("click", onClick);
    return button;
  }

  private buildStack(): void {
    if (!this.root || !this.pdfDocument) return;
    const root = this.root;
    root.replaceChildren();
    root.classList.add("i-pdf-content");
    const stack = document.createElement("div");
    stack.className = "i-pdf-stack";
    stack.tabIndex = 0;
    stack.setAttribute("role", "region");
    stack.setAttribute("aria-label", this.documentName);
    this.stack = stack;
    this.slots = Array.from({ length: this.pageCount }, (_, index) => {
      const pageNumber = index + 1;
      const element = document.createElement("div");
      element.className = "i-pdf-page";
      element.dataset.page = String(pageNumber);
      element.setAttribute("aria-label", `Page ${pageNumber}`);
      const slot: PageSlot = {
        pageNumber,
        element,
        generation: 0,
        renderSeq: 0,
        loadingScale: null,
        renderedScale: null,
        renderTask: null,
        textRenderer: null,
        page: null,
      };
      stack.appendChild(element);
      return slot;
    });
    root.appendChild(stack);
    // With a document, the stack is the sole viewer tab stop; root is fallback for empty/loading.
    root.removeAttribute("tabindex");
    root.addEventListener("scroll", this.onScroll, { passive: true });
    root.addEventListener("wheel", this.onWheel, { passive: false });
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(this.onResize);
      this.resizeObserver.observe(root);
    }
    this.reflowStack();
    this.restorePageAnchor(this.currentPage, this.pageRatio);
    this.restorePageXAnchor(this.currentPage, this.pageXRatio);
    this.updateViewportState();
    if (document.activeElement === document.body) this.focusLanding();
  }

  private reflowStack(): void {
    if (!this.root || !this.stack) return;
    const availableWidth = this.contentWidth();
    const pageLayouts = this.slots.map((slot) => {
      const size = this.pageSizes.get(slot.pageNumber) ?? this.pageSizes.get(1) ?? DEFAULT_PAGE_SIZE;
      const scale = this.scaleForSize(size, availableWidth);
      return { size, scale, width: size.width * scale, height: size.height * scale };
    });
    const stackWidth = Math.max(availableWidth, ...pageLayouts.map((layout) => layout.width));
    this.stack.style.width = `${stackWidth}px`;
    this.slots.forEach((slot, index) => {
      const layout = pageLayouts[index]!;
      slot.element.style.width = `${stackWidth}px`;
      slot.element.style.height = `${layout.height + PAGE_GAP}px`;
      const surface = slot.element.firstElementChild as HTMLElement | null;
      if (surface?.classList.contains("i-pdf-page-surface")) {
        surface.style.width = `${layout.width}px`;
        surface.style.height = `${layout.height}px`;
        surface.style.marginLeft = `${Math.max(0, (stackWidth - layout.width) / 2)}px`;
      }
    });
  }

  private updateViewportState(): void {
    if (!this.root || !this.pdfDocument || !this.stack) return;
    const pageAtCenter = this.pageAtViewportCenter();
    if (pageAtCenter !== this.currentPage) this.currentPage = pageAtCenter;
    this.scrollRatio = this.currentScrollRatio();
    this.pageRatio = this.currentPageRatio();
    this.pageXRatio = this.currentPageXRatio();
    const currentSlot = this.slots[this.currentPage - 1];
    if (currentSlot?.renderedScale !== null && currentSlot?.renderedScale !== undefined) {
      this.displayedScale = currentSlot.renderedScale;
    }
    this.updateToolbar();
    this.reportProgress();
    this.renderNearbyPages();
  }

  private pageAtViewportCenter(): number {
    if (!this.root || !this.slots.length) return 1;
    const rootRect = this.root.getBoundingClientRect();
    const center = rootRect.top + this.root.clientHeight / 2;
    for (const slot of this.slots) {
      const rect = slot.element.getBoundingClientRect();
      if (rect.top <= center && rect.bottom >= center) return slot.pageNumber;
    }
    if (center < this.slots[0]!.element.getBoundingClientRect().top) return 1;
    return this.pageCount;
  }

  private renderNearbyPages(): void {
    if (!this.pdfDocument) return;
    const geometry = this.slots.map((slot) => ({
      top: slot.element.offsetTop,
      height: slot.element.offsetHeight,
    }));
    const visible = this.root
      ? visiblePdfPageRange(geometry, this.root.scrollTop, this.root.clientHeight)
      : null;
    const center = this.currentPage;
    const first = Math.max(1, (visible?.first ?? center) - RENDER_BUFFER_PAGES);
    const last = Math.min(this.pageCount, (visible?.last ?? center) + RENDER_BUFFER_PAGES);
    const availableWidth = this.contentWidth();
    for (const slot of this.slots) {
      if (slot.pageNumber < first || slot.pageNumber > last) {
        if (slot.loadingScale !== null || slot.renderedScale !== null) this.clearSlot(slot);
        continue;
      }
      const size = this.pageSizes.get(slot.pageNumber) ?? this.pageSizes.get(1) ?? DEFAULT_PAGE_SIZE;
      const scale = this.scaleForSize(size, availableWidth);
      if (slot.renderedScale === scale || slot.loadingScale === scale) continue;
      // Không clearSlot — giữ canvas cũ hiển thị, renderSlot render detached rồi swap (không nháy, UAT owner 2026-12-25).
      slot.loadingScale = scale;
      void this.renderSlot(slot);
    }
  }

  private async renderSlot(slot: PageSlot): Promise<void> {
    const pdfDocument = this.pdfDocument;
    const stack = this.stack;
    if (!pdfDocument || !stack) return;
    const generation = slot.generation;
    const renderSeq = ++this.renderSeqCounter;
    slot.renderSeq = renderSeq;

    try {
      slot.renderTask?.cancel();
    } catch {
      // Task đã xong thì reject cancellation — không còn gì để cancel.
    }
    slot.textRenderer?.cancel();
    slot.renderTask = null;
    slot.textRenderer = null;
    slot.element.querySelectorAll(".i-pdf-page-surface-pending").forEach((surface) => surface.remove());
    const pendingSize = this.pageSizes.get(slot.pageNumber) ?? this.pageSizes.get(1) ?? DEFAULT_PAGE_SIZE;
    slot.loadingScale = this.scaleForSize(pendingSize, this.contentWidth());

    let page: PDFPageProxy | null = null;
    let renderTask: RenderTask | null = null;
    let textRenderer: TextLayer | null = null;
    let surface: HTMLDivElement | null = null;
    const isCurrent = (): boolean => this.isCurrentSlot(slot, generation, renderSeq, pdfDocument);
    const cleanupLocal = (): void => {
      try {
        renderTask?.cancel();
      } catch {
        // A finished/stale render has nothing left to cancel.
      }
      textRenderer?.cancel();
      page?.cleanup();
    };

    try {
      page = await pdfDocument.getPage(slot.pageNumber);
      if (!isCurrent()) {
        cleanupLocal();
        return;
      }
      const originalViewport = page.getViewport({ scale: 1 });
      const originalSize = { width: originalViewport.width, height: originalViewport.height };
      const anchorPage = this.pageAtViewportCenter();
      const anchorRatio = this.pageRatioForPage(anchorPage);
      const anchorXRatio = this.pageXRatioForPage(anchorPage);
      this.pageSizes.set(slot.pageNumber, originalSize);
      slot.loadingScale = this.scaleForSize(originalSize, this.contentWidth());
      this.reflowStack();
      this.restorePageAnchor(anchorPage, anchorRatio);
      this.restorePageXAnchor(anchorPage, anchorXRatio);

      const viewport = page.getViewport({ scale: this.scaleForSize(originalSize, this.contentWidth()) });
      const margin = Math.max(0, (this.stackWidth() - viewport.width) / 2);
      surface = window.document.createElement("div");
      surface.className = "i-pdf-page-surface i-pdf-page-surface-pending";
      surface.style.width = `${viewport.width}px`;
      surface.style.height = `${viewport.height}px`;
      // TextLayer đo getBoundingClientRect khi render — surface phải ATTACHED, nhưng giữ
      // canvas cũ hiển thị chống nháy: đè surface absolute lên slot, swap sau khi render xong.
      surface.style.position = "absolute";
      surface.style.top = "0";
      surface.style.left = `${margin}px`;
      const canvas = window.document.createElement("canvas");
      canvas.className = "i-pdf-canvas";
      canvas.width = Math.ceil(viewport.width * (window.devicePixelRatio || 1));
      canvas.height = Math.ceil(viewport.height * (window.devicePixelRatio || 1));
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      if (!canvas.getContext("2d", { alpha: false })) throw new Error("canvas_unavailable");

      const textLayerElement = window.document.createElement("div");
      textLayerElement.className = "textLayer i-pdf-text";
      textLayerElement.style.setProperty("--total-scale-factor", String(viewport.scale));
      surface.append(canvas, textLayerElement);
      slot.element.append(surface);

      const outputScale = window.devicePixelRatio || 1;
      renderTask = page.render({
        canvas,
        viewport,
        transform: outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0],
      });
      slot.renderTask = renderTask;
      const pdfjs = await (this.options.loadPdfJs ? this.options.loadPdfJs() : loadPdfJs());
      if (!isCurrent()) {
        cleanupLocal();
        return;
      }
      textRenderer = new pdfjs.TextLayer({
        textContentSource: page.streamTextContent(),
        container: textLayerElement,
        viewport,
      });
      slot.textRenderer = textRenderer;
      const [canvasResult, textResult] = await Promise.allSettled([
        renderTask.promise,
        textRenderer.render(),
      ]);
      if (!isCurrent()) {
        cleanupLocal();
        return;
      }
      if (canvasResult.status === "rejected") throw canvasResult.reason;
      if (textResult.status === "rejected") {
        textLayerElement.replaceChildren();
        console.warn("[glyphjet] PDF text layer unavailable", textResult.reason);
      }
      // Swap khi render xong — canvas cũ giữ nguyên tới đây, không nháy (UAT owner 2026-12-25).
      surface.classList.remove("i-pdf-page-surface-pending");
      surface.style.position = "";
      surface.style.top = "";
      surface.style.left = "";
      surface.style.marginLeft = `${margin}px`;
      slot.element.replaceChildren(surface);
      slot.page = page;
      slot.renderTask = null;
      slot.textRenderer = null;
      slot.loadingScale = null;
      slot.renderedScale = viewport.scale;
      if (slot.pageNumber === this.currentPage) this.displayedScale = viewport.scale;
    } catch (error) {
      if (!isCurrent()) {
        cleanupLocal();
        return;
      }
      if (slot.renderTask === renderTask) slot.renderTask = null;
      if (slot.textRenderer === textRenderer) slot.textRenderer = null;
      slot.loadingScale = null;
      if (slot.page !== page) page?.cleanup();
      if (surface?.isConnected && surface.parentElement === slot.element) surface.remove();
      if (isCancelled(error)) return;
      if (slot.renderedScale === null) {
        // Slot chưa có canvas cũ — decode lỗi phải báo user, không trắng câm (J25).
        slot.element.replaceChildren();
        const hint = window.document.createElement("p");
        hint.className = "i-pdf-page-error";
        hint.textContent = "Trang không hiển thị được.";
        slot.element.append(hint);
      } else {
        console.warn("[glyphjet] PDF page re-render failed — giữ canvas cũ", error);
      }
    }
  }

  private isCurrentSlot(
    slot: PageSlot,
    generation: number,
    renderSeq: number,
    pdfDocument: PDFDocumentProxy
  ): boolean {
    return this.pdfDocument === pdfDocument &&
      slot.generation === generation &&
      slot.renderSeq === renderSeq &&
      slot.element.isConnected;
  }

  private clearSlot(slot: PageSlot): void {
    slot.generation += 1;
    try {
      slot.renderTask?.cancel();
    } catch {
      // A completed render task can reject cancellation; there is nothing left to cancel.
    }
    slot.textRenderer?.cancel();
    slot.page?.cleanup();
    slot.renderTask = null;
    slot.textRenderer = null;
    slot.page = null;
    slot.loadingScale = null;
    slot.renderedScale = null;
    slot.element.replaceChildren();
  }

  private async destroyDocument(): Promise<void> {
    const loadingTask = this.loadingTask;
    this.loadingTask = null;
    this.pdfDocument = null;
    this.pageCount = 0;
    for (const slot of this.slots) this.clearSlot(slot);
    this.slots = [];
    this.stack = null;
    this.toolbar = null;
    this.pageSizes.clear();
    if (loadingTask) {
      try {
        await loadingTask.destroy();
      } catch {
        // A superseded loading task is already being torn down.
      }
    }
  }

  private applyLayoutPreservingProgress(): void {
    this.stack?.style.removeProperty("--pdf-zoom-interim");
    const anchorPage = this.pageAtViewportCenter();
    const anchorRatio = this.pageRatioForPage(anchorPage);
    const anchorXRatio = this.pageXRatioForPage(anchorPage);
    this.currentPage = anchorPage;
    // Không clearSlot — canvas cũ giữ nguyên tới khi render mới swap (không nháy, UAT owner 2026-12-25).
    this.reflowStack();
    this.restorePageAnchor(anchorPage, anchorRatio);
    this.restorePageXAnchor(anchorPage, anchorXRatio);
    this.updateViewportState();
  }

  private restorePageAnchor(pageNumber: number, ratio: number): void {
    // Interim CSS zoom changes visual rects, not scroll-space geometry; the debounced layout pass re-anchors after clearing it.
    if (this.stack?.style.getPropertyValue("--pdf-zoom-interim")) return;
    if (!this.root) return;
    const slot = this.slots[pageNumber - 1];
    if (!slot) return;
    const rootRect = this.root.getBoundingClientRect();
    const slotRect = slot.element.getBoundingClientRect();
    const slotHeight = slotRect.height || slot.element.offsetHeight;
    if (slotHeight <= 0) return;
    const pageTop = slotRect.top - rootRect.top + this.root.scrollTop;
    this.root.scrollTop = pageAnchorScrollTop(
      pageTop,
      slotHeight,
      ratio,
      this.root.clientHeight
    );
  }

  private currentScrollRatio(): number {
    if (!this.root) return this.scrollRatio;
    const maxScroll = this.root.scrollHeight - this.root.clientHeight;
    return maxScroll > 0 ? clampPdfScrollRatio(this.root.scrollTop / maxScroll) : 0;
  }

  private currentPageRatio(): number {
    return this.pageRatioForPage(this.currentPage);
  }

  private pageRatioForPage(pageNumber: number): number {
    if (!this.root) return this.pageRatio;
    const slot = this.slots[pageNumber - 1];
    if (!slot) return this.pageRatio;
    const rootRect = this.root.getBoundingClientRect();
    const slotRect = slot.element.getBoundingClientRect();
    const slotHeight = slotRect.height || slot.element.offsetHeight;
    if (slotHeight <= 0) return this.pageRatio;
    const viewportCenter = rootRect.top + this.root.clientHeight / 2;
    return clampPdfPageRatio((viewportCenter - slotRect.top) / slotHeight);
  }

  private currentPageXRatio(): number {
    return this.pageXRatioForPage(this.currentPage);
  }

  private pageXGeometry(pageNumber: number): { width: number; margin: number } | null {
    const size = this.pageSizes.get(pageNumber) ?? this.pageSizes.get(1) ?? DEFAULT_PAGE_SIZE;
    const scale = this.scaleForSize(size, this.contentWidth());
    const width = size.width * scale;
    if (!Number.isFinite(width) || width <= 0) return null;
    return { width, margin: Math.max(0, (this.stackWidth() - width) / 2) };
  }

  private pageXRectForPage(pageNumber: number): { left: number; width: number } | null {
    if (!this.root) return null;
    const slot = this.slots[pageNumber - 1];
    if (!slot) return null;
    const rootRect = this.root.getBoundingClientRect();
    if (!Number.isFinite(rootRect.left)) return null;
    // Surface thật thắng layout math — lúc zoomStep đổi this.zoom trước khi reflow,
    // scaleForSize đã là scale mới còn DOM vẫn layout cũ.
    const surface = slot.element.querySelector(":scope > .i-pdf-page-surface") as HTMLElement | null;
    const rect = surface?.getBoundingClientRect();
    if (rect && Number.isFinite(rect.left) && rect.width > 0) {
      return { left: rect.left, width: rect.width };
    }
    const slotRect = slot.element.getBoundingClientRect();
    if (!Number.isFinite(slotRect.left)) return null;
    const geometry = this.pageXGeometry(pageNumber);
    if (!geometry) return null;
    return { left: slotRect.left + geometry.margin, width: geometry.width };
  }

  private pageXRatioForPage(pageNumber: number): number {
    if (!this.root) return this.pageXRatio;
    const page = this.pageXRectForPage(pageNumber);
    if (!page) return this.pageXRatio;
    const rootRect = this.root.getBoundingClientRect();
    const centerX = rootRect.left + this.root.clientWidth / 2;
    return clampPdfPageRatio((centerX - page.left) / page.width);
  }

  private restorePageXAnchor(pageNumber: number, ratio: number): void {
    if (this.stack?.style.getPropertyValue("--pdf-zoom-interim")) return;
    if (!this.root) return;
    const page = this.pageXRectForPage(pageNumber);
    if (!page) return;
    const rootRect = this.root.getBoundingClientRect();
    const pageLeft = page.left - rootRect.left + this.root.scrollLeft;
    this.root.scrollLeft = pageXAnchorScrollLeft(
      pageLeft,
      page.width,
      ratio,
      this.root.clientWidth
    );
  }

  private currentScale(): number {
    const size = this.pageSizes.get(this.currentPage) ?? this.pageSizes.get(1) ?? DEFAULT_PAGE_SIZE;
    return this.scaleForSize(size, this.contentWidth());
  }

  private scaleForSize(size: PageSize, availableWidth: number): number {
    return this.fitWidth ? Math.max(0.1, availableWidth / size.width) : this.zoom;
  }

  private contentWidth(): number {
    if (!this.root) return 600;
    const style = window.getComputedStyle(this.root);
    const horizontalPadding = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight);
    return Math.max(1, this.root.clientWidth - (Number.isFinite(horizontalPadding) ? horizontalPadding : 0));
  }

  private stackWidth(): number {
    return this.stack?.clientWidth || this.contentWidth();
  }

  private updateToolbar(): void {
    if (!this.toolbar) return;
    this.toolbar.label.textContent = `${this.currentPage} / ${this.pageCount}`;
    this.toolbar.previous.disabled = this.currentPage <= 1;
    this.toolbar.next.disabled = this.currentPage >= this.pageCount;
  }

  private reportProgress(): void {
    if (!this.documentPath || !this.pdfDocument) return;
    this.options.onProgress(
      buildLastPdfProgress(
        this.documentPath,
        this.currentPage,
        this.currentScrollRatio(),
        this.currentScale(),
        this.currentPageRatio(),
        this.currentPageXRatio()
      )
    );
  }

  private renderEmpty(state: "none" | "missing" | "error" | "restore-error"): void {
    if (!this.root) return;
    this.clearLoadingTimer();
    this.root.replaceChildren();
    this.emptyButton = null;
    this.stack = null;
    this.toolbar = null;
    this.root.tabIndex = 0;
    const empty = document.createElement("div");
    empty.className = "i-pdf-empty";

    if (state === "missing") {
      const message = document.createElement("div");
      message.className = "i-empty";
      message.textContent = "File không còn tồn tại";
      empty.appendChild(message);
      this.appendFileName(empty);
    } else if (state === "error" || state === "restore-error") {
      const message = document.createElement("div");
      message.className = "i-empty";
      message.textContent = state === "restore-error" && this.documentPath
        ? "Không đọc được file PDF"
        : "Không mở được file PDF";
      empty.appendChild(message);
      if (this.documentName) this.appendFileName(empty);
    }

    const button = document.createElement("button");
    button.type = "button";
    button.className = "i-retry-btn i-pdf-pick-btn";
    button.textContent = state === "none" ? "Chọn file PDF" : "Chọn file khác";
    button.addEventListener("click", () => void this.pickAndOpen());
    this.emptyButton = button;
    empty.appendChild(button);

    if (state === "none") {
      const hint = document.createElement("div");
      hint.className = "i-pdf-empty-hint";
      hint.textContent = this.invalidDrop ? "Chỉ nhận file PDF" : "hoặc kéo-thả file PDF vào cửa sổ";
      empty.appendChild(hint);
    }
    this.root.appendChild(empty);
  }

  private appendFileName(parent: HTMLElement): void {
    if (!this.documentName) return;
    const name = document.createElement("div");
    name.className = "i-pdf-missing-name";
    name.textContent = this.documentName;
    name.title = this.documentName;
    parent.appendChild(name);
  }

  private clearMountedContent(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.root) {
      this.root.removeEventListener("scroll", this.onScroll);
      this.root.removeEventListener("wheel", this.onWheel);
      this.root.replaceChildren();
      this.root.tabIndex = 0;
      this.root.classList.add("i-pdf-content");
    }
    this.slots = [];
    this.stack = null;
    this.toolbar = null;
  }

  private renderLoadingIfDue(): void {
    if (!this.root || !this.isLoading || Date.now() - this.loadStartedAt < 2000) return;
    this.root.replaceChildren();
    this.root.tabIndex = 0;
    this.emptyButton = null;
    const loading = document.createElement("div");
    loading.className = "i-empty i-loading i-pdf-loading";
    loading.textContent = "Đang mở file…";
    this.root.appendChild(loading);
  }

  private clearLoadingTimer(): void {
    if (this.loadingTimer !== null) {
      window.clearTimeout(this.loadingTimer);
      this.loadingTimer = null;
    }
  }
}

export function installPdfKeyboard(options: {
  viewer: PdfViewController;
  isActive: () => boolean;
  isModalOpen: () => boolean;
}): void {
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented) return;
    if (!options.isActive() || options.isModalOpen() || !PDF_NAV_KEYS.has(event.key)) return;
    if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (
      target &&
      (target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target.isContentEditable ||
        target.closest("button"))
    ) {
      return;
    }
    event.preventDefault();

    switch (event.key) {
      case "ArrowLeft":
        options.viewer.goToRelativePage(-1);
        return;
      case "ArrowRight":
        options.viewer.goToRelativePage(1);
        return;
      case "ArrowUp":
        options.viewer.scrollByPixels(-64);
        return;
      case "ArrowDown":
        options.viewer.scrollByPixels(64);
        return;
      case " ":
      case "PageDown":
        options.viewer.scrollByViewport(1);
        return;
      case "PageUp":
        options.viewer.scrollByViewport(-1);
        return;
      case "Home":
        options.viewer.scrollToDocumentEnd("start");
        return;
      case "End":
        options.viewer.scrollToDocumentEnd("end");
        return;
    }
  });
}
