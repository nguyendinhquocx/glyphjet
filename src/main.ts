// main.ts — UI state machine. Ba view Timer | Icons | Glyphs (đợt 2):
// thanh view trên cùng, mỗi picker một ô search/query riêng, Timer không
// ô search. Search input chỉ remount khi đổi browse/search mode, không bị
// hủy sau từng keystroke.

import "./styles.css";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getAllItems } from "./data";
import { getDefaultGroup, getGroups, getItemsInGroup } from "./taxonomy";
import { initSearch, search, type SearchItem } from "./search";
import { getState, setBrowse, setQuery, setState } from "./state";
import { copyGlyph } from "./clipboard-bridge";
import { getSettings, lookupPdfProgress, recordPdfProgress, saveBrowseState, savePickerView, savePinOnOpen, updateSettings } from "./settings-bridge";
import { renderTabBar } from "./ui/tab-bar";
import { renderChipBar } from "./ui/chip-bar";
import { renderPagedGrid, setBrowsePageHandler, setIconPageHandler } from "./ui/grid";
import { renderSearchResults } from "./ui/search-results";
import { renderSearchBar } from "./ui/search-bar";
import { renderEmpty, renderLoading } from "./ui/empty";
import { installKeyboardNavigation } from "./keyboard-navigation";
import {
  captureFocusedViewButton,
  renderViewBar,
  restoreFocusedViewButton,
  updateTimerTabLabel,
} from "./ui/view-bar";
import {
  renderIconsChrome,
  renderIconGridPaged,
  markIconSourceSelected,
} from "./ui/icon-grid";
import { renderIconModal, type IconModalHandle } from "./ui/icon-modal";
import { renderTimerView, updateTimerView, focusTimerActionButton } from "./ui/timer-view";
import {
  browseIconEntries,
  buildIconCopyText,
  ensureIconCatalogLoaded,
  fetchSvgText,
  getIconEntryByStableId,
  resetIconCatalogLoad,
  searchIconEntries,
  stableIconId,
  type IconEntry,
  type IconSourceFilter,
  type IconVariantId,
  type SvgCopyParams,
} from "./icon-catalog";
import { createCopySequencer } from "./copy-queue";
import {
  clampElapsed,
  createTimerState,
  elapsedAt,
  formatTimerMain,
  isTimerRunning,
  resetTimer,
  settleTimerAtCap,
  timerActionLabel,
  timerTabLabel,
  toggleTimer,
} from "./timer";
import type { AppView, IconItem, IconType, PickerView } from "./types";
import { resolveLandingView, routeTypeSwitch, viewForHotkey } from "./view-routing";
import type { PdfViewController } from "./ui/pdf-view";
import type { CodeViewController } from "./ui/code-view";
import type { LastPdf } from "./types";

const DEBOUNCE_MS = 80;
// Engine returns the FULLY SORTED list; grouping + the 36/section cap happen
// in renderSearchResults. No global cut before grouping (Task 3).
const SEARCH_FETCH_LIMIT = Number.POSITIVE_INFINITY;
let searchFilter: IconType | "all" = "all";
let debounceTimer: number | null = null;
let copyFeedbackTimer: number | null = null;
let searchInitialized = false;
let browsePage = 0;

// ---- View machine (đợt 2) ----
let activeView: AppView = "glyphs";
let lastPickerView: PickerView = "glyphs";
let pinOnOpen = true;
let initialized = false;
let pendingShow = false;
let navigationGeneration = 0;
let showGeneration = 0;
let devLandingOverride: AppView | null = null;

// ---- Icons view state (query/filter riêng từng picker) ----
let iconQuery = "";
let iconSource: IconSourceFilter = "all";
let iconsPage = 0;
let iconLoadState: "idle" | "loading" | "ready" | "error" = "idle";
let iconSearchTimer: number | null = null;
let iconSearchToken = 0;
let modalState: { entry: IconEntry; cell: HTMLButtonElement; handle: IconModalHandle } | null = null;
const copySequencer = createCopySequencer();

// ---- Timer state ----
const timerState = createTimerState();
let timerRaf: number | null = null;
let lastPdfProgress: LastPdf | null = null;
let pdfSaveTimer: number | null = null;
let pdfViewer: PdfViewController | null = null;
let pdfViewerPromise: Promise<PdfViewController> | null = null;
let pdfMountGeneration = 0;
let codeMountGeneration = 0;
let codeViewer: CodeViewController | null = null;
let codeViewerPromise: Promise<CodeViewController> | null = null;

function getCodeViewer(): Promise<CodeViewController> {
  if (codeViewer) return Promise.resolve(codeViewer);
  codeViewerPromise ??= import("./ui/code-view")
    .then(({ CodeViewController: Controller }) => (codeViewer = new Controller()))
    .catch((error: unknown) => { codeViewerPromise = null; throw error; });
  return codeViewerPromise;
}

