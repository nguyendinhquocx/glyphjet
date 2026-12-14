// tests/golden.test.ts — Golden corpus chéo app/web (SPEC Task 1+2).
// Chạy: pnpm test
// Snapshot khoá: text = src/data.json (md5 trong golden-corpus.json), icon =
// tests/fixtures/icon-catalog.json trích từ output catalog web (adapter thuần
// trong test: map doc {localId,searchText,name} vào engine catalog, không
// bundle asset/runtime icon vào app).

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
  initCatalogIndex,
  initSearch,
  search,
  searchCatalogs,
} from "../src/search";
import data from "../src/data.json";
import corpus from "./golden-corpus.json";
import iconFixture from "./fixtures/icon-catalog.json";

type Section = Record<string, unknown>;
const textByItem = new Map<object, number>((data as object[]).map((item, i) => [item, i]));

beforeAll(() => {
  initSearch(data);
  if (typeof initCatalogIndex === "function") {
    for (const [catalogId, docs] of Object.entries(iconFixture.catalogs)) {
      initCatalogIndex(catalogId, docs);
    }
  }
});

function textSection(query: string, type: string) {
  return (search(query, { limit: 100000 }) as Array<Record<string, string>>).filter(
    (item) => item.y === type
  );
}

function iconSection(query: string, catalogId: string) {
  if (typeof searchCatalogs !== "function") return null;
  return searchCatalogs(query, [catalogId], 100000);
}

function checkTextSection(failures: string[], query: string, type: string, spec: Section) {
  const section = textSection(query, type);
  const label = `text ${type} "${query}"`;
  if (spec.empty === true) {
    if (section.length !== 0) failures.push(`${label}: expected empty, got ${section.length} first=${section[0]?.n}`);
    return;
  }
  if (typeof spec.min === "number" && section.length < (spec.min as number)) {
    failures.push(`${label}: expected >=${spec.min} results, got ${section.length}`);
  }
  const first = section[0];
  if (spec.firstName && first?.n !== spec.firstName) {
    failures.push(`${label}: expected first name ${JSON.stringify(spec.firstName)}, got ${JSON.stringify(first?.n)}`);
  }
  if (spec.firstGlyph && first?.t !== spec.firstGlyph) {
    failures.push(`${label}: expected first glyph ${JSON.stringify(spec.firstGlyph)}, got ${JSON.stringify(first?.t)}`);
  }
  if (spec.firstNameIncludes && !String(first?.n ?? "").includes(String(spec.firstNameIncludes))) {
    failures.push(`${label}: expected first name includes ${JSON.stringify(spec.firstNameIncludes)}, got ${JSON.stringify(first?.n)}`);
  }
}

function checkIconSection(failures: string[], query: string, catalogId: string, spec: Section) {
  const section = iconSection(query, catalogId);
  const label = `icon ${catalogId} "${query}"`;
  if (section === null) {
    failures.push(`${label}: catalog engine missing in app search.ts`);
    return;
  }
  const ids = section.map((h) => h.localId);
  if (spec.empty === true) {
    if (ids.length !== 0) failures.push(`${label}: expected empty, got ${ids.length} first=${ids[0]}`);
    return;
  }
  if (spec.firstLocalId && ids[0] !== spec.firstLocalId) {
    failures.push(`${label}: expected first ${spec.firstLocalId}, got ${ids[0]}`);
  }
  if (spec.firstLocalIdIncludes && !String(ids[0] ?? "").includes(String(spec.firstLocalIdIncludes))) {
    failures.push(`${label}: expected first includes ${spec.firstLocalIdIncludes}, got ${ids[0]}`);
  }
  for (const inc of (spec.includes as string[] | undefined) ?? []) {
    if (!ids.includes(inc)) failures.push(`${label}: expected includes ${inc}, got [${ids.slice(0, 10).join(", ")}]`);
  }
  if (spec.notFirst === true && ids[0] === catalogId.split("/").pop()) {
    failures.push(`${label}: ${ids[0]} must not be first in scoped catalog`);
  }
}

