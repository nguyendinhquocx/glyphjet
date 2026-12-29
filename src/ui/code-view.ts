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

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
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
    return `<div class="i-code-fencewrap"><button type="button" class="i-code-copy" data-code-copy="${fenceIndex}">Copy</button><pre><code>${escapeHtml(tokens[idx].content)}</code></pre></div>`;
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

interface RecentEntry {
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
  private readonly recentsBtn = document.createElement("button");
  private readonly recentsMenu = document.createElement("div");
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

  private doc: DocState | null = null;
  private mode: CodeMode = "raw";
  private readonly modeByPath = new Map<string, CodeMode>();
  private readonly scrollByPath = new Map<string, { top: number; left: number }>();
  private readonly recents: RecentEntry[] = [];
  private readonly blobUrls = new Set<string>();
  private fences: string[] = [];
  private previewCache: { text: string; render: PreviewRender } | null = null;
  private scratch: { text: string; format: "md" | "txt" } | null = null;
  private scratchActive = false;
  private draftMode: CodeMode = "raw";
  private readonly draftAssets = new Map<string, { bytes: Uint8Array; mime: string; pending: boolean; expected: number }>();
  private assetCounter = 0;
  private savedCaret = { start: 0, end: 0 };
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
  private assetInFlight = 0;
  private readonly assetQueue: AssetJob[] = [];
  private observer: IntersectionObserver | null = null;

