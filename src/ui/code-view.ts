// Code view controller (T2 reader). The Rust side in src-tauri/src/code.rs is
// the security boundary; this module only submits user-confirmed opens and
// renders what the narrow commands return. Scratch/draft arrives in T3.
import { invoke } from "@tauri-apps/api/core";

export function parseOpenPath(input: string): string {
  let path = input.trim();
  if (path.startsWith('"') && path.endsWith('"') && path.length >= 2) path = path.slice(1, -1);
  if (/^file:/i.test(path)) {
    let url: URL;
    try { url = new URL(path); } catch { throw new Error("File URL không hợp lệ"); }
    if (url.protocol !== "file:" || url.host || url.search || url.hash || /%(?:2f|5c)/i.test(url.pathname)) {
      throw new Error("Chỉ hỗ trợ file URL local");
    }
    try { path = decodeURIComponent(url.pathname).replace(/^\/(?=[a-zA-Z]:\/)/, "").replaceAll("/", "\\"); }
    catch { throw new Error("File URL mã hóa không hợp lệ"); }
  }
  if (!/^[a-zA-Z]:[\\/]/.test(path) || path.slice(2).includes(":") || /[\x00-\x1f"<>|?*]/.test(path)) {
    throw new Error("Cần đường dẫn file tuyệt đối trên ổ local, không kèm số dòng");
  }
  return path;
}

export function isCodeIntentCurrent(
  expectedGeneration: number,
  currentGeneration: number,
  activeView: string,
  focusUnchanged = true,
): boolean {
  return expectedGeneration === currentGeneration && activeView === "code" && focusUnchanged;
}

/** Hard cap shared with the Rust resolver: at most 16 join candidates. */
export const WRAPPED_MAX_CANDIDATES = 16;

/**
 * A wrapped path arrives with real line breaks. Each break (plus the
 * indentation spaces/tabs hugging it) is one boundary with two possible
 * joins: remove it entirely, or collapse it into a single space. Every other
 * space in the text is kept verbatim. Returns 2^boundaries variants in a
 * deterministic order (all-removals first), or null when the combinatorics
 * exceed WRAPPED_MAX_CANDIDATES.
 */
export function inferWrappedJoinVariants(raw: string): string[] | null {
  const spans: Array<[number, number]> = [];
  const boundary = /[ \t]*(?:\r\n|\r|\n)[ \t]*/g;
  let match: RegExpExecArray | null;
  while ((match = boundary.exec(raw)) !== null) spans.push([match.index, match.index + match[0].length]);
  if (spans.length === 0) return [];
  if (2 ** spans.length > WRAPPED_MAX_CANDIDATES) return null;
  const variants: string[] = [];
  for (let mask = 0; mask < 2 ** spans.length; mask++) {
    let joined = "";
    let cursor = 0;
    for (let i = 0; i < spans.length; i++) {
      joined += raw.slice(cursor, spans[i][0]);
      if ((mask >> i) & 1) joined += " ";
      cursor = spans[i][1];
    }
    joined += raw.slice(cursor);
    variants.push(joined);
  }
  return variants;
}

// ---- Markdown preview (safe renderer over markdown-it tokens) ----

export interface PreviewRender {
  html: string;
  fences: string[];
}

export type ImageRefKind = "local" | "https" | "blocked";
export type LinkHrefKind = "anchor" | "external" | "blocked";

export function classifyImageRef(src: string): ImageRefKind {
  const value = src.trim();
  if (/^https:\/\//i.test(value)) return "https";
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("//") || value.startsWith("/") || value.startsWith("\\")) {
    return "blocked";
  }
  return "local";
}

export function classifyLinkHref(href: string): LinkHrefKind {
  const value = href.trim();
  if (value.startsWith("#")) return "anchor";
  if (/^https?:\/\//i.test(value)) return "external";
  return "blocked";
}

export function slugifyHeading(text: string): string {
  return text
    .replaceAll("đ", "d")
    .replaceAll("Đ", "D")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Image destinations in Markdown `![alt](dest)` (angle form supported). */
export function scanMarkdownImageRefs(text: string): string[] {
  const refs: string[] = [];
  const pattern = /!\[[^\]]*\]\((<[^>]+>|[^)\s]+)(?:\s+[^)]*)?\)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const raw = match[1] ?? "";
    refs.push(raw.startsWith("<") ? raw.slice(1, -1) : raw);
  }
  return refs;
}

const COPY_ICON_SVG =
  '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>';
const CHECK_ICON_SVG =
  '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Preview-only display transform: hides a YAML frontmatter block at the very
 * start of the text when (and only when) a closing `---` delimiter exists.
 * An opening delimiter without a closer, and every `---` after the first
 * line, are left untouched (normal horizontal rules keep rendering). The
 * value returned is never written back into source text, Raw mode, the draft
 * buffer, copy or save.
 */
export function stripYamlFrontmatterForPreview(text: string): string {
  const opening = /^(?:\uFEFF)?---[ \t]*(?:\r?\n)/.exec(text);
  if (!opening) return text;
  const start = opening[0].length;
  const closing = /^---[ \t]*(?:\r?\n|$)/m.exec(text.slice(start));
  if (!closing) return text;
  return text.slice(start + closing.index + closing[0].length);
}

/**
 * Build a Preview renderer on a markdown-it instance. Raw HTML is escaped by
 * the caller passing html:false; link/image rules here never emit a remote
 * auto-loading src and never emit executable schemes.
 */
export function createPreviewRenderer(md: any): (src: string) => PreviewRender {
  md.renderer.rules.heading_open = (tokens: any[], idx: number, options: any, env: any, self: any) => {
    const inline = tokens[idx + 1];
    const text = inline?.children?.map((child: any) => child.content ?? "").join("") ?? "";
    let slug = slugifyHeading(text) || "section";
    const seen: Map<string, number> = env.slugSeen ?? (env.slugSeen = new Map());
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    if (count > 0) slug = `${slug}-${count}`;
    tokens[idx].attrSet("id", slug);
    return self.renderToken(tokens, idx, options, env);
  };

  md.renderer.rules.link_open = (tokens: any[], idx: number, _options: any, env: any) => {
    const href = tokens[idx].attrGet("href") ?? "";
    const kind = classifyLinkHref(href);
    (env.linkKinds ??= []).push(kind);
    if (kind === "anchor") return `<a href="${escapeHtml(href)}" data-code-anchor="">`;
    if (kind === "external") return `<a href="${escapeHtml(href)}" data-code-external="">`;
    return `<span data-code-blocked-link="">`;
  };

  md.renderer.rules.link_close = (_tokens: any[], _idx: number, _options: any, env: any) => {
    const kind = (env.linkKinds ?? []).pop() ?? "blocked";
    return kind === "blocked" ? "</span>" : "</a>";
  };

  md.renderer.rules.image = (tokens: any[], idx: number) => {
    const token = tokens[idx];
    const src = token.attrGet("src") ?? "";
    const alt = token.content ?? "";
    const kind = classifyImageRef(src);
    if (kind === "https") {
      return `<button type="button" class="i-code-img-https" data-code-https="${escapeHtml(src)}">Tải ảnh${alt ? `: ${escapeHtml(alt)}` : ""}</button>`;
    }
    if (kind === "local") {
      return `<img class="i-code-img" data-code-asset="${escapeHtml(src)}" alt="${escapeHtml(alt)}">`;
    }
    return `<span class="i-code-img-blocked">[Ảnh bị chặn${alt ? `: ${escapeHtml(alt)}` : ""}]</span>`;
  };

  md.renderer.rules.fence = (tokens: any[], idx: number, _options: any, env: any) => {
    const fenceIndex = env.fences.push(tokens[idx].content) - 1;
    const language = String(tokens[idx].info ?? "").trim().split(/\s+/)[0].toLowerCase();
    const isMermaid = language === "mermaid" || language === "mmd";
    const mermaid = isMermaid ? ` data-code-mermaid="${fenceIndex}"` : "";
    // Icon-only copy button (check on success). For Mermaid it stays until
    // the diagram loads successfully, then hides with the source <pre>.
    const copyBtn = `<button type="button" class="i-code-copy" data-code-copy="${fenceIndex}" aria-label="Sao chép khối code" title="Sao chép">${COPY_ICON_SVG}</button>`;
    return `<div class="i-code-fencewrap"${mermaid}>${copyBtn}<pre><code>${escapeHtml(tokens[idx].content)}</code></pre></div>`;
  };

  return (src: string): PreviewRender => {
    const env = { fences: [] as string[], linkKinds: [] as string[], slugSeen: new Map<string, number>() };
    const tokens = md.parse(src, env);
    return { html: md.renderer.render(tokens, md.options, env), fences: env.fences };
  };
}