describe("golden corpus (locked snapshot)", () => {
  for (const entry of corpus.queries) {
    it(`query ${JSON.stringify(entry.q)}`, () => {
      const failures: string[] = [];
      for (const [type, spec] of Object.entries(entry.text ?? {})) {
        checkTextSection(failures, entry.q, type, spec as Section);
      }
      for (const [catalogId, spec] of Object.entries(entry.icon ?? {})) {
        if (catalogId === "allFirst") continue;
        checkIconSection(failures, entry.q, catalogId, spec as Section);
      }
      const allFirst = (entry.icon as Section | undefined)?.allFirst;
      if (allFirst) {
        if (typeof searchCatalogs !== "function") {
          failures.push(`icon all "${entry.q}": catalog engine missing`);
        } else {
          const all = searchCatalogs(entry.q, ["tabler", "material-symbols"], 100000);
          const first = all[0] ? `${all[0].catalogId}/${all[0].localId}` : "(empty)";
          if (first !== allFirst) failures.push(`icon all "${entry.q}": expected first ${allFirst}, got ${first}`);
        }
      }
      const top10 = (entry as Section).top10 as Section | undefined;
      if (top10) {
        const textTop = (top10.text ?? {}) as Record<string, number[]>;
        for (const [type, expected] of Object.entries(textTop)) {
          const got = textSection(entry.q, type).slice(0, 10).map((item) => textByItem.get(item));
          if (JSON.stringify(got) !== JSON.stringify(expected)) {
            failures.push(`text ${type} top10 "${entry.q}": expected ${JSON.stringify(expected)}, got ${JSON.stringify(got)}`);
          }
        }
        const iconTop = (top10.icon ?? {}) as Record<string, string[]>;
        for (const [catalogId, expected] of Object.entries(iconTop)) {
          const section = iconSection(entry.q, catalogId);
          const got = section?.slice(0, 10).map((h) => `${h.catalogId}/${h.localId}`) ?? [];
          if (JSON.stringify(got) !== JSON.stringify(expected)) {
            failures.push(`icon ${catalogId} top10 "${entry.q}": expected ${JSON.stringify(expected)}, got ${JSON.stringify(got)}`);
          }
        }
      }
      expect(failures).toEqual([]);
    });
  }

  it("typo cap 200: candidate beyond the cap is never typo-matched", () => {
    // 201 diff-0 candidates (za000..za200) fill the 200 cap sorted by
    // (|len diff|, stable ID); target 'zebrax' (diff 1, Lev('zebry','zebrax')=2)
    // is cut before Levenshtein ever sees it -> typo search returns nothing,
    // while the exact control query still finds it at L1.
    const docs = [];
    for (let i = 0; i <= 200; i++) {
      const localId = `za${String(i).padStart(3, "0")}`;
      docs.push({ localId, searchText: localId, name: localId });
    }
    docs.push({ localId: "zebrax", searchText: "zebrax", name: "zebrax" });
    initCatalogIndex("golden-cap", docs);
    expect(searchCatalogs("zebrax", ["golden-cap"], 10)[0]?.localId).toBe("zebrax");
    expect(searchCatalogs("zebry", ["golden-cap"], 10)).toEqual([]);
    // Control inside the cap: dist-1 candidates exist, tie-break (dist, stable ID) -> za000.
    const ctrl = searchCatalogs("za00x", ["golden-cap"], 10).map((h) => h.localId);
    expect(ctrl).toContain("za000");
  });

  it("locked snapshot hashes match the corpus revision", () => {
    const md5 = (p: string) => createHash("md5").update(readFileSync(p)).digest("hex");
    const revision = (corpus as unknown as { revision: Record<string, unknown> }).revision;
    expect(md5(resolve(process.cwd(), "src/data.json"))).toBe(revision.textDataMd5);
    expect(md5(resolve(process.cwd(), "tests/fixtures/icon-catalog.json"))).toBe(revision.iconFixtureMd5);
    const fixture = iconFixture as unknown as { catalogRevision: string; catalogs: Record<string, unknown[]> };
    expect(fixture.catalogRevision).toBe(revision.catalogRevision);
    expect(fixture.catalogs.tabler).toHaveLength(1764);
    expect(fixture.catalogs["material-symbols"]).toHaveLength(506);
  });

  it("exact name stays alive under a type scope (per-type L1)", () => {
    // Global first 'cat' is a kaomoji; scoped emoji search must still L1-boost 🐈.
    const emojiCat = search("cat", { limit: 10, type: "emoji" });
    expect(emojiCat[0]?.t).toBe("🐈");
    const emojiBear = search("bear", { limit: 10, type: "emoji" });
    expect(emojiBear.map((r) => r.t)).toContain("🐻");
  });

  it("scoped stable-id is L0 in its own catalog", () => {
    const hits = searchCatalogs("tabler/home", ["tabler", "material-symbols"], 10);
    expect(hits[0]?.catalogId).toBe("tabler");
    expect(hits[0]?.localId).toBe("home");
    expect(hits[0]?.score).toBe(0);
  });

  it("catalog exact NAME (not just localId) lands in L1", () => {
    initCatalogIndex("name-test", [{ localId: "other", searchText: "other", name: "Unique Name" }]);
    const hits = searchCatalogs("Unique Name", ["name-test"], 10);
    expect(hits[0]?.localId).toBe("other");
    expect(hits[0]?.score).toBe(1);
  });

  it("text stable ids are resolvable (runner sanity)", () => {
    const first = textSection("robot", "emoji")[0];
    expect(first?.t).toBe("🤖");
    expect(textByItem.get(first as object)).toBeTypeOf("number");
  });
});