  constructor() {
    this.root.className = "i-code-root";

    const toolbar = document.createElement("div");
    toolbar.className = "i-code-toolbar";

    this.pathInput.className = "i-code-path i-search-input";
    this.pathInput.type = "text";
    this.pathInput.placeholder = "Đường dẫn file";
    this.pathInput.setAttribute("aria-label", "Đường dẫn file");
    this.pathInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void this.openFromInput();
      }
    });

    const openBtn = this.makeButton("Mở", () => void this.openFromInput());
    const pickBtn = this.makeButton("Chọn file…", () => void this.pickFile());

    const recentsWrap = document.createElement("div");
    recentsWrap.className = "i-code-menu-wrap";
    this.recentsBtn = this.makeButton("Gần đây", () => this.toggleRecentsMenu());
    this.recentsBtn.setAttribute("aria-haspopup", "menu");
    this.recentsMenu.className = "i-code-menu";
    this.recentsMenu.setAttribute("role", "menu");
    this.recentsMenu.hidden = true;
    this.recentsMenu.addEventListener("keydown", (event) => this.onRecentsKeydown(event));
    recentsWrap.append(this.recentsBtn, this.recentsMenu);

    this.reloadBtn = this.makeButton("Tải lại", () => void this.reloadCurrent());
    this.reloadBtn.hidden = true;

    this.rawBtn = this.makeButton("Raw", () => this.setMode("raw"));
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
    toolbar.append(this.pathInput, openBtn, pickBtn, recentsWrap, this.reloadBtn, this.rawBtn, this.previewBtn, this.formatMdBtn, this.formatTxtBtn, this.saveBtn, draftBtn, this.fileLabel);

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
    this.editor.addEventListener("keyup", () => this.captureCaret());
    this.editor.addEventListener("click", () => this.captureCaret());
    this.editor.addEventListener("select", () => this.captureCaret());
    this.editor.addEventListener("paste", (event) => this.onEditorPaste(event));

    this.saveStatus.className = "i-code-saved";
    this.saveStatus.hidden = true;

    this.root.addEventListener("keydown", (event) => this.onRootKeydown(event));
    this.root.addEventListener("focusin", () => {
      this.focusGeneration += 1;
    });

    document.addEventListener("pointerdown", (event) => {
      if (this.recentsMenu.hidden) return;
      const target = event.target as Node;
      if (!this.recentsMenu.contains(target) && !this.recentsBtn.contains(target)) {
        this.closeRecentsMenu(false);
      }
    });

    this.root.append(toolbar, this.errorBox, this.saveStatus, this.editor, this.rawView, this.previewView);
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
    container.appendChild(this.root);
    if (this.doc) void this.renderDoc();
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

  private async openFromInput(): Promise<void> {
    let path: string;
    try {
      path = parseOpenPath(this.pathInput.value);
    } catch (error) {
      this.showError(error instanceof Error ? error.message : "Đường dẫn không hợp lệ.");
      return;
    }
    await this.openPath(path, true);
  }

  private async pickFile(): Promise<void> {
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
    await this.openPath(picked.path, true);
  }

  /** Serialize opens and coalesce to the latest requested path. */
  private async openPath(path: string, focusReaderAfter: boolean): Promise<void> {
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
      this.draftGeneration += 1;
      this.saveStatus.hidden = true;
      this.renderGeneration += 1;
      this.previewCache = null;
      this.fences = [];
      this.assetQueue.length = 0;
      this.addRecent(path, opened.fileName);
      this.mode = this.modeByPath.get(path) ?? (isMarkdownName(opened.fileName) ? "preview" : "raw");
      await this.renderDoc();
      if (focusReaderAfter) this.focusReader();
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
    this.reloadBtn.hidden = scratch !== null || !this.doc;
    this.rawBtn.hidden = !isMarkdown;
    this.previewBtn.hidden = !isMarkdown;
    const currentMode = scratch ? this.draftMode : this.mode;
    this.rawBtn.setAttribute("aria-pressed", String(currentMode === "raw"));
    this.previewBtn.setAttribute("aria-pressed", String(currentMode === "preview"));
    this.saveBtn.hidden = !scratch;
    this.formatMdBtn.hidden = !scratch;
    this.formatTxtBtn.hidden = !scratch;
    if (scratch) {
      this.saveBtn.disabled = this.pendingImageInserts > 0;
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
    if (!doc) return;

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

    await this.renderPreviewForText(doc.text, (generation) => generation === this.renderGeneration && this.doc === doc);
    const saved = this.scrollByPath.get(doc.path);
    const content = this.contentEl();
    if (content) content.scrollTop = saved?.top ?? 0;
  }

  private async renderPreviewForText(
    text: string,
    isCurrent: (generation: number) => boolean,
  ): Promise<void> {
    const generation = ++this.renderGeneration;
    const rendered = await this.ensurePreviewRenderFor(text, generation, isCurrent);
    if (rendered === null || !isCurrent(generation)) return;
    this.fences = rendered.fences;
    this.previewView.innerHTML = rendered.html;
    this.setupAssetObserver(generation);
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
  }

  // ---- Scratch (T3) ----

  private enterScratch(): void {
    if (this.scratchActive) {
      this.focusReader();
      return;
    }
    const isNewScratch = !this.scratch;
    if (isNewScratch) this.scratch = { text: "", format: "md" };
    this.scratchActive = true;
    this.draftMode = "raw";
    this.draftGeneration += 1;
    this.hideError();
    this.saveStatus.hidden = true;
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
      return;
    }
    this.editor.hidden = true;
    this.previewView.hidden = false;
    await this.renderPreviewForText(scratch.text, (generation) => generation === this.renderGeneration && this.scratchActive);
  }

  private setDraftMode(mode: CodeMode): void {
    if (!this.scratch) return;
    if (mode === "preview" && this.scratch.format !== "md") return;
    if (this.draftMode === "raw") this.syncDraftFromEditor();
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
    if (this.scratchActive) {
      if (this.scratch?.format !== "md") return;
      this.setDraftMode(this.draftMode === "raw" ? "preview" : "raw");
      return;
    }
    if (this.doc && isMarkdownName(this.doc.fileName)) {
      this.setMode(this.mode === "raw" ? "preview" : "raw");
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

  private onRootKeydown(event: KeyboardEvent): void {
    if (!event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === "s") {
      event.preventDefault();
      if (this.scratchActive) void this.saveDraft();
      else if (this.doc) this.showError("File gốc chỉ đọc: dùng Nháp để soạn rồi Lưu + copy path.");
      return;
    }
    if (key === "e") {
      if (document.activeElement === this.pathInput) return;
      event.preventDefault();
      this.toggleModeCurrent();
    }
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
      this.saveBtn.disabled = false;
      this.saveBtn.textContent = previousLabel ?? "Lưu + copy path";
    }
  }

  private showSavedPath(path: string, copied: boolean): void {
    this.saveStatus.replaceChildren();
    const label = document.createElement("span");
    const render = (isCopied: boolean) => {
      label.textContent = isCopied ? `Đã lưu · Đã copy: ${path}` : `Đã lưu (chưa copy được path): ${path}`;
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

  // ---- Recents ----

  private addRecent(path: string, name: string): void {
    const existing = this.recents.findIndex((entry) => entry.path === path);
    if (existing >= 0) this.recents.splice(existing, 1);
    this.recents.unshift({ path, name });
    this.recents.length = Math.min(this.recents.length, 12);
  }

  private recentLabel(entry: RecentEntry): string {
    const duplicates = this.recents.filter((other) => other.name === entry.name).length;
    if (duplicates <= 1) return entry.name;
    const parts = entry.path.split(/[\\/]/).filter(Boolean);
    const parent = parts.length >= 2 ? parts[parts.length - 2] : "";
    return parent ? `${entry.name} — ${parent}` : entry.name;
  }

  private toggleRecentsMenu(): void {
    if (this.recentsMenu.hidden) this.openRecentsMenu();
    else this.closeRecentsMenu(false);
  }

  private openRecentsMenu(): void {
    if (this.recents.length === 0) return;
    this.recentsMenu.replaceChildren(
      ...this.recents.map((entry) => {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "i-code-recent-item";
        item.setAttribute("role", "menuitem");
        item.textContent = this.recentLabel(entry);
        item.title = entry.path;
        item.dataset.path = entry.path;
        item.addEventListener("click", () => {
          this.closeRecentsMenu(false);
          this.pathInput.value = entry.path;
          void this.openPath(entry.path, true);
        });
        return item;
      }),
    );
    this.recentsMenu.hidden = false;
    this.recentsMenu.querySelector<HTMLButtonElement>(".i-code-recent-item")?.focus({ preventScroll: true });
  }

  private closeRecentsMenu(returnFocus: boolean): void {
    this.recentsMenu.hidden = true;
    if (returnFocus) this.recentsBtn.focus({ preventScroll: true });
  }

  private onRecentsKeydown(event: KeyboardEvent): void {
    const items = Array.from(this.recentsMenu.querySelectorAll<HTMLButtonElement>(".i-code-recent-item"));
    if (items.length === 0) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.closeRecentsMenu(true);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const delta = event.key === "ArrowDown" ? 1 : -1;
    const next = items[(current + delta + items.length) % items.length];
    next?.focus({ preventScroll: true });
  }
}