function getPdfViewer(): Promise<PdfViewController> {
  if (pdfViewer) return Promise.resolve(pdfViewer);
  pdfViewerPromise ??= import("./ui/pdf-view")
    .then(({ PdfViewController: Controller, installPdfKeyboard }) => {
      const viewer = new Controller({
        readFile: (path) => invoke<ArrayBuffer>("read_pdf_bytes", { path }),
        pickFile: () => invoke<{ path: string; name: string } | null>("pick_pdf_file"),
        resolveProgress: (path) => lookupPdfProgress(path),
        flushProgress: flushPdfProgress,
        onProgress: schedulePdfProgressSave,
        onDocumentChange: () => {
          if (activeView === "pdf") renderChrome();
        },
      });
      installPdfKeyboard({
        viewer,
        isActive: () => activeView === "pdf",
        isModalOpen: () => modalState !== null,
      });
      pdfViewer = viewer;
      return viewer;
    })
    .catch((error: unknown) => {
      pdfViewerPromise = null;
      throw error;
    });
  return pdfViewerPromise;
}

function ensureSearchInit(): void {
  if (searchInitialized) return;
  initSearch(getAllItems() as unknown as SearchItem[]);
  searchInitialized = true;
}

function currentItems(): IconItem[] {
  const state = getState();
  return state.mode === "search"
    ? state.results
    : getItemsInGroup(state.currentType, state.currentGroup);
}

function requiresMoreText(query: string): boolean {
  // Một chữ Latin ("h") match quá nhiều prefix. Glyph Unicode như → vẫn được
  // search exact ngay vì không match regex này.
  return /^[a-z]$/i.test(query.trim());
}

function renderContent(): void {
  const root = document.getElementById("content");
  if (!root) return;
  codeViewer?.beforeUnmount(root);
  root.replaceChildren();

  if (activeView === "code") {
    const generation = ++codeMountGeneration;
    void getCodeViewer().then((viewer) => {
      if (viewer.isIntentCurrent(generation, codeMountGeneration, activeView) && document.getElementById("content") === root) viewer.mount(root);
    }).catch((error: unknown) => {
      console.warn("[glyphjet] Code module failed to load", error);
      if (generation === codeMountGeneration && activeView === "code") root.replaceChildren(renderEmpty("Code could not load."));
    });
    return;
  }
  codeMountGeneration += 1;
  if (activeView === "pdf") {
    const generation = ++pdfMountGeneration;
    void getPdfViewer()
      .then((viewer) => {
        if (
          generation !== pdfMountGeneration ||
          activeView !== "pdf" ||
          document.getElementById("content") !== root
        ) {
          return;
        }
        viewer.mount(root, lastPdfProgress);
      })
      .catch((error: unknown) => {
        console.warn("[glyphjet] PDF viewer module failed to load", error);
        if (generation === pdfMountGeneration && activeView === "pdf") {
          root.replaceChildren(renderEmpty("PDF viewer could not load."));
        }
      });
    return;
  }
  pdfMountGeneration += 1;
  if (activeView === "timer") {
    root.appendChild(
      renderTimerView({
        timeText: formatTimerMain(elapsedAt(timerState, Date.now())),
        actionLabel: timerActionLabel(timerState, Date.now()),
        pinOnOpen,
        onToggleRun: toggleTimerFromUI,
        onPinChange: onPinChange,
      }).root
    );
    return;
  }
  if (activeView === "icons") {
    renderIconsContentInto(root);
    return;
  }

  const state = getState();
  if (state.isLoading) {
    root.appendChild(renderLoading());
    return;
  }
  if (state.mode === "search" && requiresMoreText(state.query)) {
    root.appendChild(renderEmpty("Type at least 2 letters to search"));
    return;
  }

  const items = currentItems();
  if (items.length === 0) {
    root.appendChild(renderEmpty(state.mode === "search" ? "No glyphs found" : "Empty group"));
    return;
  }

  const onPick = (item: IconItem, cell: HTMLButtonElement): void => {
    void copyGlyph(item.t)
      .then(() => showCopyFeedback(cell, item.t, true))
      .catch(() => showCopyFeedback(cell, item.t, false));
  };

  root.appendChild(
    state.mode === "search"
      ? renderSearchResults(items, searchFilter, onPick)
      : renderPagedGrid(items, browsePage, onPick, goToBrowsePage)
  );
}

function clearIconsPager(): void {
  document.getElementById("icons-pager-slot")?.replaceChildren();
}