// ---- Controller ----

interface OpenedCode {
  token: string;
  text: string;
  fileName: string;
}

interface CodeAsset {
  mime: string;
  dataBase64: string;
}

interface PickedCode {
  path: string;
  name: string;
}

type CodeMode = "raw" | "preview";

interface DocState {
  path: string;
  fileName: string;
  token: string;
  text: string;
}

type AssetJob =
  | { kind: "rust"; img: HTMLImageElement; ref: string; token: string; generation: number }
  | { kind: "draft"; img: HTMLImageElement; bytes: Uint8Array; mime: string; generation: number; draftGeneration: number };

const EXPORT_ERRORS: Record<string, string> = {
  bad_format: "Định dạng lưu không hợp lệ.",
  too_large: "Nháp hoặc ảnh vượt quá giới hạn (2 MiB chữ / 8 MiB mỗi ảnh).",
  images_require_markdown: "Nháp có ảnh: chọn Markdown, hoặc xoá ảnh trước khi lưu TXT.",
  unresolved_ref: "Còn ảnh tham chiếu chưa có trong bản lưu. Gỡ ảnh đó hoặc dán lại trước khi lưu.",
  blocked_ref: "Còn ảnh bị chặn (scheme lạ) trong nháp.",
  duplicate_asset: "Trùng tên ảnh trong nháp.",
  invalid_image: "Ảnh dán vào hỏng hoặc không hỗ trợ.",
  invalid_ref: "Tên ảnh không hợp lệ.",
  publish_failed: "Không ghi được bản lưu mới.",
  unsupported_ref: "Ảnh dạng tham chiếu ![alt][ref] chưa hỗ trợ khi lưu — đổi sang ![alt](đường dẫn).",
};

interface ExportedCode {
  path: string;
}

const OPEN_ERRORS: Record<string, string> = {
  invalid_path: "Cần đường dẫn file tuyệt đối trên ổ local, không kèm số dòng hoặc luồng dữ liệu.",
  not_found: "Không tìm thấy file.",
  not_local_volume: "Chỉ mở được file trên ổ đĩa cục bộ (ổ mạng bị từ chối).",
  too_large: "File vượt quá giới hạn 2 MiB.",
  invalid_encoding: "File không đọc được như UTF-8/UTF-16 hợp lệ.",
  binary_file: "File có vẻ là nhị phân, không đọc dạng chữ được.",
  reparse_point: "File nằm sau liên kết (symlink/junction) nên bị từ chối.",
  read_failed: "Không đọc được file.",
};

const WRAP_RESOLVE_ERRORS: Record<string, string> = {
  ambiguous_path: "Đường dẫn xuống dòng có nhiều cách nối đều trỏ tới file hợp lệ. Sửa trực tiếp trong ô path (xoá chỗ xuống dòng) rồi Enter.",
  not_found: "Không tìm thấy file: không cách nối dòng nào khớp. Kiểm tra lại đường dẫn rồi Enter.",
  invalid_path: OPEN_ERRORS.invalid_path,
};

const ASSET_ERRORS: Record<string, string> = {
  invalid_ref: "Ảnh tham chiếu không hợp lệ.",
  outside_root: "Ảnh nằm ngoài thư mục của tài liệu nên bị chặn.",
  invalid_token: "Tài liệu đã thay đổi, vui lòng mở lại file.",
  not_local_volume: "Ảnh nằm trên ổ mạng nên bị chặn.",
  invalid_image: "Ảnh hỏng hoặc định dạng không hỗ trợ.",
  image_too_large: "Ảnh vượt quá giới hạn 8 MiB hoặc 16 megapixel.",
  too_large: "Ảnh vượt quá giới hạn 8 MiB.",
  not_found: "Không tìm thấy ảnh.",
  read_failed: "Không đọc được ảnh.",
};

const FETCH_ERRORS: Record<string, string> = {
  bad_url: "URL ảnh không hợp lệ.",
  unsupported_scheme: "Chỉ hỗ trợ tải ảnh https.",
  non_public_address: "Địa chỉ máy chủ không phải máy chủ công cộng nên bị chặn.",
  dns_failed: "Không phân giải được tên máy chủ.",
  http_failed: "Không tải được ảnh.",
  remote_status: "Máy chủ trả lỗi khi tải ảnh.",
  too_large: "Ảnh vượt quá giới hạn 8 MiB.",
  invalid_image: "Nội dung tải về không phải ảnh hợp lệ.",
  image_too_large: "Ảnh vượt quá giới hạn kích thước.",
};

function errorMessage(error: unknown, table: Record<string, string>, fallback: string): string {
  const code = String(error);
  return table[code] ?? fallback;
}

