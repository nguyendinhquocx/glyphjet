import type { LastPdf } from "./types";

export const MIN_PDF_ZOOM = 0.5;
export const MAX_PDF_ZOOM = 3;

export function clampPdfZoom(zoom: number): number {
  if (!Number.isFinite(zoom) || zoom <= 0) return 1;
  return Math.min(MAX_PDF_ZOOM, Math.max(MIN_PDF_ZOOM, zoom));
}

export function clampPdfScrollRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0;
  return Math.min(1, Math.max(0, ratio));
}

export function clampPdfPage(page: number, pageCount: number): number {
  const lastPage = Math.max(1, Math.floor(Number.isFinite(pageCount) ? pageCount : 1));
  const requestedPage = Number.isFinite(page) ? Math.floor(page) : 1;
  return Math.min(lastPage, Math.max(1, requestedPage));
}

export function buildLastPdfProgress(
  path: string,
  page: number,
  scrollRatio: number,
  zoom: number
): LastPdf {
  return {
    path,
    page: Math.max(1, Math.floor(Number.isFinite(page) ? page : 1)),
    scroll_ratio: clampPdfScrollRatio(scrollRatio),
    zoom: clampPdfZoom(zoom),
  };
}

export function isPdfPath(path: string): boolean {
  return typeof path === "string" && path.trim().length > 0 && /\.pdf$/i.test(path);
}

export function resolvePdfLanding(
  progress: LastPdf | null,
  fileExists: boolean
): "viewer" | "empty" {
  return progress && fileExists ? "viewer" : "empty";
}
