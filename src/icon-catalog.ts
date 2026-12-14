// icon-catalog.ts — runtime của Icons view (đợt 2 Task 6+7+8).
//
// Index KHÔNG qua JS import: lần đầu vào Icons mới fetch `icons/index.json`
// local (file do scripts/sync_icons.py sinh vào public/icons/, gitignored),
// rồi build FlexSearch theo lát qua đúng engine production `search.ts`
// (initCatalogIndex/searchCatalogs — hợp đồng đợt 1 giữ nguyên, file
// search.ts không đổi). Lát = chunk 1000 doc/lần, mỗi lát nhường frame
// bằng scheduler (rAF khi cửa sổ hiện, setTimeout(0) khi ẩn vì rAF bị
// throttle khi hidden). Một promise dùng chung cho fetch+build; search
// chỉ publish khi build hoàn chỉnh (ready flag bật ở lát cuối).
//
// Chunk dùng sub-index id `<catalogId>#NN` (pad 2 số để thứ tự từ điển
// khớp thứ tự lát) rồi map ngược về catalogId thật khi trả hit — tie-break
// theo catalogId trong engine vẫn đúng thứ tự catalog thật.
//
// Tuple compact (sync_icons.py sinh, thứ tự cố định):
//   [catalogId, catalogVersion, localId, searchText, category|null,
//    variantMask, defaultVariantId]
// variantMask bit i theo VARIANT_ORDER dưới đây — PHẢI khớp sync_icons.py.

import { initCatalogIndex, searchCatalogs, type CatalogHit } from "./search";

export type IconSourceId = "tabler" | "material-symbols";
export type IconSourceFilter = "all" | "tabler" | "material";
export type IconVariantId = "outline" | "filled" | "outlined";

export const ICON_CATALOG_IDS: IconSourceId[] = ["tabler", "material-symbols"];

/** catalogId -> variant theo thứ tự bit của variantMask. */
export const VARIANT_ORDER: Record<IconSourceId, IconVariantId[]> = {
  tabler: ["outline", "filled"],
  "material-symbols": ["outlined"],
};

export interface IconEntry {
  catalogId: IconSourceId;
  catalogVersion: string;
  localId: string;
  searchText: string;
  category: string | null;
  variantMask: number;
  defaultVariantId: IconVariantId;
}

export interface IconCatalogData {
  revision: string | null;
  entries: IconEntry[];
}

export function stableIconId(entry: IconEntry): string {
  return `${entry.catalogId}/${entry.localId}`;
}

export function variantsOf(entry: IconEntry): IconVariantId[] {
  return VARIANT_ORDER[entry.catalogId].filter(
    (variantId) => (entry.variantMask & (1 << VARIANT_ORDER[entry.catalogId].indexOf(variantId))) !== 0
  );
}

/** Đường dẫn asset versioned tương đối — khớp assetUrl của web sau prefix
 * `/catalogs/` (web: /catalogs/<id>/<version>/icons/<variant>/<local>.svg). */
export function assetUrlFor(entry: IconEntry, variantId: IconVariantId): string {
  return `icons/catalogs/${entry.catalogId}/${entry.catalogVersion}/icons/${variantId}/${entry.localId}.svg`;
}

export function isTablerOutline(entry: IconEntry, variantId: IconVariantId): boolean {
  return entry.catalogId === "tabler" && variantId === "outline";
}

type CompactRow = [string, string, string, string, string | null, number, string];

export function parseCompactIndex(raw: unknown): IconCatalogData {
  if (!raw || typeof raw !== "object") throw new Error("icon index is not an object");
  const doc = raw as { schemaVersion?: unknown; catalogRevision?: unknown; items?: unknown };
  if (doc.schemaVersion !== 1) throw new Error(`unsupported icon index schemaVersion: ${String(doc.schemaVersion)}`);
  if (!Array.isArray(doc.items)) throw new Error("icon index items missing");
  const entries: IconEntry[] = [];
  const seen = new Set<string>();
  for (const row of doc.items as CompactRow[]) {
    if (!Array.isArray(row) || row.length !== 7) throw new Error("icon index row must have 7 fields");
    const [catalogId, catalogVersion, localId, searchText, category, variantMask, defaultVariantId] = row;
    if (catalogId !== "tabler" && catalogId !== "material-symbols") {
      throw new Error(`unknown catalogId in icon index: ${String(catalogId)}`);
    }
    if (typeof localId !== "string" || !localId) throw new Error("icon index row with empty localId");
    if (typeof variantMask !== "number" || variantMask <= 0) {
      throw new Error(`icon ${catalogId}/${localId}: variantMask must be positive`);
    }
    const entry: IconEntry = {
      catalogId,
      catalogVersion: String(catalogVersion),
      localId,
      searchText: String(searchText ?? ""),
      category: typeof category === "string" ? category : null,
      variantMask,
      defaultVariantId: defaultVariantId as IconVariantId,
    };
    if (!variantsOf(entry).includes(entry.defaultVariantId)) {
      throw new Error(`icon ${stableIconId(entry)}: defaultVariantId ${entry.defaultVariantId} not in variantMask`);
    }
    const stable = stableIconId(entry);
    if (seen.has(stable)) throw new Error(`duplicate icon in index: ${stable}`);
    seen.add(stable);
    entries.push(entry);
  }
  return {
    revision: typeof doc.catalogRevision === "string" ? doc.catalogRevision : null,
    entries,
  };
}

