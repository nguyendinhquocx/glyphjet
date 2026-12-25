import { getCurrentWebview } from "@tauri-apps/api/webview";
import { isPdfPath } from "./pdf-state";

interface PdfDragDropHandlers {
  onPdfDrop: (path: string) => void | Promise<void>;
  onRejectedDrop: () => void;
  isModalOpen: () => boolean;
}

let overlay: HTMLDivElement | null = null;
let fileDragActive = false;

function setOverlay(visible: boolean): void {
  const app = document.getElementById("app");
  if (!app) return;
  if (!visible) {
    overlay?.remove();
    overlay = null;
    return;
  }
  if (overlay?.isConnected) return;
  overlay = document.createElement("div");
  overlay.className = "i-pdf-drop";
  overlay.textContent = "Thả để mở PDF";
  app.appendChild(overlay);
}

export async function installPdfDragDrop(handlers: PdfDragDropHandlers): Promise<void> {
  await getCurrentWebview().onDragDropEvent((event) => {
    if (handlers.isModalOpen()) {
      // Clear an overlay already armed before the modal opened; do not expose it over modal UI.
      fileDragActive = false;
      setOverlay(false);
      return;
    }
    const payload = event.payload;
    if (payload.type === "enter") {
      fileDragActive = payload.paths.length > 0;
      setOverlay(fileDragActive);
      return;
    }
    if (payload.type === "over") {
      if (fileDragActive) setOverlay(true);
      return;
    }
    if (payload.type === "leave") {
      fileDragActive = false;
      setOverlay(false);
      return;
    }

    fileDragActive = false;
    setOverlay(false);
    const path = payload.paths.find(isPdfPath);
    if (!path) {
      handlers.onRejectedDrop();
      return;
    }
    void Promise.resolve(handlers.onPdfDrop(path)).catch((error: unknown) => {
      console.warn("[glyphjet] PDF drop failed", error);
    });
  });
}