function renderIconsContentInto(root: HTMLElement): void {
  if (iconLoadState === "idle" || iconLoadState === "loading") {
    clearIconsPager();
    ensureIconsLoading();
    const loading = document.createElement("div");
    loading.className = "i-empty i-loading";
    loading.textContent = "Loading icon catalog…";
    root.appendChild(loading);
    return;
  }
  if (iconLoadState === "error") {
    clearIconsPager();
    const box = document.createElement("div");
    box.className = "i-empty";
    const text = document.createElement("div");
    text.textContent = "Icon catalog could not be loaded.";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "i-retry-btn";
    retry.textContent = "Retry";
    retry.addEventListener("click", () => {
      resetIconCatalogLoad();
      iconLoadState = "idle";
      // Qua renderIconsContent (xoá root trước) — gọi thẳng bản Into sẽ
      // append loading xuống dưới error cũ và giữ nút Retry cũ.
      renderIconsContent();
    });
    box.append(text, retry);
    root.appendChild(box);
    return;
  }

  const entries =
    iconQuery.trim() === ""
      ? browseIconEntries(iconSource)
      : searchIconEntries(iconQuery, iconSource);
  if (entries.length === 0) {
    clearIconsPager();
    root.appendChild(
      renderEmpty(
        iconQuery.trim() === "" ? "No icons found" : `No icons found for "${iconQuery}"`
      )
    );
    return;
  }
  root.appendChild(renderIconGridPaged(entries, iconsPage, onIconPick, goToIconPage));
}

function renderIconsContent(): void {
  if (activeView !== "icons") return;
  const root = document.getElementById("content");
  if (!root) return;
  root.replaceChildren();
  renderIconsContentInto(root);
}

function ensureIconsLoading(): void {
  if (iconLoadState !== "idle") return;
  iconLoadState = "loading";
  void ensureIconCatalogLoaded()
    .then(() => {
      iconLoadState = "ready";
      // Query/filter mới nhất tự re-run khi build xong, không cần gõ thêm phím.
      renderIconsContent();
    })
    .catch((error: unknown) => {
      console.warn("[glyphjet] icon catalog load failed", error);
      iconLoadState = "error";
      renderIconsContent();
    });
}

function renderChrome(restoreInputFocus = false): void {
  const chrome = document.getElementById("chrome");
  if (!chrome) return;
  const focusedView = captureFocusedViewButton();
  chrome.replaceChildren();

  chrome.appendChild(
    renderViewBar(activeView, timerTabLabel(timerState, Date.now()), (view) =>
      activateView(view, { focus: true })
    )
  );

  const state = getState();
  if (activeView === "glyphs") {
    chrome.appendChild(
      renderSearchBar(state.query, searchFilter, state.mode === "search", onQuery, onFilter)
    );
    // Browse có một bộ chọn type duy nhất. Search mới có filter All/type riêng.
    if (state.mode === "browse") {
      chrome.appendChild(renderTabBar(state.currentType, onTypeChange));
      chrome.appendChild(renderChipBar(state.currentType, state.currentGroup, onGroupChange));
    }
  } else if (activeView === "icons") {
    chrome.appendChild(
      renderIconsChrome({
        query: iconQuery,
        source: iconSource,
        onQuery: onIconQuery,
        onSourceChange: onIconSourceChange,
      })
    );
  } else if (activeView === "pdf" && pdfViewer?.hasDocument) {
    chrome.appendChild(pdfViewer.createToolbar());
  }
  // Timer: không render ô search.

  restoreFocusedViewButton(chrome, focusedView);
  if (restoreInputFocus) focusSearchInput();
}

function focusSearchInput(): void {
  window.requestAnimationFrame(() => {
    const input = document.querySelector<HTMLInputElement>(".i-search-input");
    if (!input) return;
    input.focus({ preventScroll: true });
    const caret = input.value.length;
    input.setSelectionRange(caret, caret);
  });
}

/** Focus-đáp theo bảng spec: Timer -> nút chạy/dừng; picker -> ô search (caret cuối). */
function focusViewLanding(): void {
  if (activeView === "timer") focusTimerActionButton();
  else if (activeView === "code") {
    const generation = codeMountGeneration;
    const focusedBefore = document.activeElement;
    void getCodeViewer().then((viewer) => {
      if (viewer.isIntentCurrent(generation, codeMountGeneration, activeView, document.activeElement === focusedBefore)) viewer.focusLanding();
    }).catch((error: unknown) => console.warn("[glyphjet] Code focus failed", error));
  } else if (activeView === "pdf") {
    const generation = pdfMountGeneration;
    void getPdfViewer()
      .then((viewer) => {
        if (generation === pdfMountGeneration && activeView === "pdf") viewer.focusLanding();
      })
      .catch((error: unknown) => console.warn("[glyphjet] pdf viewer focus failed", error));
  } else focusSearchInput();
}

