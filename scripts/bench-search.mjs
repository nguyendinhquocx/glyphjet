// bench-search.mjs — harness gọi ENGINE PRODUCTION (src/search.ts) thật.
// Usage: pnpm bench  (node --experimental-strip-types scripts/bench-search.mjs)
//
// Fail cứng khi thiếu dependency/data (import throw / exit != 0) — không còn
// lối exit 0 khi thiếu flexsearch như harness cũ. Warm-up 5 lượt, đo 30 mẫu
// mỗi query, báo p50/p95/max theo profile+source, gồm query thường, typo
// (haert/smiel) và no-hit (zzqqx). Icon profile đo trên fixture catalog trích
// từ output web (tests/fixtures/icon-catalog.json) qua cùng engine catalog
// production của app (runtime đợt 2 chưa dùng tới, bench vẫn phải đo được).

import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DATA_PATH = resolve(ROOT, "src/data.json");
const ICON_PATH = resolve(ROOT, "tests/fixtures/icon-catalog.json");
if (!existsSync(DATA_PATH)) throw new Error(`missing data file: ${DATA_PATH}`);
if (!existsSync(ICON_PATH)) throw new Error(`missing icon fixture: ${ICON_PATH}`);

const engine = await import("../src/search.ts");
const { initSearch, search, initCatalogIndex, searchCatalogs } = engine;
if (typeof initSearch !== "function" || typeof search !== "function") {
  throw new Error("production engine missing initSearch/search exports");
}
const hasCatalog = typeof initCatalogIndex === "function" && typeof searchCatalogs === "function";

const DATA = JSON.parse(readFileSync(DATA_PATH, "utf-8"));
const RUNS = 30;
const WARMUP = 5;
const P95_LIMIT_MS = 5;

const initMs = initSearch(DATA);
console.log(`items: ${DATA.length}`);
console.log(`text index init: ${initMs.toFixed(1)} ms`);
if (hasCatalog) {
  const fixture = JSON.parse(readFileSync(ICON_PATH, "utf-8"));
  for (const [catalogId, docs] of Object.entries(fixture.catalogs)) {
    console.log(`icon index init ${catalogId}: ${initCatalogIndex(catalogId, docs).toFixed(1)} ms (${docs.length} docs)`);
  }
} else {
  console.log("icon profile: MISSING (engine chua export catalog) — FAIL");
}

function stats(times) {
  const sorted = [...times].sort((a, b) => a - b);
  const pick = (p) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
  return { p50: pick(0.5), p95: pick(0.95), max: sorted[sorted.length - 1] };
}

function bench(label, run) {
  let count = 0;
  for (let i = 0; i < WARMUP; i++) count = run().length;
  const times = [];
  for (let i = 0; i < RUNS; i++) {
    const t0 = performance.now();
    count = run().length;
    times.push(performance.now() - t0);
  }
  const s = stats(times);
  const ok = s.p95 <= P95_LIMIT_MS;
  console.log(
    `  ${label.padEnd(38)} p50=${s.p50.toFixed(2)}ms p95=${s.p95.toFixed(2)}ms max=${s.max.toFixed(2)}ms results=${count} ${ok ? "PASS" : "FAIL"}`
  );
  return ok;
}

const QUERIES = ["happy", "heart", "arrow right", "haert", "smiel", "mui ten", "hình tròn circle", "zzqqx"];
let allOk = hasCatalog;

console.log("\n=== TEXT profile (all types) ===");
for (const q of QUERIES) allOk = bench(`text/all "${q}"`, () => search(q, { limit: 120 })) && allOk;
console.log("\n=== TEXT profile (emoji scoped) ===");
for (const q of QUERIES) allOk = bench(`text/emoji "${q}"`, () => search(q, { type: "emoji", limit: 120 })) && allOk;

if (hasCatalog) {
  console.log("\n=== ICON profile (tabler+material) ===");
  for (const q of [...QUERIES, "search", "copy"]) {
    allOk = bench(`icon/all "${q}"`, () => searchCatalogs(q, ["tabler", "material-symbols"], 120)) && allOk;
  }
  console.log("\n=== ICON profile (tabler scoped) ===");
  for (const q of ["search", "copy", "haert", "zzqqx"]) {
    allOk = bench(`icon/tabler "${q}"`, () => searchCatalogs(q, ["tabler"], 120)) && allOk;
  }
}

// Icons THẬT sau sync (public/icons/index.json — output của sync_icons.py,
// gitignored; CI không có file này thì SKIP chứ không FAIL). Cách build
// chunk giống hệt runtime icon-catalog.ts: sub-index `<catalog>#NN` theo
// lát 1000 doc, search qua đúng searchCatalogs production.
const REAL_ICON_INDEX = resolve(ROOT, "public/icons/index.json");
if (hasCatalog && existsSync(REAL_ICON_INDEX)) {
  const compact = JSON.parse(readFileSync(REAL_ICON_INDEX, "utf-8"));
  const byCatalog = new Map();
  for (const row of compact.items) {
    const doc = { localId: row[2], searchText: row[3], name: row[2] };
    if (!byCatalog.has(row[0])) byCatalog.set(row[0], []);
    byCatalog.get(row[0]).push(doc);
  }
  const chunkIdsByCatalog = new Map();
  for (const [catalogId, docs] of byCatalog) {
    docs.sort((a, b) => a.localId.localeCompare(b.localId));
    const ids = [];
    for (let start = 0, n = 0; start < docs.length; start += 1000, n += 1) {
      const chunkId = `${catalogId}#${String(n).padStart(2, "0")}`;
      initCatalogIndex(chunkId, docs.slice(start, start + 1000));
      ids.push(chunkId);
    }
    chunkIdsByCatalog.set(catalogId, ids);
    console.log(`real icon index ${catalogId}: ${docs.length} docs in ${ids.length} chunks`);
  }
  const realAll = [...chunkIdsByCatalog.values()].flat();
  console.log("\n=== ICON profile THẬT (sau sync, chunked như runtime) ===");
  for (const q of [...QUERIES, "search", "copy", "robot"]) {
    allOk = bench(`icon-real/all "${q}"`, () => searchCatalogs(q, realAll, 120)) && allOk;
  }
  for (const q of ["search", "copy", "haert", "zzqqx"]) {
    allOk = bench(`icon-real/tabler "${q}"`, () => searchCatalogs(q, chunkIdsByCatalog.get("tabler"), 120)) && allOk;
  }
} else {
  console.log("\nicon-real: SKIP (chua chay sync_icons — file public/icons/index.json khong ton tai)");
}

console.log(`\n=== Summary ===\np95 <= ${P95_LIMIT_MS}ms all profiles: ${allOk ? "PASS" : "FAIL"}`);
process.exit(allOk ? 0 : 1);
