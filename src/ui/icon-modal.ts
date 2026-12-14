// ui/icon-modal.ts — modal phụ của Icons, mở bằng phím `i` trên ô focus.
//
// Ma trận theo variant (Task 8):
//   Tabler outline : Stroke + Size, cả hai áp khi copy từ modal.
//   Tabler filled  : Stroke disabled, Size áp width/height khi copy.
//   Material       : chỉ preview + Copy SVG (không slider).
// Variant khởi tạo = defaultVariantId; Tabler có switcher Outline/Filled.
//
// Focus khởi tạo: Stroke (nếu enabled) -> Size -> nút Copy SVG.
// Tab bị nhốt trong modal. Esc / click ngoài / nút đóng: đóng không copy,
// focus về ô gốc (main lo). Copy chỉ đóng khi thành công; lỗi giữ modal
// nguyên giá trị slider và focus về nút Copy.

import {
  applySvgParams,
  fetchSvgText,
  isTablerOutline,
  stableIconId,
  variantsOf,
  type IconEntry,
  type IconVariantId,
  type SvgCopyParams,
} from "../icon-catalog";

export interface IconModalHandle {
  element: HTMLElement;
  close: () => void;
}

export function renderIconModal(options: {
  entry: IconEntry;
  fetchText?: (entry: IconEntry, variantId: IconVariantId) => Promise<string>;
  onCopy: (variantId: IconVariantId, params: SvgCopyParams) => Promise<boolean>;
  /** Báo lỗi fetch khi chưa kịp có raw text để copy (main hiện Copy failed). */
  onFailure?: () => void;
  onClose: () => void;
}): IconModalHandle {
  const entry = options.entry;
  const fetchText = options.fetchText ?? ((e, v) => fetchSvgText(e, v));
  let variantId: IconVariantId = entry.defaultVariantId;
  let stroke = 1;
  let size = 32;
  let cachedRaw = "";

  const backdrop = document.createElement("div");
  backdrop.className = "i-modal-backdrop";
  const panel = document.createElement("div");
  panel.className = "i-modal";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-label", `Copy SVG for ${stableIconId(entry)}`);
  backdrop.appendChild(panel);

  const header = document.createElement("div");
  header.className = "i-modal-header";
  const title = document.createElement("div");
  title.className = "i-modal-title";
  title.textContent = entry.localId;
  const subtitle = document.createElement("div");
  subtitle.className = "i-modal-subtitle";
  subtitle.textContent = stableIconId(entry);
  const titleWrap = document.createElement("div");
  titleWrap.append(title, subtitle);
  header.appendChild(titleWrap);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "i-modal-close";
  closeBtn.textContent = "×";
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.addEventListener("click", () => options.onClose());
  header.appendChild(closeBtn);
  panel.appendChild(header);

  const body = document.createElement("div");
  body.className = "i-modal-body";
  panel.appendChild(body);

  const preview = document.createElement("div");
  preview.className = "i-modal-preview";
  body.appendChild(preview);

  const controls = document.createElement("div");
  controls.className = "i-modal-controls";
  body.appendChild(controls);

  // Variant switcher (chỉ khi có >1 variant — Tabler filled/outline).
  const variantButtons: HTMLButtonElement[] = [];
  const variants = variantsOf(entry);
  if (variants.length > 1) {
    const group = document.createElement("div");
    group.className = "i-modal-group";
    const label = document.createElement("span");
    label.className = "i-modal-label";
    label.textContent = "Style";
    group.appendChild(label);
    const row = document.createElement("div");
    row.className = "i-segmented";
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", "Style");
    for (const variant of variants) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "i-segmented-btn" + (variant === variantId ? " i-segmented-btn-active" : "");
      btn.dataset.variant = variant;
      btn.textContent = variant === "outline" ? "Outline" : "Filled";
      btn.setAttribute("aria-pressed", String(variant === variantId));
      btn.addEventListener("click", () => {
        if (variant === variantId) return;
        variantId = variant;
        refreshVariantButtons();
        refreshSliders();
        void refreshPreview();
      });
      row.appendChild(btn);
      variantButtons.push(btn);
    }
    group.appendChild(row);
    controls.appendChild(group);
  }

  function refreshVariantButtons(): void {
    for (const btn of variantButtons) {
      const active = btn.dataset.variant === variantId;
      btn.classList.toggle("i-segmented-btn-active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
  }

  const isTabler = entry.catalogId === "tabler";

  function makeSliderGroup(args: {
    id: string;
    label: string;
    min: number;
    max: number;
    step: number;
    value: number;
    format: (value: number) => string;
    onInput: (value: number) => void;
  }): { group: HTMLElement; input: HTMLInputElement; valueEl: HTMLElement } {
    const group = document.createElement("div");
    group.className = "i-modal-group";
    const label = document.createElement("label");
    label.className = "i-modal-label";
    label.htmlFor = args.id;
    const valueEl = document.createElement("span");
    valueEl.textContent = args.format(args.value);
    label.append(document.createTextNode(`${args.label} `), valueEl);
    const input = document.createElement("input");
    input.id = args.id;
    input.className = "i-modal-slider";
    input.type = "range";
    input.min = String(args.min);
    input.max = String(args.max);
    input.step = String(args.step);
    input.value = String(args.value);
    input.dataset.role = args.label.toLowerCase();
    input.addEventListener("input", () => {
      const value = Number(input.value);
      valueEl.textContent = args.format(value);
      args.onInput(value);
    });
    group.append(label, input);
    return { group, input, valueEl };
  }

  let strokeInput: HTMLInputElement | null = null;
  let sizeInput: HTMLInputElement | null = null;
  if (isTabler) {
    const strokeGroup = makeSliderGroup({
      id: "icon-modal-stroke",
      label: "Stroke",
      min: 0.5,
      max: 3,
      step: 0.25,
      value: stroke,
      format: (value) => String(value),
      onInput: (value) => {
        stroke = value;
        void refreshPreview();
      },
    });
    strokeInput = strokeGroup.input;
    controls.appendChild(strokeGroup.group);

    const sizeGroup = makeSliderGroup({
      id: "icon-modal-size",
      label: "Size",
      min: 16,
      max: 48,
      step: 4,
      value: size,
      format: (value) => `${value}px`,
      onInput: (value) => {
        size = value;
      },
    });
    sizeInput = sizeGroup.input;
    controls.appendChild(sizeGroup.group);
  }

  const copyParams = (): SvgCopyParams => {
    if (!isTabler) return {};
    if (isTablerOutline(entry, variantId)) return { strokeWidth: stroke, size };
    return { size }; // filled: Stroke disabled, Size áp width/height
  };

  function refreshSliders(): void {
    if (strokeInput) strokeInput.disabled = !isTablerOutline(entry, variantId);
  }

  let previewSeq = 0;
  async function refreshPreview(): Promise<void> {
    const seq = ++previewSeq;
    const forVariant = variantId;
    try {
      const raw = await fetchText(entry, forVariant);
      // Đổi variant nhanh: response cũ về sau không được ghi đè preview mới.
      if (seq !== previewSeq || forVariant !== variantId) return;
      cachedRaw = raw;
      const params: SvgCopyParams = isTablerOutline(entry, forVariant)
        ? { size: 96, strokeWidth: stroke }
        : { size: 96 };
      // Preview là MỘT svg local tin cậy inline (không phải hàng loạt).
      preview.innerHTML = applySvgParams(cachedRaw, params);
    } catch {
      if (seq === previewSeq) preview.textContent = "Preview unavailable.";
    }
  }

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "i-modal-copy";
  copyBtn.textContent = "Copy SVG";
  copyBtn.addEventListener("click", () => {
    void (async () => {
      if (!cachedRaw) {
        // Preview chưa kịp fetch (race hiếm): fetch cho chắc trước khi copy.
        try {
          cachedRaw = await fetchText(entry, variantId);
        } catch {
          options.onFailure?.();
          copyBtn.focus({ preventScroll: true });
          return;
        }
      }
      const ok = await options.onCopy(variantId, copyParams());
      if (ok) options.onClose();
      else copyBtn.focus({ preventScroll: true });
    })();
  });
  controls.appendChild(copyBtn);

  // Click ra ngoài panel = đóng, không copy.
  backdrop.addEventListener("mousedown", (event) => {
    if (event.target === backdrop) options.onClose();
  });

  // Tab trap trong modal.
  backdrop.addEventListener("keydown", (event) => {
    if (event.key === "Tab") {
      const focusables = Array.from(
        panel.querySelectorAll<HTMLElement>(
          "button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex='-1'])"
        )
      ).filter((el) => el.offsetParent !== null || el === panel);
      if (focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      options.onClose();
    }
  });

  refreshSliders();
  void refreshPreview();

  // Focus khởi tạo: Stroke-enabled -> Size -> Copy.
  window.requestAnimationFrame(() => {
    const target =
      (strokeInput && !strokeInput.disabled ? strokeInput : null) ?? sizeInput ?? copyBtn;
    target.focus({ preventScroll: true });
  });

  return {
    element: backdrop,
    close: () => backdrop.remove(),
  };
}