function goToBrowsePage(page: number, focusGlobalIndex: number): void {
  browsePage = page;
  renderContent();
  window.requestAnimationFrame(() => {
    const cell =
      document.querySelector<HTMLButtonElement>(`[data-global-index="${focusGlobalIndex}"]`) ??
      document.querySelector<HTMLButtonElement>("#content .i-cell");
    if (!cell) return;
    cell.focus({ preventScroll: true });
    cell.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
}

function goToIconPage(page: number, focusGlobalIndex: number): void {
  iconsPage = page;
  renderIconsContent();
  window.requestAnimationFrame(() => {
    const cell =
      document.querySelector<HTMLButtonElement>(`#content .i-cell[data-global-index="${focusGlobalIndex}"]`) ??
      document.querySelector<HTMLButtonElement>("#content .i-cell");
    if (!cell) return;
    cell.focus({ preventScroll: true });
    cell.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
}

function cancelPendingSearch(): void {
  if (debounceTimer !== null) {
    window.clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

function cancelPendingIconSearch(): void {
  if (iconSearchTimer !== null) {
    window.clearTimeout(iconSearchTimer);
    iconSearchTimer = null;
  }
}

function scheduleSearch(query: string): void {
  cancelPendingSearch();
  debounceTimer = window.setTimeout(() => {
    // Không render kết quả query cũ sau khi user đã gõ tiếp.
    if (getState().query !== query) return;
    ensureSearchInit();
    const results = search(query, {
      limit: SEARCH_FETCH_LIMIT,
      type: searchFilter === "all" ? undefined : searchFilter,
    }) as unknown as IconItem[];
    setState({ results, isLoading: false });
    // User có thể đã rời Glyphs trong lúc debounce (vd Ctrl+1 về Timer):
    // chỉ render khi còn ở Glyphs, tránh dựng lại #content phá focus đích.
    if (activeView === "glyphs") renderContent();
  }, DEBOUNCE_MS);
}

function scheduleIconSearch(): void {
  cancelPendingIconSearch();
  const token = ++iconSearchToken;
  const queryAtSchedule = iconQuery;
  iconSearchTimer = window.setTimeout(() => {
    if (token !== iconSearchToken || iconQuery !== queryAtSchedule) return;
    renderIconsContent();
  }, DEBOUNCE_MS);
}

function onQuery(query: string): void {
  cancelPendingSearch();
  const wasSearch = getState().mode === "search";
  setQuery(query);

  if (query.trim() === "") {
    if (wasSearch) {
      browsePage = 0;
      renderChrome(true);
    }
    renderContent();
    return;
  }

  const enteredSearch = !wasSearch;
  if (enteredSearch) renderChrome(true);

  if (requiresMoreText(query)) {
    setState({ results: [], isLoading: false });
    renderContent();
    return;
  }

  // Giữ kết quả cũ trong lúc gõ tiếp; không clear/rebuild 36 cell mỗi key.
  if (enteredSearch) renderContent();
  scheduleSearch(query);
}

function onIconQuery(query: string): void {
  iconQuery = query;
  iconsPage = 0;
  if (iconLoadState === "ready") scheduleIconSearch();
  else renderIconsContent();
}

function onIconSourceChange(source: IconSourceFilter): void {
  if (iconSource === source) return;
  iconSource = source;
  iconsPage = 0;
  markIconSourceSelected(source);
  renderIconsContent();
}

function onFilter(filter: IconType | "all"): void {
  if (searchFilter === filter) return;
  searchFilter = filter;
  const state = getState();
  renderChrome(true);

  if (state.mode !== "search" || state.query.trim() === "") return;
  if (requiresMoreText(state.query)) {
    setState({ results: [], isLoading: false });
    renderContent();
    return;
  }
  setState({ isLoading: true });
  renderContent();
  scheduleSearch(state.query);
}

function onTypeChange(type: IconType): void {
  const groupId = getDefaultGroup(type);
  browsePage = 0;
  setBrowse(type, groupId);
  void saveBrowseState(type, groupId).catch((error: unknown) => {
    console.warn("[glyphjet] cannot save browse state", error);
  });
  renderChrome();
  renderContent();
}

function onGroupChange(groupId: string): void {
  const state = getState();
  browsePage = 0;
  setBrowse(state.currentType, groupId);
  void saveBrowseState(state.currentType, groupId).catch((error: unknown) => {
    console.warn("[glyphjet] cannot save browse state", error);
  });

  // Toggle the active chip in place instead of rebuilding the whole chrome.
  // Rebuilding would reset the horizontal scroll position and snap the chip
  // bar back to the first group, which feels broken when the user just
  // scrolled over to pick a later group.
  document.querySelectorAll(".i-chip").forEach((chip) => {
    const selected = chip.getAttribute("data-group-id") === groupId;
    chip.classList.toggle("i-chip-active", selected);
    chip.setAttribute("aria-pressed", String(selected));
  });
  renderContent();
}

function scheduleFeedbackClear(cell: HTMLButtonElement, copied: boolean): void {
  if (copyFeedbackTimer !== null) window.clearTimeout(copyFeedbackTimer);
  copyFeedbackTimer = window.setTimeout(() => {
    cell.classList.remove("i-cell-copied", "i-cell-copy-error");
    const status = document.getElementById("copy-status");
    if (status) status.textContent = "";
  }, copied ? 1200 : 1800);
}

function showCopyFeedback(cell: HTMLButtonElement, glyph: string, copied: boolean): void {
  document.querySelectorAll(".i-cell-copied, .i-cell-copy-error").forEach((other) => {
    other.classList.remove("i-cell-copied", "i-cell-copy-error");
  });

  cell.classList.add(copied ? "i-cell-copied" : "i-cell-copy-error");
  document.getElementById("copy-status")!.textContent = copied
    ? `${glyph} copied to clipboard`
    : "Copy failed";

  scheduleFeedbackClear(cell, copied);
}

function showIconCopyFeedback(cell: HTMLButtonElement, entry: IconEntry, copied: boolean): void {
  document.querySelectorAll(".i-cell-copied, .i-cell-copy-error").forEach((other) => {
    other.classList.remove("i-cell-copied", "i-cell-copy-error");
  });
  cell.classList.add(copied ? "i-cell-copied" : "i-cell-copy-error");
  document.getElementById("copy-status")!.textContent = copied
    ? `${stableIconId(entry)} · SVG copied`
    : "Copy failed";
  scheduleFeedbackClear(cell, copied);
}

let pendingCopyCell: { cell: HTMLButtonElement; seq: number } | null = null;

function clearIconPending(cell: HTMLButtonElement, seq: number): void {
  // Request bị supersede dọn pending của chính nó, không đè trạng thái mới.
  if (pendingCopyCell?.cell === cell && pendingCopyCell.seq === seq) pendingCopyCell = null;
  if (cell.dataset.copySeq !== String(seq)) return;
  cell.classList.remove("i-cell-copy-pending");
  delete cell.dataset.copySeq;
}

/**
 * Copy SVG theo variant (Task 8). Sequence cấp ngay khi gọi (trước fetch);
 * lệnh ghi copy_glyph chỉ phát qua hàng đợi tuần tự (copy-queue.ts) với
 * kiểm tra sequence ngay trước khi phát — tối đa 1 lệnh đang bay,
 * feedback chỉ khẳng định sau lệnh ghi cuối cùng.
 */
async function copyIcon(
  entry: IconEntry,
  cell: HTMLButtonElement,
  variantId: IconVariantId,
  explicitParams?: SvgCopyParams
): Promise<boolean> {
  const seq = copySequencer.begin();
  // Dọn pending của request trước ngay khi bị supersede — không chờ fetch
  // treo của nó kết thúc (ô cũ sẽ pending vô hạn nếu fetch không về).
  if (pendingCopyCell && pendingCopyCell.seq !== seq) {
    clearIconPending(pendingCopyCell.cell, pendingCopyCell.seq);
  }
  pendingCopyCell = { cell, seq };
  cell.dataset.copySeq = String(seq);
  cell.classList.add("i-cell-copy-pending");
  try {
    const raw = await fetchSvgText(entry, variantId);
    const text = buildIconCopyText(entry, variantId, raw, explicitParams);
    const outcome = await copySequencer.execute(seq, () => copyGlyph(text));
    clearIconPending(cell, seq);
    if (outcome === "superseded") return false;
    showIconCopyFeedback(cell, entry, true);
    return true;
  } catch {
    clearIconPending(cell, seq);
    // Lỗi fetch của request đã supersede không được ghi đè feedback mới.
    if (seq !== copySequencer.latest()) return false;
    showIconCopyFeedback(cell, entry, false);
    return false;
  }
}

function onIconPick(entry: IconEntry, cell: HTMLButtonElement): void {
  void copyIcon(entry, cell, entry.defaultVariantId);
}

function openIconModal(entry: IconEntry, cell: HTMLButtonElement): void {
  closeModal(false);
  const backdropRef: { el: HTMLElement | null } = { el: null };
  const handle = renderIconModal({
    entry,
    onCopy: (variantId, params) => copyIcon(entry, cell, variantId, params),
    onFailure: () => showIconCopyFeedback(cell, entry, false),
    // Copy của modal cũ hoàn tất muộn không được đóng modal mới: chỉ đóng
    // khi callback thuộc đúng modal đang mở.
    onClose: () => {
      if (modalState?.handle.element === backdropRef.el) closeModal(true);
    },
  });
  backdropRef.el = handle.element;
  modalState = { entry, cell, handle };
  document.getElementById("app")?.appendChild(handle.element);
}

function closeModal(restoreFocus: boolean): void {
  if (!modalState) return;
  const { cell, handle } = modalState;
  modalState = null;
  handle.close();
  if (restoreFocus) {
    if (cell.isConnected) cell.focus({ preventScroll: true });
    else focusSearchInput();
  }
}

// ---- Timer UI (chỉ sửa text, không re-render nút đang focus) ----

function updateTimerUI(): void {
  const now = Date.now();
  settleTimerAtCap(timerState, now);
  const elapsed = elapsedAt(timerState, now);
  updateTimerView({
    timeText: formatTimerMain(elapsed),
    actionLabel: timerActionLabel(timerState, now),
    pinOnOpen,
  });
  updateTimerTabLabel(timerTabLabel(timerState, now));
}

function startTimerLoop(): void {
  if (timerRaf !== null) return;
  const step = (): void => {
    updateTimerUI();
    timerRaf = isTimerRunning(timerState) ? window.requestAnimationFrame(step) : null;
  };
  timerRaf = window.requestAnimationFrame(step);
}

function toggleTimerFromUI(): void {
  const now = Date.now();
  if (timerActionLabel(timerState, now) === "Reset") {
    resetTimer(timerState);
  } else {
    toggleTimer(timerState, now);
  }
  updateTimerUI();
  if (isTimerRunning(timerState)) startTimerLoop();
}

function resetTimerFromUI(): void {
  resetTimer(timerState);
  updateTimerUI();
}

function onPinChange(pin: boolean): void {
  if (pin !== pinOnOpen) {
    pinOnOpen = pin;
    void savePinOnOpen(pin).catch((error: unknown) => {
      console.warn("[glyphjet] cannot save pin_on_open", error);
    });
  }
  updateTimerUI();
}

// ---- PDF progress persistence ----

function schedulePdfProgressSave(progress: LastPdf | null): void {
  lastPdfProgress = progress;
  if (pdfSaveTimer !== null) window.clearTimeout(pdfSaveTimer);
  pdfSaveTimer = window.setTimeout(() => {
    pdfSaveTimer = null;
    // J27: last_pdf + map lịch sử per-file (quay lại file cũ restore đúng chỗ).
    if (lastPdfProgress) recordPdfProgress(lastPdfProgress);
    else void updateSettings({ last_pdf: null }).catch((error: unknown) => {
      console.warn("[glyphjet] cannot save PDF progress", error);
    });
  }, 500);
}

function flushPdfProgress(): void {
  if (pdfSaveTimer !== null) {
    window.clearTimeout(pdfSaveTimer);
    pdfSaveTimer = null;
  }
  const currentProgress = pdfViewer?.getProgressSnapshot();
  if (currentProgress) lastPdfProgress = currentProgress;
  if (lastPdfProgress) recordPdfProgress(lastPdfProgress);
  else void updateSettings({ last_pdf: null }).catch((error: unknown) => {
    console.warn("[glyphjet] cannot flush PDF progress", error);
  });
}

// ---- View machine + landing ----

function activateView(view: AppView, opts: { focus?: boolean } = {}): void {
  navigationGeneration += 1;
  if (activeView === "pdf" && view !== "pdf") {
    flushPdfProgress();
    pdfMountGeneration += 1;
    pdfViewer?.unmount();
  }
  if (view !== "timer" && view !== "code" && lastPickerView !== view) {
    // Nguồn sự thật duy nhất: cập nhật mỗi khi một picker trở thành active.
    lastPickerView = view;
    void savePickerView(view).catch((error: unknown) => {
      console.warn("[glyphjet] cannot save last_picker_view", error);
    });
  }
  if (modalState && view !== activeView) closeModal(false);
  activeView = view;
  renderChrome();
  renderContent();
  document.getElementById("content")?.scrollTo({ top: 0 });
  updateTimerUI();
  if (isTimerRunning(timerState)) startTimerLoop();
  if (opts.focus) focusViewLanding();
}

/**
 * Trình tự mở cửa sổ (Task 9, thay resetSearchOnPopupOpen cũ):
 * load settings -> chọn landing (pin/lastPickerView) -> xoá query hai
 * picker -> render view đích -> focus-đáp. Giữ nguyên type/group browse,
 * filter nguồn Icons, trạng thái Timer; modal luôn đóng; trang về 1.
 */
async function openSequence(): Promise<void> {
  const show = ++showGeneration;
  const navigation = navigationGeneration;
  closeModal(false);
  cancelPendingSearch();
  cancelPendingIconSearch();
  const settings = await getSettings();
  if (show !== showGeneration || navigation !== navigationGeneration) return;
  pinOnOpen = settings.pin_on_open;
  lastPickerView = settings.last_picker_view;
  lastPdfProgress = settings.last_pdf;
  searchFilter = "all";
  setQuery("");
  iconQuery = "";
  iconSearchToken += 1;
  browsePage = 0;
  iconsPage = 0;
  // Owner UAT 2026-12-26: PDF không bị Timer-on cướp view khi mở lại.
  activateView(resolveLandingView(activeView, lastPickerView, pinOnOpen), { focus: true });
}

function onPopupShown(): void {
  if (!initialized) {
    // Show event đến lúc init chưa xong: xếp hàng, xử lý một lần sau init.
    pendingShow = true;
    return;
  }
  void openSequence().catch((error: unknown) => {
    console.warn("[glyphjet] popup open sequence failed", error);
  });
}

function switchFromTimerWithText(char: string): void {
  const dest = routeTypeSwitch(lastPickerView);
  if (dest === "glyphs") {
    const query = getState().query + char;
    cancelPendingSearch();
    setQuery(query);
    if (query.trim() !== "" && !requiresMoreText(query)) scheduleSearch(query);
    else if (query.trim() !== "") setState({ results: [], isLoading: false });
  } else {
    iconQuery += char;
    iconsPage = 0;
    iconSearchToken += 1;
  }
  activateView(dest, { focus: true });
}

function isInputLike(element: HTMLElement): boolean {
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement ||
    element.isContentEditable
  );
}

function handleTimerKey(event: KeyboardEvent, altGraph: boolean): void {
  const target = event.target instanceof HTMLElement ? event.target : null;

  // Space — luật theo target: trên button/input/modal thì native là đường
  // duy nhất (chống double-toggle); ở body mới dùng custom toggle.
  if (event.key === " ") {
    if (target && (isInputLike(target) || target.closest("button"))) return;
    event.preventDefault();
    if (event.repeat) return;
    toggleTimerFromUI();
    return;
  }
  if (event.key === "Delete") {
    if (target && isInputLike(target)) return;
    event.preventDefault();
    if (!event.repeat) resetTimerFromUI();
    return;
  }
  if (event.key === "Backspace") {
    if (target && !isInputLike(target)) event.preventDefault();
    return;
  }
  // Type-to-switch: chỉ khi không ở input, key.length===1, không
  // Ctrl/Meta (trừ AltGr precedence), bỏ qua isComposing.
  if (event.isComposing || event.key.length !== 1) return;
  if (target && (isInputLike(target) || target.closest("input, select, textarea, [contenteditable]"))) {
    return;
  }
  if (event.metaKey) return;
  if ((event.ctrlKey || event.altKey) && !altGraph) return;
  event.preventDefault();
  switchFromTimerWithText(event.key);
}

function installMainKeyboard(): void {
  document.addEventListener("keydown", (event) => {
    const altGraph =
      typeof event.getModifierState === "function" && event.getModifierState("AltGraph");

    // Ctrl+1..5 nhảy view — kể cả khi modal mở (đóng modal rồi nhảy).
    if (event.ctrlKey && !altGraph && !event.metaKey && !event.altKey) {
      if (document.querySelector(".i-code-quit-overlay")) return;
      const view = viewForHotkey(event.key);
      if (view) {
        event.preventDefault();
        closeModal(false);
        activateView(view, { focus: true });
        return;
      }
    }

    if (modalState) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeModal(true);
      }
      // Tab trap + phím trong modal do modal tự xử lý.
      return;
    }

    if (event.ctrlKey && !altGraph && !event.metaKey && !event.altKey) {
      // Quit dialog owns the keyboard: no view shortcuts while it is open.
      if (document.querySelector(".i-code-quit-overlay")) return;
      // Code view chords (Ctrl+O picker / Ctrl+F path / Ctrl+P draft /
      // Ctrl+E mode / Ctrl+S save) work with focus anywhere in Code,
      // including the draft editor — document-level dispatch, not element.
      if (activeView === "code" && codeViewer?.handleAppShortcut(event)) return;
      if (activeView === "timer" && ["a", "c", "x", "v"].includes(event.key.toLowerCase())) {
        event.preventDefault();
      }
      return;
    }

    // Esc stack: modal (trên) -> Timer: pin Bật ẩn thẳng app (Timer là home
    // khi đã ghim — UAT owner 2026-12-14), pin Tắt về lastPickerView -> picker ẩn.
    if (event.key === "Escape") {
      event.preventDefault();
      const quitOverlay = document.querySelector<HTMLElement>(".i-code-quit-overlay");
      if (quitOverlay) {
        quitOverlay.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        return;
      }
      if (activeView === "timer" && !pinOnOpen) activateView(lastPickerView, { focus: true });
      else {
        if (activeView === "pdf") flushPdfProgress();
        void invoke("hide_popup").catch(() => undefined);
      }
      return;
    }

    if (activeView === "timer") {
      handleTimerKey(event, altGraph);
      return;
    }

    // Picker: phím i trên ô Icons mở modal. Chữ khác trên lưới = no-op.
    if (
      activeView === "icons" &&
      event.key.toLowerCase() === "i" &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.isComposing &&
      event.target instanceof HTMLElement
    ) {
      const cell = event.target.closest<HTMLButtonElement>(".i-icon-cell");
      const entry = cell ? getIconEntryByStableId(cell.dataset.stableId ?? "") : undefined;
      if (cell && entry) {
        event.preventDefault();
        openIconModal(entry, cell);
      }
    }
  });
}

async function openPdfFromDrop(path: string): Promise<void> {
  const viewer = await getPdfViewer();
  // J3: switch view TRƯỚC khi load — openPath set isLoading đồng bộ nên mount hiện
  // "Đang mở file…" (J23) ngay; await-load-first làm dead-air vài giây trên file lớn (review F1).
  void viewer.openPath(path);
  if (activeView !== "pdf") activateView("pdf", { focus: true });
  else viewer.focusLanding();
}

async function registerPdfDragDrop(): Promise<void> {
  const { installPdfDragDrop } = await import("./pdf-dragdrop");
  await installPdfDragDrop({
    onPdfDrop: openPdfFromDrop,
    onRejectedDrop: () => {
      void getPdfViewer()
        .then((viewer) => viewer.noteRejectedDrop())
        .catch((error: unknown) => console.warn("[glyphjet] PDF viewer module failed to load", error));
    },
    isModalOpen: () => modalState !== null,
  });
}

/** DEV-only hooks để chụp verify (?seedTimerMs=, ?view=) — production không đọc. */
function applyDevHooks(): void {
  if (!import.meta.env.DEV || typeof location === "undefined") return;
  const params = new URLSearchParams(location.search);
  const seed = Number(params.get("seedTimerMs"));
  if (Number.isFinite(seed) && seed > 0) timerState.accumulatedMs = clampElapsed(seed);
  const view = params.get("view");
  if (view === "code" || view === "pdf" || view === "timer" || view === "icons" || view === "glyphs") {
    devLandingOverride = view;
  }
}

async function init(): Promise<void> {
  // Attach the focus listener before any heavy work so the first popup show
  // is not missed while the search index is still building. Await đăng ký:
  // show đến trước khi listener sẵn sàng sẽ không bị rơi mất.
  await listen("glyphjet-shown", onPopupShown).catch((error: unknown) => {
    console.warn("[glyphjet] focus event unavailable", error);
  });
  // Tray Exit handshake: Rust no longer quits blindly; the frontend owns
  // draft state and must confirm clean/saved/discarded first.
  void listen("glyphjet-quit-requested", async () => {
    if (!codeViewer || !codeViewer.hasDirtyDraft()) {
      void invoke("quit_app").catch(() => undefined);
      return;
    }
    void invoke("show_popup").catch(() => undefined);
    activateView("code", { focus: false });
    const choice = await codeViewer.confirmQuit();
    if (choice === "discard") {
      void invoke("quit_app").catch(() => undefined);
    } else if (choice === "save") {
      const saved = await codeViewer.saveDraftAndCopy();
      if (saved) void invoke("quit_app").catch(() => undefined);
    }
  }).catch((error: unknown) => {
    console.warn("[glyphjet] quit handshake unavailable", error);
  });
  void registerPdfDragDrop().catch((error: unknown) => {
    console.warn("[glyphjet] PDF drag-drop unavailable", error);
  });

  // Index build happens while the spotlight is still hidden, so the first
  // hotkey open has browse/search ready instantly.
  ensureSearchInit();
  const settings = await getSettings();
  pinOnOpen = settings.pin_on_open;
  lastPickerView = settings.last_picker_view;
  lastPdfProgress = settings.last_pdf;

  const validType = (["emoji", "symbol", "kaomoji"] as IconType[]).includes(settings.last_type)
    ? settings.last_type
    : "emoji";
  const groups = getGroups(validType);
  const validGroup = groups.some((group) => group.id === settings.last_category)
    ? settings.last_category
    : getDefaultGroup(validType);

  setState({
    mode: "browse",
    query: "",
    currentType: validType,
    currentGroup: validGroup,
    results: [],
    isLoading: false,
  });

  applyDevHooks();
  activeView = devLandingOverride ?? (pinOnOpen ? "timer" : lastPickerView);

  // Show đã được xếp hàng lúc init: openSequence bên dưới lo render/focus
  // landing — render ở đây nữa là double-render (và focus sai đích).
  if (!pendingShow) {
    renderChrome();
    renderContent();
    updateTimerUI();
    focusViewLanding();
  }

  setBrowsePageHandler(goToBrowsePage);
  setIconPageHandler(goToIconPage);
  installKeyboardNavigation((view) => activateView(view, { focus: false }));
  installMainKeyboard();
  initialized = true;

  if (pendingShow) {
    pendingShow = false;
    void openSequence().catch((error: unknown) => {
      console.warn("[glyphjet] queued popup open failed", error);
    });
  }
}

void init().catch((error: unknown) => {
  console.error("[glyphjet] startup failed", error);
  document.getElementById("chrome")?.replaceChildren();
  document
    .getElementById("content")
    ?.replaceChildren(renderEmpty("GlyphJet could not load. Restart the app."));
});
