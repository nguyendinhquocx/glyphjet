// build-golden-fixture.mjs — trích fixture catalog icon (snapshot khoá) từ output
// catalog của web item cho golden test chéo hai repo (SPEC Task 1).
// Usage: node scripts/build-golden-fixture.mjs
// Nguồn: <web>/public/catalogs/{tabler,material-symbols}/index.json
// (<web> mặc định ../../website/icon cạnh repo app; override bằng env
// GLYPHJET_WEB_CATALOGS). Output: tests/fixtures/icon-catalog.json — chép
// nguyên file sang web scripts/golden-icon-catalog.json để hai repo chạy cùng
// một snapshot byte-identical.
//
// Selection (deterministic, ghi vào chính fixture): giữ item khi token của
// localId/name/searchText khớp seed của golden queries (prefix-match theo
// chiều FlexSearch forward: doc-token startsWith(seed)) hoặc alias canonical /
// phrase-target của seed, hoặc localId nằm trong EXACT_LOCAL_IDS.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WEB_CATALOGS =
  process.env.GLYPHJET_WEB_CATALOGS ?? resolve(ROOT, "../../website/icon/public/catalogs");
const OUT = resolve(ROOT, "tests/fixtures/icon-catalog.json");

const SEED_TERMS = [
  "robot", "copy", "search", "cop", "haert", "heart", "arrow", "right",
  "add", "comment", "tabler", "home", "hinh", "tron", "circle", "mui",
  "ten", "trai", "tim", "smile", "cat", "family", "photo", "the", "kitty",
  "xin", "nhe", "x", "love", "happy", "person", "square", "triangle",
  "sun", "moon", "dog", "bird", "star", "flower", "weather",
];
const EXACT_LOCAL_IDS = new Set([
  "search", "copy", "home", "heart", "robot", "circle", "add_comment",
  "add-comment", "arrow-right", "arrow_right", "square", "triangle",
  "sun", "moon", "dog", "bird", "star", "x",
]);

function tokensOf(item) {
  const toks = new Set();
  const add = (text) => {
    for (const t of String(text ?? "").toLowerCase().match(/[a-z0-9]+/g) ?? []) toks.add(t);
  };
  add(item.localId.replace(/[-_]/g, " "));
  add(item.name);
  add(item.searchText);
  return toks;
}

function included(item) {
  if (EXACT_LOCAL_IDS.has(item.localId)) return true;
  const toks = tokensOf(item);
  for (const seed of SEED_TERMS) {
    for (const tok of toks) {
      if (tok === seed || tok.startsWith(seed)) return true;
    }
  }
  return false;
}

const manifest = JSON.parse(readFileSync(resolve(WEB_CATALOGS, "manifest.json"), "utf-8"));
const catalogs = {};
for (const catalogId of ["tabler", "material-symbols"]) {
  const index = JSON.parse(
    readFileSync(resolve(WEB_CATALOGS, catalogId, "index.json"), "utf-8")
  );
  if (index.catalogRevision !== manifest.catalogRevision) {
    throw new Error(`catalogRevision mismatch for ${catalogId}`);
  }
  catalogs[catalogId] = index.items
    .filter(included)
    .map((it) => ({ localId: it.localId, searchText: it.searchText, name: it.name }));
}

const fixture = {
  generatedBy: "scripts/build-golden-fixture.mjs (app repo); copy byte-identical to web scripts/golden-icon-catalog.json",
  catalogRevision: manifest.catalogRevision,
  selection:
    "items whose localId/name/searchText token prefix-matches a golden-query seed, its alias canonical or phrase target, or whose localId is in EXACT_LOCAL_IDS; see generator",
  catalogs,
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(fixture, null, 1) + "\n", "utf-8");
console.log(
  `wrote ${OUT} revision=${manifest.catalogRevision} tabler=${catalogs.tabler.length} material-symbols=${catalogs["material-symbols"].length}`
);