// ---- load + build theo lát (một promise dùng chung) ----

const CHUNK_SIZE = 1000;
const INDEX_URL = "icons/index.json";

type FetchFn = (url: string) => Promise<Response>;
type SliceScheduler = () => Promise<void>;

const defaultScheduler: SliceScheduler = () =>
  new Promise<void>((resolve) => {
    if (typeof document !== "undefined" && document.hidden) {
      setTimeout(resolve, 0);
    } else if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });

interface LoadDeps {
  fetchFn?: FetchFn;
  scheduleSlice?: SliceScheduler;
}

let loadPromise: Promise<IconCatalogData> | null = null;
let loadedData: IconCatalogData | null = null;
let indexReady = false;
let lastBuildMs = 0;
const chunkIdsByCatalog = new Map<IconSourceId, string[]>();
const browseCache = new Map<IconSourceFilter, IconEntry[]>();
let byStableId = new Map<string, IconEntry>();

export function getLastIconBuildMs(): number {
  return lastBuildMs;
}

export function isIconIndexReady(): boolean {
  return indexReady;
}

export function getIconEntryByStableId(stableId: string): IconEntry | undefined {
  return byStableId.get(stableId);
}

/** Xoá promise/data đã load (đường bấm lại khi lỗi). Chunk index đã đăng ký
 * trong engine bị ghi đè khi build lại cùng chunk id. */
export function resetIconCatalogLoad(): void {
  loadPromise = null;
  loadedData = null;
  indexReady = false;
  chunkIdsByCatalog.clear();
  browseCache.clear();
  byStableId = new Map();
  svgTextCache.clear();
}

async function devIconStateHook(): Promise<void> {
  // DEV-only (bị strip khỏi production bundle): ?iconState=error|loading
  // để chụp state lỗi/loading khi verify bằng trình duyệt.
  if (!import.meta.env.DEV || typeof location === "undefined") return;
  const state = new URLSearchParams(location.search).get("iconState");
  if (state === "error") throw new Error("forced icon load error (dev)");
  if (state === "loading") await new Promise((resolve) => setTimeout(resolve, 60_000));
}

export function ensureIconCatalogLoaded(deps: LoadDeps = {}): Promise<IconCatalogData> {
  if (loadPromise) return loadPromise;
  const fetchFn = deps.fetchFn ?? ((url: string) => fetch(url));
  const scheduleSlice = deps.scheduleSlice ?? defaultScheduler;
  loadPromise = (async () => {
    const startedAt = performance.now();
    await devIconStateHook();
    const response = await fetchFn(INDEX_URL);
    if (!response.ok) throw new Error(`icon index fetch failed: HTTP ${response.status}`);
    const data = parseCompactIndex(await response.json());

    byStableId = new Map(data.entries.map((entry) => [stableIconId(entry), entry]));

    // Build theo lát: chunk theo catalog, nhường frame giữa các lát để
    // loading state kịp vẽ và cửa sổ không đóng băng liền một mạch.
    for (const catalogId of ICON_CATALOG_IDS) {
      const docs = data.entries
        .filter((entry) => entry.catalogId === catalogId)
        .sort((a, b) => a.localId.localeCompare(b.localId));
      const chunkIds: string[] = [];
      for (let start = 0; start < docs.length; start += CHUNK_SIZE) {
        await scheduleSlice();
        const chunkId = `${catalogId}#${String(chunkIds.length).padStart(2, "0")}`;
        initCatalogIndex(
          chunkId,
          docs.slice(start, start + CHUNK_SIZE).map((entry) => ({
            localId: entry.localId,
            searchText: entry.searchText,
            name: entry.localId,
          }))
        );
        chunkIds.push(chunkId);
      }
      chunkIdsByCatalog.set(catalogId, chunkIds);
    }

    loadedData = data;
    indexReady = true;
    lastBuildMs = performance.now() - startedAt;
    return data;
  })();
  // Lỗi không được cache promise chết: lần vào Icons sau / bấm lại phải thử lại.
  loadPromise.catch(() => {
    loadPromise = null;
    indexReady = false;
  });
  return loadPromise;
}