function isMarkdownName(fileName: string): boolean {
  return /\.(md|markdown)$/i.test(fileName);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export class CodeViewController {
  readonly isIntentCurrent = isCodeIntentCurrent;

  private readonly root = document.createElement("div");
  private readonly pathInput = document.createElement("input");
  private readonly errorBox = document.createElement("div");
  private readonly fileLabel = document.createElement("span");
  private readonly reloadBtn = document.createElement("button");
  private readonly rawBtn = document.createElement("button");
  private readonly previewBtn = document.createElement("button");
  private readonly gutter = document.createElement("div");
  private readonly pre = document.createElement("pre");
  private readonly codeEl = document.createElement("code");
  private readonly rawView = document.createElement("div");
  private readonly previewView = document.createElement("div");
  private readonly editor = document.createElement("textarea");
  private readonly saveStatus = document.createElement("div");
  private readonly saveBtn = document.createElement("button");
  private readonly formatMdBtn = document.createElement("button");
  private readonly formatTxtBtn = document.createElement("button");
  private readonly clearBtn = document.createElement("button");

  private doc: DocState | null = null;
  private mode: CodeMode = "raw";
  private readonly modeByPath = new Map<string, CodeMode>();
  private readonly scrollByPath = new Map<string, { top: number; left: number }>();
  private readonly blobUrls = new Set<string>();
  private readonly mermaidBlobUrls = new Set<string>();
  private fences: string[] = [];
  private previewCache: { text: string; render: PreviewRender } | null = null;
  private scratch: { text: string; format: "md" | "txt" } | null = null;
  private scratchActive = false;
  private draftMode: CodeMode = "raw";
  private readonly draftAssets = new Map<string, { bytes: Uint8Array; mime: string; pending: boolean; expected: number }>();
  private assetCounter = 0;
  private savedCaret = { start: 0, end: 0 };
  private draftEditorScroll = 0;
  private draftPreviewScroll = 0;
  private readonly onContentScroll = () => {
    if (this.root.isConnected && this.scratchActive && this.draftMode === "preview") {
      this.draftPreviewScroll = this.contentEl()?.scrollTop ?? 0;
    }
  };
  private lastSavedText: string | null = null;
  private savePending = false;
  private pendingImageInserts = 0;
  private draftGeneration = 0;
  private quitDialogPromise: Promise<"save" | "discard" | "cancel"> | null = null;
  private previewRenderer: ((src: string) => PreviewRender) | null = null;
  private renderGeneration = 0;
  private openQueue: { path: string; generation: number; focusAfter: boolean } | null = null;
  private openRunning = false;
  private openGeneration = 0;
  private focusGeneration = 0;
  private wrappedPending: { display: string; candidates: string[]; epoch: number } | null = null;
  private wrappedEpoch = 0;
  private wrappedResolving = false;
  private assetInFlight = 0;
  private readonly assetQueue: AssetJob[] = [];
  private observer: IntersectionObserver | null = null;
  private successTimer: number | null = null;
  private saveStatusGeneration = 0;

  constructor() {
    this.root.className = "i-code-root";

    const toolbar = document.createElement("div");
    toolbar.className = "i-code-toolbar";

    this.pathInput.className = "i-code-path i-search-input";
    this.pathInput.type = "text";
    this.pathInput.setAttribute("aria-label", "Đường dẫn file");
    this.pathInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void this.openFromInput();
      }
    });
    this.pathInput.addEventListener("paste", (event) => this.onPathPaste(event));
    this.pathInput.addEventListener("input", () => {
      this.bumpWrapped();
      this.syncClearBtn();
    });

    this.clearBtn.type = "button";
    this.clearBtn.className = "i-code-btn i-code-clear";
    this.clearBtn.textContent = "×";
    this.clearBtn.hidden = true;
    this.clearBtn.setAttribute("aria-label", "Xoá path và tài liệu đang mở");
    this.clearBtn.addEventListener("click", () => this.resetToEmpty());

    const pickBtn = this.makeButton("Chọn file…", () => void this.pickFile());

    this.reloadBtn = this.makeButton("Tải lại", () => void this.reloadCurrent());
    this.reloadBtn.hidden = true;

    this.rawBtn = this.makeButton("Xem", () => this.toggleModeCurrent());
    this.previewBtn = this.makeButton("Preview", () => this.setMode("preview"));
    this.rawBtn.hidden = true;
    this.previewBtn.hidden = true;

    const draftBtn = this.makeButton("Nháp", () => this.enterScratch());
    this.saveBtn.className = "i-code-btn";
    this.saveBtn.textContent = "Lưu + copy path";
    this.saveBtn.hidden = true;
    this.saveBtn.addEventListener("click", () => void this.saveDraft());
    this.formatMdBtn = this.makeButton("MD", () => this.setDraftFormat("md"));
    this.formatTxtBtn = this.makeButton("TXT", () => this.setDraftFormat("txt"));
    this.formatMdBtn.hidden = true;
    this.formatTxtBtn.hidden = true;

    this.fileLabel.className = "i-code-file";
    toolbar.append(this.pathInput, this.clearBtn, pickBtn, this.rawBtn, this.saveBtn, draftBtn, this.saveStatus);

    this.errorBox.className = "i-code-error";
    this.errorBox.hidden = true;
    this.errorBox.setAttribute("role", "alert");

    this.gutter.className = "i-code-gutter";
    this.gutter.setAttribute("aria-hidden", "true");
    this.pre.className = "i-code-pre";
    this.pre.tabIndex = 0;
    this.pre.setAttribute("aria-label", "Nội dung file");
    this.pre.appendChild(this.codeEl);
    this.rawView.className = "i-code-raw";
    this.rawView.hidden = true;
    this.rawView.append(this.gutter, this.pre);

    this.previewView.className = "i-code-preview";
    this.previewView.tabIndex = 0;
    this.previewView.setAttribute("aria-label", "Xem trước Markdown");
    this.previewView.hidden = true;
    this.previewView.addEventListener("click", (event) => this.onPreviewClick(event));
    this.previewView.addEventListener("paste", (event) => this.onPreviewPaste(event));

    this.editor.className = "i-code-editor";
    this.editor.spellcheck = false;
    this.editor.setAttribute("aria-label", "Nháp");
    this.editor.hidden = true;
    this.editor.addEventListener("input", () => this.syncDraftFromEditor());
    this.editor.addEventListener("scroll", () => { this.draftEditorScroll = this.editor.scrollTop; });
    this.editor.addEventListener("keyup", () => this.captureCaret());
    this.editor.addEventListener("click", () => this.captureCaret());
    this.editor.addEventListener("select", () => this.captureCaret());
    this.editor.addEventListener("paste", (event) => this.onEditorPaste(event));
    this.editor.addEventListener("keydown", (event) => this.onEditorKeydown(event));

    this.saveStatus.className = "i-code-saved";
    this.saveStatus.hidden = true;
    this.saveStatus.setAttribute("role", "status");

    this.root.addEventListener("focusin", () => {
      this.focusGeneration += 1;
    });

    this.root.append(toolbar, this.errorBox, this.editor, this.rawView, this.previewView);
  }

  private makeButton(label: string, onClick: () => void): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "i-code-btn";
    button.textContent = label;
    button.addEventListener("click", onClick);
    return button;
  }

  mount(container: HTMLElement): void {
    // Re-entering the code view is a new intent: drop pending wrapped state.
    this.bumpWrapped();
    container.removeEventListener("scroll", this.onContentScroll);
    container.addEventListener("scroll", this.onContentScroll);
    container.appendChild(this.root);
    if (this.doc || this.scratchActive) void this.renderDoc();
  }

  beforeUnmount(container: HTMLElement): void {
    if (!container.contains(this.root)) return;
    if (this.scratchActive) {
      if (this.draftMode === "raw") {
        this.captureCaret();
        this.draftEditorScroll = this.editor.scrollTop;
      } else {
        this.draftPreviewScroll = container.scrollTop;
      }
    } else {
      this.saveScroll();
    }
    this.bumpWrapped();
    ++this.openGeneration;
    ++this.focusGeneration;
    ++this.renderGeneration;
    this.openQueue = null;
    container.removeEventListener("scroll", this.onContentScroll);
  }

  focusLanding(): void {
    if (this.scratchActive || this.doc) this.focusReader();
    else this.pathInput.focus({ preventScroll: true });
  }

  private focusReaderSoon(token: number): void {
    if (token === this.focusGeneration) this.focusReader();
  }

  private focusReader(): void {
    if (this.scratchActive) {
      (this.draftMode === "raw" ? this.editor : this.previewView).focus({ preventScroll: true });
      return;
    }
    (this.mode === "raw" ? this.pre : this.previewView).focus({ preventScroll: true });
  }

  private contentEl(): HTMLElement | null {
    return document.getElementById("content");
  }

  private showError(message: string): void {
    this.errorBox.textContent = message;
    this.errorBox.hidden = false;
  }

  private hideError(): void {
    this.errorBox.hidden = true;
    this.errorBox.textContent = "";
  }

  /** Hides the saved/status row and cancels its pending auto-hide timer. */
  private hideSavedStatus(): void {
    this.saveStatusGeneration += 1;
    if (this.successTimer !== null) {
      window.clearTimeout(this.successTimer);
      this.successTimer = null;
    }
    this.saveStatus.hidden = true;
    this.saveStatus.replaceChildren();
  }

  private syncClearBtn(): void {
    this.clearBtn.hidden = this.pathInput.value.length === 0;
  }

  /**
   * R2 clear: Enter on an empty path or the × button returns Code to the
   * initial no-document state. The RAM draft, pending image inserts and the
   * quit guard stay untouched; stale async work (open, wrapped resolve,
   * render, assets, focus) is invalidated via generation bumps, and stale
   * error/status text is hidden. The view becomes empty even from draft;
   * its RAM buffer remains available when the user selects Nháp again.
   */
  public resetToEmpty(): void {
    this.bumpWrapped();
    ++this.openGeneration;
    this.openQueue = null;
    ++this.focusGeneration;
    this.pathInput.value = "";
    this.syncClearBtn();
    this.hideError();
    this.hideSavedStatus();
    if (this.scratchActive && this.draftMode === "raw") this.syncDraftFromEditor();
    this.scratchActive = false;
    this.revokeBlobs();
    this.observer?.disconnect();
    this.assetQueue.length = 0;
    this.doc = null;
    void this.renderDoc();
    this.pathInput.focus({ preventScroll: true });
  }

  /** Any new user intent (typing, pasting, picking, draft, mode, remount) kills staged wrapped state and in-flight resolution. */
  private bumpWrapped(): void {
    this.wrappedPending = null;
    this.wrappedEpoch += 1;
  }

  private onPathPaste(event: ClipboardEvent): void {
    const text = event.clipboardData?.getData("text/plain") ?? "";
    // Ordinary paste (even with spaces) stays fully native.
    if (!text || !/\r|\n/.test(text)) return;
    event.preventDefault();
    this.applyWrappedPaste(text);
  }

  /**
   * Wrapped-clipboard paste: infer the possible joins, canonicalize each full
   * candidate through parseOpenPath, stage them for Enter-time resolution.
   * Nothing is opened or probed here.
   */
  private applyWrappedPaste(text: string): void {
    const input = this.pathInput;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    const before = input.value.slice(0, start);
    const after = input.value.slice(end);
    const variants = inferWrappedJoinVariants(text);
    if (variants === null) {
      this.bumpWrapped();
      this.showError(`Đường dẫn xuống dòng quá nhiều (tối đa ${Math.log2(WRAPPED_MAX_CANDIDATES)} chỗ ngắt). Nối thành một dòng rồi dán lại.`);
      return;
    }
    const candidates: string[] = [];
    let parseError: string | null = null;
    for (const variant of variants) {
      try {
        const canonical = parseOpenPath(before + variant + after);
        if (!candidates.includes(canonical)) candidates.push(canonical);
      } catch (error) {
        parseError ??= error instanceof Error ? error.message : "Đường dẫn không hợp lệ.";
      }
    }
    if (candidates.length === 0) {
      this.bumpWrapped();
      this.showError(parseError ?? "Đường dẫn không hợp lệ.");
      return;
    }
    this.bumpWrapped();
    this.hideError();
    input.value = candidates[0];
    this.syncClearBtn();
    const caret = candidates[0].length;
    try {
      input.setSelectionRange(caret, caret);
    } catch {
      // Selection placement is best-effort right after showing the value.
    }
    this.wrappedPending = { display: candidates[0], candidates: [...candidates], epoch: this.wrappedEpoch };
  }

  private async openFromInput(): Promise<void> {
    if (!this.pathInput.value.trim()) {
      // R2: Enter on an empty path resets Code to the initial empty state
      // instead of just dismissing the error row.
      this.resetToEmpty();
      return;
    }
    const pending = this.wrappedPending;
    if (pending && pending.epoch === this.wrappedEpoch && this.pathInput.value === pending.display && this.root.isConnected) {
      await this.resolveWrappedAndOpen(pending);
      return;
    }
    this.wrappedPending = null;
    let path: string;
    try {
      path = parseOpenPath(this.pathInput.value);
    } catch (error) {
      this.showError(error instanceof Error ? error.message : "Đường dẫn không hợp lệ.");
      return;
    }
    await this.openPath(path, true);
  }

  private async resolveWrappedAndOpen(pending: { display: string; candidates: string[]; epoch: number }): Promise<void> {
    if (this.wrappedResolving) return; // repeated Enter while in flight: no duplicate invokes
    this.wrappedResolving = true;
    const epoch = this.wrappedEpoch;
    try {
      const resolved = await invoke<string>("resolve_wrapped_code_path", { candidates: pending.candidates });
      if (epoch !== this.wrappedEpoch || this.pathInput.value !== pending.display || !this.root.isConnected) return; // stale intent
      this.wrappedPending = null;
      this.pathInput.value = resolved;
      this.syncClearBtn();
      await this.openPath(resolved, true);
    } catch (error) {
      if (epoch !== this.wrappedEpoch || !this.root.isConnected) return;
      this.showError(errorMessage(error, WRAP_RESOLVE_ERRORS, "Không mở được file."));
    } finally {
      this.wrappedResolving = false;
    }
  }

  private async pickFile(): Promise<void> {
    // Opening the picker is a new intent; a pending wrapped resolve is dead.
    this.bumpWrapped();
    const generation = ++this.openGeneration;
    let picked: PickedCode | null = null;
    try {
      picked = await invoke<PickedCode | null>("pick_code_file");
    } catch {
      if (generation === this.openGeneration) this.showError("Không mở được hộp chọn file.");
      return;
    }
    if (!picked || generation !== this.openGeneration) return;
    this.pathInput.value = picked.path;
    this.syncClearBtn();
    await this.openPath(picked.path, true);
  }

  /** Serialize opens and coalesce to the latest requested path. */
  private async openPath(path: string, focusReaderAfter: boolean): Promise<void> {
    // Any open (recents, pick, reload, resolved wrapped path) is a new intent.
    this.bumpWrapped();
    const generation = ++this.openGeneration;
    this.openQueue = { path, generation, focusAfter: focusReaderAfter };
    if (this.openRunning) return;
    this.openRunning = true;
    try {
      while (this.openQueue !== null) {
        const job = this.openQueue;
        this.openQueue = null;
        await this.openOnce(job.path, job.generation, job.focusAfter);
      }
    } finally {
      this.openRunning = false;
    }
  }

  private saveScroll(): void {
    if (!this.doc) return;
    this.scrollByPath.set(this.doc.path, {
      top: this.contentEl()?.scrollTop ?? 0,
      left: this.pre.scrollLeft,
    });
  }

  private async openOnce(path: string, generation: number, focusReaderAfter: boolean): Promise<void> {
    const focusToken = this.focusGeneration;
    this.hideError();
    this.fileLabel.textContent = "Đang mở…";
    this.fileLabel.title = "";
    try {
      const opened = await invoke<OpenedCode>("open_code_source", { path });
      if (generation !== this.openGeneration) return;
      if (this.doc && this.doc.path !== path) this.saveScroll();
      this.revokeBlobs();
      this.observer?.disconnect();
      this.doc = { path, fileName: opened.fileName, token: opened.token, text: opened.text };
      this.scratchActive = false;
      this.renderGeneration += 1;
      this.previewCache = null;
      this.fences = [];
      this.assetQueue.length = 0;
      this.mode = this.modeByPath.get(path) ?? (isMarkdownName(opened.fileName) ? "preview" : "raw");
      await this.renderDoc();
      if (generation === this.openGeneration && focusReaderAfter) this.focusReaderSoon(focusToken);
    } catch (error) {
      if (generation === this.openGeneration) {
        this.showError(errorMessage(error, OPEN_ERRORS, "Không mở được file."));
        this.updateToolbar();
      }
    }
  }

  private async reloadCurrent(): Promise<void> {
    if (!this.doc) return;
    const path = this.doc.path;
    const content = this.contentEl();
    const max = content ? content.scrollHeight - content.clientHeight : 0;
    const ratio = content && max > 0 ? content.scrollTop / max : 0;
    this.scrollByPath.delete(path);
    await this.openPath(path, false);
    const restored = this.contentEl();
    if (restored && this.doc?.path === path) {
      restored.scrollTop = ratio * Math.max(0, restored.scrollHeight - restored.clientHeight);
    }
  }

  private setMode(mode: CodeMode): void {
    this.bumpWrapped();
    if (this.scratchActive) {
      this.setDraftMode(mode);
      return;
    }
    if (!this.doc || this.mode === mode) return;
    this.saveScroll();
    this.mode = mode;
    this.modeByPath.set(this.doc.path, mode);
    const token = ++this.focusGeneration;
    void this.renderDoc().then(() => this.focusReaderSoon(token));
  }

  private updateToolbar(): void {
    const scratch = this.scratchActive ? this.scratch : null;
    const isMarkdown = scratch ? scratch.format === "md" : this.doc !== null && isMarkdownName(this.doc.fileName);
    this.reloadBtn.hidden = true;
    this.rawBtn.hidden = !scratch || !isMarkdown;
    this.rawBtn.textContent = this.draftMode === "raw" ? "Xem" : "Viết";
    this.previewBtn.hidden = true;
    const currentMode = scratch ? this.draftMode : this.mode;
    this.rawBtn.setAttribute("aria-pressed", String(currentMode === "raw"));
    this.previewBtn.setAttribute("aria-pressed", String(currentMode === "preview"));
    this.saveBtn.hidden = !scratch;
    this.formatMdBtn.hidden = true;
    this.formatTxtBtn.hidden = true;
    if (scratch) {
      this.saveBtn.disabled = this.pendingImageInserts > 0 || this.savePending;
      this.formatMdBtn.setAttribute("aria-pressed", String(scratch.format === "md"));
      this.formatTxtBtn.setAttribute("aria-pressed", String(scratch.format === "txt"));
      this.fileLabel.textContent = this.hasDirtyDraft() ? "Nháp · chưa lưu" : "Nháp";
      this.fileLabel.title = "";
    } else {
      this.fileLabel.textContent = this.doc ? this.doc.fileName : "";
      this.fileLabel.title = this.doc ? this.doc.path : "";
    }
  }

  private async renderDoc(): Promise<void> {
    this.renderGeneration += 1;
    // Draft preview shares the file-preview element; mark it so CSS can make
    // it fill the remaining viewport like the draft editor does.
    this.previewView.classList.toggle("i-code-draft-preview", this.scratchActive);
    if (this.scratchActive && this.scratch) {
      await this.renderScratchBody();
      return;
    }
    const doc = this.doc;
    this.updateToolbar();
    this.root.dataset.codeHasDoc = String(doc !== null);
    this.editor.hidden = true;
    this.rawView.hidden = !doc || this.mode !== "raw";
    this.previewView.hidden = !doc || this.mode !== "preview";
    if (!doc) {
      // Cleared/empty state: drop the previous document DOM so hidden preview
      // images stop holding blob memory alive.
      this.previewView.replaceChildren();
      this.codeEl.textContent = "";
      this.gutter.textContent = "";
      this.fences = [];
      return;
    }

    if (this.mode === "raw") {
      this.codeEl.textContent = doc.text;
      const lines = doc.text.split("\n").length;
      let numbers = "";
      for (let i = 1; i <= lines; i++) numbers += `${i}\n`;
      this.gutter.textContent = numbers;
      const saved = this.scrollByPath.get(doc.path);
      this.pre.scrollLeft = saved?.left ?? 0;
      const content = this.contentEl();
      if (content) content.scrollTop = saved?.top ?? 0;
      return;
    }

    await this.renderPreviewForText(doc.text, (generation) => generation === this.renderGeneration && this.doc === doc && !this.scratchActive);
    if (this.doc !== doc || this.scratchActive || this.mode !== "preview") return;
    const saved = this.scrollByPath.get(doc.path);
    const content = this.contentEl();
    if (content) content.scrollTop = saved?.top ?? 0;
  }

  private async renderPreviewForText(
    text: string,
    isCurrent: (generation: number) => boolean,
  ): Promise<void> {
    const generation = ++this.renderGeneration;
    // Frontmatter is a display concern of Preview only; everything downstream
    // (cache key, fences, HTML) works on the display text.
    const displayText = stripYamlFrontmatterForPreview(text);
    const rendered = await this.ensurePreviewRenderFor(displayText, generation, isCurrent);
    if (rendered === null || !isCurrent(generation)) return;
    this.fences = rendered.fences;
    for (const url of this.mermaidBlobUrls) {
      URL.revokeObjectURL(url);
      this.blobUrls.delete(url);
    }
    this.mermaidBlobUrls.clear();
    this.previewView.innerHTML = rendered.html;
    this.setupAssetObserver(generation);
    void this.renderMermaidBlocks(rendered.fences, generation, isCurrent);
  }

  private async renderMermaidBlocks(
    fences: string[], generation: number, isCurrent: (generation: number) => boolean,
  ): Promise<void> {
    const blocks = [...this.previewView.querySelectorAll<HTMLElement>("[data-code-mermaid]")].slice(0, 8);
    if (blocks.length === 0) return;
    try {
      const { renderMermaidSvg } = await import("./mermaid-renderer");
      for (const block of blocks) {
        if (!isCurrent(generation) || !block.isConnected) return;
        const source = fences[Number(block.dataset.codeMermaid)];
        if (source === undefined) continue;
        try {
          const svg = await renderMermaidSvg(source);
          if (!isCurrent(generation) || !block.isConnected) return;
          const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
          this.blobUrls.add(url);
          this.mermaidBlobUrls.add(url);
          const image = document.createElement("img");
          image.className = "i-code-mermaid-image";
          image.alt = "Sơ đồ Mermaid";
          image.onload = () => {
            if (!isCurrent(generation) || !block.isConnected) return;
            // Full-width display is CSS (.i-code-mermaid-image width:100%).
            // A rendered diagram needs no copy button; it is hidden only on
            // successful load so failed/overflow blocks keep source + copy.
            const pre = block.querySelector("pre");
            if (pre) pre.hidden = true;
            const copyBtn = block.querySelector<HTMLButtonElement>("[data-code-copy]");
            if (copyBtn) copyBtn.hidden = true;
          };
          image.onerror = () => {
            image.remove();
            URL.revokeObjectURL(url);
            this.blobUrls.delete(url);
            this.mermaidBlobUrls.delete(url);
          };
          image.src = url;
          block.append(image);
        } catch {
          // Invalid/unsupported/unsafe diagram: keep the selectable source.
        }
      }
    } catch {
      // Lazy import failure: preserve every original code block.
    }
  }

  private async ensurePreviewRenderFor(
    text: string,
    generation: number,
    isCurrent: (generation: number) => boolean,
  ): Promise<PreviewRender | null> {
    if (this.previewCache?.text === text) return this.previewCache.render;
    try {
      if (!this.previewRenderer) {
        const mod = await import("markdown-it");
        const Ctor = (mod as { default: new (options: Record<string, unknown>) => any }).default;
        this.previewRenderer = createPreviewRenderer(
          new Ctor({ html: false, linkify: false, breaks: false, typographer: false }),
        );
      }
      if (!isCurrent(generation)) return null;
      const rendered = this.previewRenderer(text);
      this.previewCache = { text, render: rendered };
      return rendered;
    } catch {
      if (isCurrent(generation)) this.showError("Không tạo được bản xem trước Markdown.");
      return null;
    }
  }

  private setupAssetObserver(generation: number): void {
    this.observer?.disconnect();
    const scratchActive = this.scratchActive;
    const draftGeneration = this.draftGeneration;
    const docToken = this.doc?.token;
    this.observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const img = entry.target as HTMLImageElement;
        this.observer?.unobserve(img);
        const ref = img.dataset.codeAsset;
        if (!ref) continue;
        if (scratchActive) {
          const stored = this.draftAssets.get(ref);
          if (stored?.pending) {
            const span = document.createElement("span");
            span.className = "i-code-img-error";
            span.textContent = "[Ảnh đang được xử lý…]";
            img.replaceWith(span);
            continue;
          }
          if (!stored) {
            const span = document.createElement("span");
            span.className = "i-code-img-error";
            span.textContent = `[Ảnh chưa có trong nháp: ${ref}]`;
            img.replaceWith(span);
            continue;
          }
          this.assetQueue.push({ kind: "draft", img, bytes: stored.bytes, mime: stored.mime, generation, draftGeneration });
        } else if (docToken) {
          this.assetQueue.push({ kind: "rust", img, ref, token: docToken, generation });
        } else {
          continue;
        }
        this.pumpAssetQueue();
      }
    });
    this.previewView.querySelectorAll<HTMLImageElement>("img[data-code-asset]").forEach((img) => {
      this.observer?.observe(img);
    });
  }

  private assetJobCurrent(job: AssetJob): boolean {
    if (job.generation !== this.renderGeneration || !job.img.isConnected) return false;
    return job.kind === "rust"
      ? this.doc?.token === job.token
      : this.scratchActive && this.draftGeneration === job.draftGeneration;
  }

  private pumpAssetQueue(): void {
    while (this.assetInFlight < 2 && this.assetQueue.length > 0) {
      const job = this.assetQueue.shift()!;
      if (!this.assetJobCurrent(job)) continue;
      this.assetInFlight += 1;
      void this.loadAssetJob(job)
        .catch(() => undefined)
        .finally(() => {
          this.assetInFlight -= 1;
          this.pumpAssetQueue();
        });
    }
  }

  private async loadAssetJob(job: AssetJob): Promise<void> {
    if (job.kind === "draft") {
      if (!this.assetJobCurrent(job)) return;
      const url = URL.createObjectURL(new Blob([job.bytes], { type: job.mime }));
      this.blobUrls.add(url);
      job.img.src = url;
      return;
    }
    try {
      const asset = await invoke<CodeAsset>("read_code_asset", { token: job.token, relativeRef: job.ref });
      if (!this.assetJobCurrent(job)) return;
      const url = URL.createObjectURL(new Blob([base64ToBytes(asset.dataBase64)], { type: asset.mime }));
      this.blobUrls.add(url);
      job.img.src = url;
    } catch (error) {
      if (!this.assetJobCurrent(job)) return;
      const span = document.createElement("span");
      span.className = "i-code-img-error";
      span.textContent = `[${errorMessage(error, ASSET_ERRORS, "Không tải được ảnh.")}: ${job.ref}]`;
      job.img.replaceWith(span);
    }
  }

  private async loadHttpsImage(button: HTMLButtonElement): Promise<void> {
    const url = button.dataset.codeHttps;
    if (!url || button.dataset.loading === "1") return;
    const doc = this.doc;
    button.dataset.loading = "1";
    button.textContent = "Đang tải…";
    try {
      const asset = await invoke<CodeAsset>("fetch_code_image", { url });
      if (this.doc !== doc || !button.isConnected) return;
      const img = document.createElement("img");
      img.className = "i-code-img";
      img.alt = "";
      const objectUrl = URL.createObjectURL(new Blob([base64ToBytes(asset.dataBase64)], { type: asset.mime }));
      this.blobUrls.add(objectUrl);
      img.src = objectUrl;
      button.replaceWith(img);
    } catch (error) {
      if (this.doc !== doc || !button.isConnected) return;
      delete button.dataset.loading;
      button.textContent = `Không tải được ảnh — bấm thử lại (${errorMessage(error, FETCH_ERRORS, "Lỗi tải ảnh.")})`;
    }
  }

  private async copyWithFeedback(element: HTMLElement, text: string): Promise<void> {
    try {
      await invoke("copy_glyph", { text });
    } catch {
      return;
    }
    if (!element.isConnected) return;
    // Icon copy buttons (code fences) swap to a check tick; text elements
    // (external links) keep the short textual confirmation.
    if (element.classList.contains("i-code-copy")) {
      const btn = element as HTMLButtonElement & { _copyTimer?: number };
      const originalHtml = element.dataset.copyIcon ?? element.innerHTML;
      const originalLabel = element.dataset.copyAria ?? element.getAttribute("aria-label") ?? "";
      element.dataset.copyIcon = originalHtml;
      element.dataset.copyAria = originalLabel;
      element.innerHTML = CHECK_ICON_SVG;
      element.setAttribute("aria-label", "Đã sao chép");
      if (btn._copyTimer !== undefined) window.clearTimeout(btn._copyTimer);
      btn._copyTimer = window.setTimeout(() => {
        if (element.isConnected) {
          element.innerHTML = element.dataset.copyIcon ?? originalHtml;
          element.setAttribute("aria-label", element.dataset.copyAria ?? originalLabel);
        }
        btn._copyTimer = undefined;
      }, 1500);
      return;
    }
    const original = element.dataset.copyLabel ?? element.textContent ?? "";
    element.dataset.copyLabel = original;
    element.textContent = "Đã copy";
    window.setTimeout(() => {
      if (element.isConnected) element.textContent = element.dataset.copyLabel ?? original;
    }, 1200);
  }

  private onPreviewClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;

    const httpsBtn = target.closest<HTMLButtonElement>("[data-code-https]");
    if (httpsBtn) {
      void this.loadHttpsImage(httpsBtn);
      return;
    }
    const copyBtn = target.closest<HTMLButtonElement>("[data-code-copy]");
    if (copyBtn) {
      const source = this.fences[Number(copyBtn.dataset.codeCopy)];
      if (source !== undefined) void this.copyWithFeedback(copyBtn, source);
      return;
    }
    const anchor = target.closest<HTMLAnchorElement>("a[data-code-anchor]");
    if (anchor) {
      event.preventDefault();
      const id = decodeURIComponent(anchor.getAttribute("href")?.slice(1) ?? "");
      if (id) document.getElementById(id)?.scrollIntoView();
      return;
    }
    const external = target.closest<HTMLAnchorElement>("a[data-code-external]");
    if (external) {
      event.preventDefault();
      void this.copyWithFeedback(external, external.getAttribute("href") ?? "");
      return;
    }
    if (target.closest("[data-code-blocked-link]")) {
      event.preventDefault();
      this.showError("Liên kết bị chặn: chỉ http/https được copy đích, không tự mở trình duyệt.");
    }
  }

  private revokeBlobs(): void {
    for (const url of this.blobUrls) URL.revokeObjectURL(url);
    this.blobUrls.clear();
    this.mermaidBlobUrls.clear();
  }

  // ---- Scratch (T3) ----

  private enterScratch(): void {
    this.bumpWrapped();
    ++this.openGeneration;
    this.openQueue = null;
    if (this.scratchActive) {
      this.focusReader();
      return;
    }
    if (this.doc) this.saveScroll();
    const isNewScratch = !this.scratch;
    if (isNewScratch) this.scratch = { text: "", format: "md" };
    this.scratchActive = true;
    this.draftMode = "raw";
    this.hideError();
    this.editor.value = this.scratch!.text;
    if (isNewScratch) {
      this.savedCaret = { start: this.editor.value.length, end: this.editor.value.length };
    }
    const token = ++this.focusGeneration;
    void this.renderDoc().then(() => this.focusReaderSoon(token));
  }

  private async renderScratchBody(): Promise<void> {
    const scratch = this.scratch!;
    this.updateToolbar();
    this.root.dataset.codeHasDoc = "true";
    this.rawView.hidden = true;
    if (this.draftMode === "raw") {
      this.previewView.hidden = true;
      this.editor.hidden = false;
      if (this.editor.value !== scratch.text) this.editor.value = scratch.text;
      const start = Math.min(this.savedCaret.start, this.editor.value.length);
      const end = Math.min(this.savedCaret.end, this.editor.value.length);
      try {
        this.editor.setSelectionRange(start, Math.max(start, end));
      } catch {
        // Selection restore is best-effort when the editor was just shown.
      }
      this.editor.scrollTop = this.draftEditorScroll;
      return;
    }
    this.editor.hidden = true;
    this.previewView.hidden = false;
    await this.renderPreviewForText(scratch.text, (generation) => generation === this.renderGeneration && this.scratchActive);
    if (this.scratchActive && this.draftMode === "preview") {
      const content = this.contentEl();
      if (content) content.scrollTop = this.draftPreviewScroll;
    }
  }

  private setDraftMode(mode: CodeMode): void {
    this.bumpWrapped();
    if (!this.scratch) return;
    if (mode === "preview" && this.scratch.format !== "md") return;
    if (this.draftMode === "raw") {
      this.syncDraftFromEditor();
      this.draftEditorScroll = this.editor.scrollTop;
    } else {
      this.draftPreviewScroll = this.contentEl()?.scrollTop ?? 0;
    }
    this.draftMode = mode;
    const token = ++this.focusGeneration;
    void this.renderDoc().then(() => this.focusReaderSoon(token));
  }

  private setDraftFormat(format: "md" | "txt"): void {
    if (!this.scratch || this.scratch.format === format) return;
    if (format === "txt" && this.usedDraftRefs().length > 0) {
      this.showError("Nháp có ảnh chèn: chọn Markdown, hoặc xoá các ảnh đã chèn trước khi lưu TXT.");
      return;
    }
    this.scratch.format = format;
    if (format === "txt") this.draftMode = "raw";
    void this.renderDoc();
  }

  private toggleModeCurrent(): void {
    this.bumpWrapped();
    if (this.scratchActive) {
      if (this.scratch?.format !== "md") return;
      this.setDraftMode(this.draftMode === "raw" ? "preview" : "raw");
      return;
    }
  }

  private captureCaret(): void {
    this.savedCaret = {
      start: this.editor.selectionStart ?? this.editor.value.length,
      end: this.editor.selectionEnd ?? this.editor.value.length,
    };
  }

  private syncDraftFromEditor(): void {
    if (!this.scratch) return;
    this.scratch.text = this.editor.value;
    this.captureCaret();
    this.updateToolbar();
  }

  /**
   * Ctrl-chord dispatcher for the Code view. main.ts calls this from the
   * document-level keydown handler, so the chords work with focus anywhere
   * inside Code — path input, reader, preview and the draft editor (keydown
   * bubbles to document, per-element handlers would miss the editor).
   * Returns true when the event is consumed. The quit dialog keeps the
   * keyboard exclusive: nothing fires while its overlay is open.
   */
  public handleAppShortcut(event: KeyboardEvent): boolean {
    if (!event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return false;
    if (this.root.querySelector(".i-code-quit-overlay")) return false;
    const key = event.key.toLowerCase();
    if (key === "s") {
      event.preventDefault();
      if (this.scratchActive) void this.saveDraft();
      else if (this.doc) this.showError("File gốc chỉ đọc: dùng Nháp để soạn rồi Lưu + copy path.");
      return true;
    }
    if (key === "e") {
      // The path input keeps Ctrl+E native-free but mode-untouched, as before.
      if (document.activeElement === this.pathInput) return false;
      event.preventDefault();
      this.toggleModeCurrent();
      return true;
    }
    if (key === "o") {
      event.preventDefault();
      void this.pickFile();
      return true;
    }
    if (key === "f") {
      event.preventDefault();
      this.pathInput.focus({ preventScroll: true });
      this.pathInput.select();
      return true;
    }
    if (key === "p") {
      event.preventDefault();
      this.enterScratch();
      return true;
    }
    return false;
  }

  private usedDraftRefs(): string[] {
    if (!this.scratch) return [];
    return scanMarkdownImageRefs(this.scratch.text).filter((ref) => this.draftAssets.has(ref));
  }

  public hasDirtyDraft(): boolean {
    if (!this.scratch) return false;
    return (
      this.pendingImageInserts > 0 ||
      this.savePending ||
      this.scratch.text !== (this.lastSavedText ?? "")
    );
  }

  private imageFileFromClipboard(data: DataTransfer | null): File | null {
    if (!data) return null;
    const item = Array.from(data.items).find((entry) => entry.kind === "file" && entry.type.startsWith("image/"));
    return item?.getAsFile() ?? null;
  }

  // Draft typing aids ported from Side Browser Note (wrap selection on
  // pair-char / Ctrl+B/I/U) plus Markdown list continuation on Enter.
  // Inserts go through execCommand('insertText') so Ctrl+Z can revert them;
  // setRangeText is only the fallback when execCommand is unavailable.
  private insertEditorText(text: string, selStart: number, selEnd: number): void {
    const ed = this.editor;
    let ok = false;
    try {
      ed.focus({ preventScroll: true });
      ed.setSelectionRange(selStart, selEnd);
      ok = document.execCommand("insertText", false, text);
    } catch {
      ok = false;
    }
    if (!ok) ed.setRangeText(text, selStart, selEnd, "end");
    this.syncDraftFromEditor();
  }

  private onEditorKeydown(event: KeyboardEvent): void {
    if (event.isComposing || event.keyCode === 229 || !this.scratchActive) return;
    const ed = this.editor;
    const start = ed.selectionStart ?? 0;
    const end = ed.selectionEnd ?? start;
    const PAIRS: Record<string, string> = { '"': '"', "'": "'", "`": "`", "*": "*", "_": "_", "(": ")", "[": "]", "{": "}" };
    let open: string | null = null;
    let close = "";
    if (event.ctrlKey && !event.altKey && !event.metaKey) {
      const k = event.key.toLowerCase();
      if (k === "b") { open = "**"; close = "**"; }
      else if (k === "i") { open = "*"; close = "*"; }
      else if (k === "u") { open = "~~"; close = "~~"; }
    } else if (!event.ctrlKey && !event.altKey && !event.metaKey && event.key.length === 1 && PAIRS[event.key]) {
      open = event.key;
      close = PAIRS[event.key];
    }
    if (open && end > start) {
      const selected = ed.value.slice(start, end);
      // Already wrapped with this exact pair (e.g. Ctrl+B on bold text):
      // don't double-wrap — let the key fall through to native behavior.
      if (selected.length >= open.length + close.length && selected.startsWith(open) && selected.endsWith(close)) return;
      event.preventDefault();
      this.insertEditorText(open + selected + close, start, end);
      return;
    }
    if (event.key === "Enter" && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && start === end) {
      this.continueMarkdownList(event, start);
    }
  }

  private continueMarkdownList(event: KeyboardEvent, caret: number): void {
    const ed = this.editor;
    const before = ed.value.slice(0, caret);
    // No continuation inside fenced code blocks (odd fence count above).
    // CommonMark fences indent at most 3 spaces; [ \t] avoids \s crossing \n.
    const fenceCount = (before.match(/^[ \t]{0,3}(?:```|~~~)/gm) ?? []).length;
    if (fenceCount % 2 === 1) return;
    const lineStart = before.lastIndexOf("\n") + 1;
    const line = before.slice(lineStart);
    // Quoted list item (`> - [ ] task`) keeps its quote prefix + marker;
    // plain items and quote-only lines share the same group layout.
    const quoted = /^(\s*(?:>\s*)+)([-*+]|\d{1,9}[.)])\s+(.*)$/.exec(line);
    const m = quoted ?? /^(\s*)([-*+]|\d{1,9}[.)]|>)\s+(.*)$/.exec(line);
    if (!m) return;
    const [, prefix, marker, content] = m;
    const afterCaret = ed.value.slice(caret);
    const restOfLine = afterCaret.split("\n", 1)[0] ?? "";
    const emptyItem = !content.trim() || /^\[[ xX]\]\s*$/.test(content);
    if (emptyItem && !restOfLine.trim()) {
      // Empty item (incl. bare `- [ ]`): Enter exits instead of looping.
      event.preventDefault();
      this.insertEditorText("\n", lineStart, caret);
      return;
    }
    let next = marker;
    const num = /^(\d{1,9})([.)])$/.exec(marker);
    if (num) next = String(Number(num[1]) + 1).padStart(num[1].length, "0") + num[2];
    if (/^\[[ xX]\](\s+|$)/.test(content)) next = `${next} [ ]`;
    event.preventDefault();
    this.insertEditorText(`\n${prefix}${next} `, caret, caret);
  }

  private onEditorPaste(event: ClipboardEvent): void {
    if (!this.scratchActive) return;
    const file = this.imageFileFromClipboard(event.clipboardData);
    if (file) {
      event.preventDefault();
      void this.insertDraftImage(file, false);
      return;
    }
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (!text) return;
    const start = this.editor.selectionStart ?? this.editor.value.length;
    const end = this.editor.selectionEnd ?? start;
    const next = this.editor.value.slice(0, start) + text + this.editor.value.slice(end);
    if (new TextEncoder().encode(next).length > 2 * 1024 * 1024) {
      event.preventDefault();
      this.showError("Nháp vượt quá giới hạn 2 MiB — rút gọn bớt rồi dán tiếp.");
    }
  }

  private onPreviewPaste(event: ClipboardEvent): void {
    if (!this.scratchActive || !this.scratch) return;
    const target = event.target as HTMLElement;
    if (target.closest("button, a, input, textarea, select")) return;
    const file = this.imageFileFromClipboard(event.clipboardData);
    if (file) {
      event.preventDefault();
      void this.insertDraftImage(file, true);
      return;
    }
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (!text) return;
    event.preventDefault();
    const start = Math.min(this.savedCaret.start, this.scratch.text.length);
    const end = Math.min(Math.max(this.savedCaret.end, start), this.scratch.text.length);
    const next = this.scratch.text.slice(0, start) + text + this.scratch.text.slice(end);
    if (new TextEncoder().encode(next).length > 2 * 1024 * 1024) {
      this.showError("Nháp vượt quá giới hạn 2 MiB — rút gọn bớt rồi dán tiếp.");
      return;
    }
    this.scratch.text = next;
    this.editor.value = next;
    this.draftMode = "raw";
    const caret = start + text.length;
    this.savedCaret = { start: caret, end: caret };
    const token = ++this.focusGeneration;
    void this.renderDoc().then(() => {
      if (token !== this.focusGeneration) return;
      this.editor.focus({ preventScroll: true });
      try {
        this.editor.setSelectionRange(caret, caret);
      } catch {
        // Editor just shown; selection restore is best-effort.
      }
    });
  }

  private async insertDraftImage(file: File, fromPreview: boolean): Promise<void> {
    if (!this.scratch) return;
    const mime = file.type;
    if (mime !== "image/png" && mime !== "image/jpeg" && mime !== "image/webp") {
      this.showError("Chỉ dán được ảnh PNG, JPEG hoặc WebP.");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      this.showError("Ảnh vượt quá giới hạn 8 MiB.");
      return;
    }
    if (this.draftAssets.size >= 64) {
      this.showError("Nháp đã đạt giới hạn 64 ảnh.");
      return;
    }
    const generation = this.draftGeneration;
    const ext = mime === "image/jpeg" ? "jpg" : mime === "image/webp" ? "webp" : "png";
    const ref = `pasted-${++this.assetCounter}.${ext}`;
    const refText = `![ảnh](${ref})`;
    const source = !fromPreview && this.draftMode === "raw" ? this.editor.value : this.scratch.text;
    const startAt = !fromPreview && this.draftMode === "raw" ? this.editor.selectionStart : Math.min(this.savedCaret.start, source.length);
    const endAt = !fromPreview && this.draftMode === "raw" ? this.editor.selectionEnd : Math.min(Math.max(this.savedCaret.end, startAt), source.length);
    if (new TextEncoder().encode(source.slice(0, startAt) + refText + source.slice(endAt)).length > 2 * 1024 * 1024) {
      this.showError("Nháp vượt quá giới hạn 2 MiB — rút gọn bớt rồi dán tiếp.");
      return;
    }
    // Reserve the reference at the captured selection synchronously, so a
    // slow decode can never land in a moved caret or a changed draft.
    if (!fromPreview && this.draftMode === "raw") {
      const start = this.editor.selectionStart ?? this.editor.value.length;
      const end = this.editor.selectionEnd ?? start;
      this.editor.setRangeText(refText, start, end, "end");
      this.scratch.text = this.editor.value;
      this.captureCaret();
    } else {
      const start = Math.min(this.savedCaret.start, this.scratch.text.length);
      const end = Math.min(Math.max(this.savedCaret.end, start), this.scratch.text.length);
      this.scratch.text = this.scratch.text.slice(0, start) + refText + this.scratch.text.slice(end);
      this.editor.value = this.scratch.text;
      const caret = start + refText.length;
      this.savedCaret = { start: caret, end: caret };
    }
    this.draftAssets.set(ref, { bytes: new Uint8Array(0), mime, pending: true, expected: file.size });
    this.pendingImageInserts += 1;
    this.updateToolbar();
    const removePlaceholder = () => {
      if (!this.scratch) return;
      const idx = this.scratch.text.indexOf(refText);
      if (idx >= 0) {
        this.scratch.text = this.scratch.text.slice(0, idx) + this.scratch.text.slice(idx + refText.length);
        this.editor.value = this.scratch.text;
      }
      this.draftAssets.delete(ref);
    };
    try {
      let width = 0;
      let height = 0;
      try {
        const bitmap = await createImageBitmap(file);
        width = bitmap.width;
        height = bitmap.height;
        bitmap.close();
      } catch {
        removePlaceholder();
        this.showError("Không đọc được ảnh đã dán.");
        return;
      }
      if (width === 0 || height === 0 || width * height > 16_000_000) {
        removePlaceholder();
        this.showError("Ảnh vượt quá giới hạn 16 megapixel.");
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (generation !== this.draftGeneration || !this.scratch) {
        this.draftAssets.delete(ref);
        return;
      }
      if (!this.scratch.text.includes(refText)) {
        this.draftAssets.delete(ref);
        return;
      }
      let total = 0;
      for (const stored of this.draftAssets.values()) {
        total += stored.pending ? stored.expected : stored.bytes.length;
      }
      if (total > 32 * 1024 * 1024) {
        removePlaceholder();
        this.showError("Nháp đã đạt giới hạn tổng ảnh 32 MiB.");
        return;
      }
      const stored = this.draftAssets.get(ref);
      if (!stored) return;
      stored.bytes = bytes;
      stored.pending = false;
      if (this.draftMode === "preview" && this.scratchActive) void this.renderDoc();
      this.updateToolbar();
    } catch {
      removePlaceholder();
      this.showError("Không chèn được ảnh đã dán.");
    } finally {
      this.pendingImageInserts -= 1;
      this.updateToolbar();
    }
  }

  public async saveDraft(): Promise<boolean> {
    return this.saveDraftInternal(false);
  }

  /** Quit path: only succeeds when the saved revision is still current and the path was copied. */
  public async saveDraftAndCopy(): Promise<boolean> {
    return this.saveDraftInternal(true);
  }

  private async saveDraftInternal(requireStableRevision: boolean): Promise<boolean> {
    const scratch = this.scratch;
    if (!scratch || this.savePending) return false;
    if (this.pendingImageInserts > 0) {
      this.showError("Ảnh vừa dán đang được xử lý — chờ một chút rồi lưu.");
      return false;
    }
    this.hideError();
    const text = scratch.text;
    const format = scratch.format;
    if (new TextEncoder().encode(text).length > 2 * 1024 * 1024) {
      this.showError("Nháp vượt quá giới hạn 2 MiB — rút gọn bớt rồi lưu.");
      return false;
    }
    const refs = scanMarkdownImageRefs(text);
    const usedRefs = [...new Set(refs.filter((ref) => this.draftAssets.has(ref)))];
    if (format === "txt" && usedRefs.length > 0) {
      this.showError("Nháp có ảnh chèn: chọn Markdown, hoặc xoá ảnh trước khi lưu TXT.");
      return false;
    }
    if (format === "md") {
      for (const ref of refs) {
        const kind = classifyImageRef(ref);
        if (kind === "local" && !this.draftAssets.has(ref)) {
          this.showError(`Ảnh chưa có trong bản lưu: ${ref}. Gỡ ảnh này hoặc dán lại trước khi lưu.`);
          return false;
        }
        if (kind === "blocked") {
          this.showError(`Ảnh bị chặn không lưu được: ${ref}`);
          return false;
        }
      }
    }
    const assets = usedRefs.map((ref) => ({
      refName: ref,
      dataBase64: bytesToBase64(this.draftAssets.get(ref)!.bytes),
    }));
    this.savePending = true;
    this.saveBtn.disabled = true;
    const previousLabel = this.saveBtn.textContent;
    this.saveBtn.textContent = "Đang lưu…";
    try {
      const exported = await invoke<ExportedCode>("export_code_draft", { request: { text, format, assets } });
      this.lastSavedText = text;
      let copied = true;
      try {
        await invoke("copy_glyph", { text: exported.path });
      } catch {
        copied = false;
      }
      this.showSavedPath(exported.path, copied);
      this.updateToolbar();
      if (requireStableRevision) {
        return copied && this.scratch?.text === text && this.pendingImageInserts === 0;
      }
      return true;
    } catch (error) {
      this.showError(errorMessage(error, EXPORT_ERRORS, "Không lưu được nháp."));
      return false;
    } finally {
      this.savePending = false;
      this.saveBtn.textContent = previousLabel ?? "Lưu + copy path";
      this.updateToolbar();
    }
  }

  private showSavedPath(path: string, copied: boolean): void {
    const generation = ++this.saveStatusGeneration;
    this.saveStatus.replaceChildren();
    const label = document.createElement("span");
    if (this.successTimer !== null) window.clearTimeout(this.successTimer);
    const render = (isCopied: boolean) => {
      if (generation !== this.saveStatusGeneration) return;
      label.textContent = isCopied ? "Đã lưu · Đã copy" : `Đã lưu (chưa copy được path): ${path}`;
      if (isCopied) {
        this.successTimer = window.setTimeout(() => {
          if (generation !== this.saveStatusGeneration) return;
          this.saveStatus.hidden = true;
          this.saveStatus.replaceChildren();
          this.successTimer = null;
        }, 1500);
      }
    };
    render(copied);
    this.saveStatus.append(label);
    if (!copied) {
      const retry = this.makeButton("Copy lại", () => {
        void invoke("copy_glyph", { text: path })
          .then(() => {
            retry.remove();
            render(true);
          })
          .catch(() => undefined);
      });
      this.saveStatus.append(retry);
    }
    this.saveStatus.hidden = false;
  }

  public confirmQuit(): Promise<"save" | "discard" | "cancel"> {
    if (!this.hasDirtyDraft()) return Promise.resolve("discard");
    if (this.quitDialogPromise) return this.quitDialogPromise;
    const busy = this.savePending || this.pendingImageInserts > 0;
    this.quitDialogPromise = new Promise((resolve) => {
      const overlay = document.createElement("div");
      overlay.className = "i-code-quit-overlay";
      const box = document.createElement("div");
      box.className = "i-code-quit-box";
      box.setAttribute("role", "alertdialog");
      box.setAttribute("aria-label", "Nháp chưa lưu");
      const message = document.createElement("p");
      message.textContent = busy
        ? "Ảnh đang được xử lý hoặc đang lưu nên chưa thoát an toàn được."
        : "Nháp chưa lưu sẽ mất nếu thoát. Lưu một bản mới trước khi thoát?";
      const row = document.createElement("div");
      row.className = "i-code-quit-row";
      const finish = (choice: "save" | "discard" | "cancel") => {
        overlay.remove();
        this.quitDialogPromise = null;
        resolve(choice);
      };
      const cancelBtn = this.makeButton("Tiếp tục", () => finish("cancel"));
      if (!busy) {
        row.append(
          this.makeButton("Lưu và thoát", () => finish("save")),
          this.makeButton("Bỏ nháp", () => finish("discard")),
          cancelBtn,
        );
      } else {
        row.append(cancelBtn);
      }
      box.append(message, row);
      overlay.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          finish("cancel");
          return;
        }
        if (event.key !== "Tab") return;
        const focusables = Array.from(box.querySelectorAll<HTMLButtonElement>("button"));
        if (focusables.length === 0) return;
        event.preventDefault();
        const current = focusables.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.shiftKey
          ? (current - 1 + focusables.length) % focusables.length
          : (current + 1) % focusables.length;
        focusables[next]?.focus({ preventScroll: true });
      });
      overlay.append(box);
      this.root.append(overlay);
      cancelBtn.focus({ preventScroll: true });
    });
    return this.quitDialogPromise;
  }
}