function chunkIdsForSource(source: IconSourceFilter): string[] {
  const catalogs: IconSourceId[] =
    source === "all" ? ICON_CATALOG_IDS : source === "tabler" ? ["tabler"] : ["material-symbols"];
  return catalogs.flatMap((id) => chunkIdsByCatalog.get(id) ?? []);
}

function realCatalogId(chunkId: string): IconSourceId {
  const hash = chunkId.indexOf("#");
  return (hash >= 0 ? chunkId.slice(0, hash) : chunkId) as IconSourceId;
}

export interface IconHit {
  entry: IconEntry;
  score: number;
}

/** Tìm icon qua engine production (searchCatalogs). Chỉ publish khi build
 * hoàn chỉnh: chưa ready -> [] (UI đang ở loading/error state). */
export function searchIconEntries(query: string, source: IconSourceFilter): IconEntry[] {
  if (!indexReady || !loadedData) return [];
  const chunkIds = chunkIdsForSource(source);
  if (chunkIds.length === 0) return [];
  const hits: CatalogHit[] = searchCatalogs(query, chunkIds, Number.POSITIVE_INFINITY);
  const entries: IconEntry[] = [];
  for (const hit of hits) {
    const entry = byStableId.get(`${realCatalogId(hit.catalogId)}/${hit.localId}`);
    if (entry) entries.push(entry);
  }
  return entries;
}

/** Browse khi query trống: alphabet theo tên file (localId), nguồn trộn
 * nhau khi filter All. Cache theo source sau lần đầu. */
export function browseIconEntries(source: IconSourceFilter): IconEntry[] {
  const cached = browseCache.get(source);
  if (cached) return cached;
  if (!loadedData) return [];
  const catalogs: IconSourceId[] =
    source === "all" ? ICON_CATALOG_IDS : source === "tabler" ? ["tabler"] : ["material-symbols"];
  const entries = loadedData.entries
    .filter((entry) => catalogs.includes(entry.catalogId))
    .sort((a, b) => a.localId.localeCompare(b.localId) || a.catalogId.localeCompare(b.catalogId));
  browseCache.set(source, entries);
  return entries;
}

// ---- SVG text: fetch + transform copy (D6) ----

const svgTextCache = new Map<string, string>();

export async function fetchSvgText(
  entry: IconEntry,
  variantId: IconVariantId,
  fetchFn?: FetchFn
): Promise<string> {
  const url = assetUrlFor(entry, variantId);
  const cached = svgTextCache.get(url);
  if (cached !== undefined) return cached;
  const response = await (fetchFn ?? ((u: string) => fetch(u)))(url);
  if (!response.ok) throw new Error(`icon asset fetch failed: HTTP ${response.status} for ${url}`);
  const text = await response.text();
  // Cache có trần: user copy càng nhiều càng phình; quá trần thì xả hết
  // (file local rẻ, fetch lại là đủ).
  if (svgTextCache.size > 200) svgTextCache.clear();
  svgTextCache.set(url, text);
  return text;
}

/** Bỏ header comment đầu file SVG (Tabler outline/filled đều có). */
export function stripSvgHeaderComment(svgText: string): string {
  return svgText.replace(/^\s*<!--[\s\S]*?-->\s*/, "");
}

export interface SvgCopyParams {
  size?: number;
  strokeWidth?: number;
}

/** Áp size/stroke lên SVG text (regex đầu tiên — khớp web png-export).
 * Chỉ áp khi tham số được truyền tường minh. */
export function applySvgParams(svgText: string, params: SvgCopyParams): string {
  let out = svgText;
  if (params.strokeWidth !== undefined) {
    out = out.replace(/stroke-width="[^"]*"/, `stroke-width="${params.strokeWidth}"`);
  }
  if (params.size !== undefined) {
    out = out.replace(/width="[^"]*"/, `width="${params.size}"`);
    out = out.replace(/height="[^"]*"/, `height="${params.size}"`);
  }
  return out;
}

/**
 * Dựng text copy theo D6 + ma trận modal (Task 8):
 *   - Mọi variant: strip header comment.
 *   - Không truyền params (copy từ ô lưới): Tabler outline áp stroke-width=1
 *     + width/height=32; filled/Material giữ nguyên file sau strip.
 *   - Truyền params (copy từ modal): áp đúng tham số modal đưa —
 *     outline cả stroke+size, filled chỉ size, Material không tham số.
 */
export function buildIconCopyText(
  entry: IconEntry,
  variantId: IconVariantId,
  rawSvgText: string,
  explicitParams?: SvgCopyParams
): string {
  const stripped = stripSvgHeaderComment(rawSvgText);
  if (explicitParams !== undefined) return applySvgParams(stripped, explicitParams);
  if (isTablerOutline(entry, variantId)) {
    return applySvgParams(stripped, { strokeWidth: 1, size: 32 });
  }
  return stripped;
}
