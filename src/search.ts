// Search engine (thuần text + catalog, dùng chung hợp đồng app/web —
// SPEC-2026-12-14 Mục Approach đợt 1):
//   chuẩn hoá NFD bỏ dấu + phrase-map Việt longest-match theo token boundary
//   -> dedupe -> token theo profile (TEXT giữ stopword trừ copy/paste; ICON bỏ
//   stopword, chỉ bỏ token <2 ký tự) -> exact L0/L1 trước mọi early-return ->
//   FlexSearch forward (L2 token thật, L3 alias) -> typo-light có prune (L4).
// Thứ tự xếp hạng là tuple (lớp tăng, độ phủ giảm, rank tăng, tie-break
// profile, stable ID tăng) — rank không bao giờ cộng vào điểm lớp.
//
import { Index } from 'flexsearch';

export type ItemType = 'emoji' | 'symbol' | 'kaomoji';

export interface SearchItem {
  t: string;
  y: string;
  c: string;
  s: string;
  n: string;
  g: string;
  cp?: string;
}

export interface SearchOptions {
  limit?: number;
  /** Restrict the search to one item type. Omit to search all three. */
  type?: ItemType;
}

const DEFAULT_LIMIT = 900;
/** Fallback fetch size when an index's doc count is unknown. Normally the
 * fetch size IS the doc count (collect every hit, cut only after sorting). */
const FETCH_LIMIT_FALLBACK = 100000;
/** Primary (non-typo) lookup variants per active type/index. */
const MAX_PRIMARY_VARIANTS = 2;
/** Below this many in-scope hits we attempt the typo-light fallback. */
const RECALL_THRESHOLD = 3;
const TYPO_MIN_LEN = 5;
const TYPO_MAX_DIST = 2;
const TYPO_CANDIDATE_CAP = 200;

const TOKEN_RE = /[a-z0-9]+/g;
const ALL_TYPES: ItemType[] = ['emoji', 'symbol', 'kaomoji'];

/** TEXT-profile stopwords. copy/paste intentionally absent (real search terms). */
const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'to', 'of', 'in', 'on', 'at', 'for',
  'with', 'from', 'is', 'are', 'be', 'it', 'this', 'that', 'these', 'those',
  'my', 'your', 'our', 'me', 'you', 'i', 'we', 'they', 'he', 'she', 'as', 'by',
  'so', 'do', 'does', 'can', 'will', 'please', 'give', 'show', 'find', 'get',
  'want', 'need', 'looking', 'search', 'some', 'any', 'all', 'one', 'two',
  'good', 'nice', 'best', 'emoji', 'icon', 'emoticon', 'kaomoji', 'symbol',
  'symbols', 'text', 'face', 'faces', 'thing', 'stuff',
]);

/**
 * Query synonym -> canonical term present in the index. Intentionally small
 * and bounded — NOT a per-alias group fan-out.
 */
const QUERY_ALIASES: Record<string, string> = {
  heart: 'love', hearts: 'love', romance: 'love', romantic: 'love',
  valentine: 'love', kiss: 'love', kisses: 'love', kissing: 'love', hug: 'love',
  hugs: 'love', hugging: 'love', couple: 'love',
  smile: 'happy', smiling: 'happy', smiley: 'happy', smiles: 'happy',
  joy: 'happy', joyful: 'happy', laugh: 'happy', laughing: 'happy', laughs: 'happy',
  grin: 'happy', grinning: 'happy', lol: 'happy', haha: 'happy', hehe: 'happy',
  excited: 'happy', wink: 'happy', winking: 'happy', cheer: 'happy',
  cry: 'sad', crying: 'sad', tear: 'sad', tears: 'sad', lonely: 'sad',
  worried: 'sad', pensive: 'sad',
  mad: 'angry', rage: 'angry', furious: 'angry', pout: 'angry', pouting: 'angry',
  shocked: 'surprise', wow: 'surprise', astonished: 'surprise', omg: 'surprise',
  idea: 'thinking', hmm: 'thinking',
  blush: 'shy', blushing: 'shy', flushed: 'shy',
  sleepy: 'sleep', zzz: 'sleep', tired: 'sleep',
  sunglasses: 'cool',
  doctor: 'care', nurse: 'care', hospital: 'care', medical: 'care', sick: 'care',
  people: 'person', human: 'person', man: 'person', woman: 'person', boy: 'person',
  girl: 'person', baby: 'person', child: 'person', family: 'person',
  finger: 'hand', clap: 'hand', praying: 'hand', fist: 'hand', punch: 'hand',
  creature: 'animal', pet: 'animal',
  kitty: 'cat', kitten: 'cat', cats: 'cat', feline: 'cat',
  puppy: 'dog', puppies: 'dog', dogs: 'dog', paw: 'dog',
  birds: 'bird', duck: 'bird', chick: 'bird',
  whale: 'fish', dolphin: 'fish', shark: 'fish',
  bunny: 'animal', monkey: 'animal', frog: 'animal',
  forest: 'nature', mountain: 'nature', river: 'nature', ocean: 'nature',
  plant: 'tree', plants: 'tree', leaf: 'tree', leaves: 'tree', seedling: 'tree', wood: 'tree',
  rose: 'flower', tulip: 'flower', blossom: 'flower', bouquet: 'flower',
  rainy: 'weather', cloudy: 'weather', sun: 'weather', sunny: 'weather', snow: 'weather',
  storm: 'weather', thunder: 'weather', lightning: 'weather', umbrella: 'weather',
  wind: 'weather', windy: 'weather', rainbow: 'weather', comet: 'weather',
  fruit: 'food', coffee: 'food', cake: 'food', pizza: 'food', burger: 'food',
  beer: 'food', wine: 'food', hungry: 'food',
  car: 'travel', train: 'travel', plane: 'travel', ship: 'travel', boat: 'travel',
  rocket: 'travel', bus: 'travel', bike: 'travel',
  clock: 'time', watch: 'time', hour: 'time', alarm: 'time',
  dollar: 'money', dollars: 'money', cash: 'money', coin: 'money', coins: 'money',
  currency: 'money', yen: 'money', euro: 'money', pound: 'money',
  song: 'music', guitar: 'music', piano: 'music', drum: 'music',
  ball: 'sport', soccer: 'sport', football: 'sport', trophy: 'sport',
  country: 'flag', nation: 'flag', flags: 'flag',
  arrows: 'arrow', direction: 'arrow',
  sparkle: 'star', sparkles: 'star', stars: 'star', magic: 'star',
  tick: 'check', ok: 'check',
  cancel: 'cross', delete: 'cross',
  alert: 'warning', danger: 'warning', prohibited: 'warning',
  number: 'math', numbers: 'math', plus: 'math', minus: 'math',
  sword: 'weapon', gun: 'weapon',
};

/**
 * Vietnamese phrase -> canonical token, applied on folded tokens with
 * longest-match at token boundaries before tokenizing the query further.
 */
const PHRASE_MAP: Record<string, string> = {
  'mui ten': 'arrow',
  'hinh tron': 'circle',
  'hinh vuong': 'square',
  'tam giac': 'triangle',
  'trai tim': 'heart',
  'mat troi': 'sun',
  'mat trang': 'moon',
  'meo': 'cat',
  'cho': 'dog',
  'chim': 'bird',
  'con meo': 'cat',
  'con cho': 'dog',
  'con chim': 'bird',
  'ngoi sao': 'star',
  'qua tim': 'heart',
  'bong hoa': 'flower',
  'thoi tiet': 'weather',
  'hinh chu nhat': 'rectangle',
};
const PHRASE_ENTRIES: Array<[string[], string]> = Object.entries(PHRASE_MAP)
  .map(([phrase, canonical]) => [phrase.split(' '), canonical] as [string[], string])
  .sort((a, b) => b[0].length - a[0].length || a[0].join(' ').localeCompare(b[0].join(' ')));

/**
 * Small static English head-word set for the TEXT typo-light fallback.
 * Pruned by length (±2) and first letter, capped at 200, then Levenshtein ≤ 2.
 */
const HEAD_WORDS: readonly string[] = [
  'happy', 'heart', 'love', 'smile', 'weather', 'rain', 'cloud', 'sun', 'snow',
  'storm', 'wind', 'star', 'flower', 'tree', 'animal', 'person', 'people',
  'money', 'dollar', 'calendar', 'clock', 'time', 'music', 'song', 'dance',
  'flag', 'arrow', 'check', 'cross', 'warning', 'number', 'phone', 'mail',
  'food', 'fruit', 'coffee', 'car', 'train', 'plane', 'fire', 'water', 'moon',
  'sport', 'game', 'ball', 'home', 'school', 'sad', 'angry', 'cry', 'laugh',
  'sleep', 'think', 'idea', 'hand', 'face', 'eye', 'dog', 'cat', 'bear', 'bird',
  'fish', 'horse', 'baby', 'family',
];

// ---- module state ----
let allItems: SearchItem[] = [];
const typeIndexes: Record<ItemType, Index | null> = { emoji: null, symbol: null, kaomoji: null };
// Exact maps are per-type (first item per type): a global first-match would
// lose the exact hit when the caller scopes to another type.
let textExactMap: Record<ItemType, Map<string, number>> = { emoji: new Map(), symbol: new Map(), kaomoji: new Map() };
let nameExactMap: Record<ItemType, Map<string, number>> = { emoji: new Map(), symbol: new Map(), kaomoji: new Map() };
const typeCounts: Record<ItemType, number> = { emoji: 0, symbol: 0, kaomoji: 0 };
let lookupCounter = 0;

// ---- Catalog search: documents riêng, cùng hợp đồng tuple với text ----
export interface CatalogHit {
  catalogId: string;
  localId: string;
  /** Lớp điểm (L0..L4); thấp hơn = khớp tốt hơn. Thứ tự đầy đủ xem comparator ICON. */
  score: number;
}

const catalogIndexes = new Map<string, Index>();
const catalogNames = new Map<string, Map<string, string>>(); // catalogId → (localId → name)
const catalogCounts = new Map<string, number>();
// catalogId → (exact-name form → localIds): L1 exact NAME, not just localId.
const catalogExactNames = new Map<string, Map<string, string[]>>();

function exactNameForms(name: string): string[] {
  const toks = foldTokens(name);
  const forms = new Set<string>();
  if (toks.length > 0) {
    forms.add(toks.join('-'));
    forms.add(toks.join('_'));
  }
  const raw = foldText(name).trim();
  if (raw) {
    forms.add(raw.replace(/\s+/g, '-'));
    forms.add(raw.replace(/\s+/g, '_'));
  }
  return [...forms];
}

export function initCatalogIndex(catalogId: string, docs: Array<{ localId: string; searchText: string; name: string }>): number {
  const start = performance.now();
  const idx = new Index({ encode: encodeAscii, tokenize: 'forward', resolution: 9 });
  const names = new Map<string, string>();
  const exactNames = new Map<string, string[]>();
  for (const doc of docs) {
    idx.add(doc.localId, `${doc.searchText} ${doc.name}`);
    names.set(doc.localId, doc.name.toLowerCase());
    for (const form of exactNameForms(doc.name)) {
      const list = exactNames.get(form);
      if (list) {
        if (!list.includes(doc.localId)) list.push(doc.localId);
      } else {
        exactNames.set(form, [doc.localId]);
      }
    }
  }
  catalogIndexes.set(catalogId, idx);
  catalogNames.set(catalogId, names);
  catalogCounts.set(catalogId, docs.length);
  catalogExactNames.set(catalogId, exactNames);
  return performance.now() - start;
}

export function hasCatalogIndex(catalogId: string): boolean {
  return catalogIndexes.has(catalogId);
}

// ---- hit aggregation (tuple: layer, coverage, rank) ----
interface Hit {
  layer: number;
  covered: Set<number>;
  rank: number;
}

type VariantKind = 'real' | 'alias' | 'typo';
interface Variant {
  term: string;
  tokenIndex: number;
  kind: VariantKind;
}
const LAYER_OF: Record<VariantKind, number> = { real: 2, alias: 3, typo: 4 };

function mergeHit(map: Map<number, Hit>, key: number, layer: number, tokenIndex: number, rank: number): void {
  const existing = map.get(key);
  if (!existing) {
    map.set(key, { layer, covered: new Set([tokenIndex]), rank });
    return;
  }
  existing.covered.add(tokenIndex);
  if (layer < existing.layer) {
    existing.layer = layer;
    existing.rank = rank;
  } else if (layer === existing.layer && rank < existing.rank) {
    existing.rank = rank;
  }
}

function coverageOf(hit: Hit, totalTokens: number): number {
  if (hit.layer <= 1 || totalTokens === 0) return 1;
  return Math.min(1, hit.covered.size / totalTokens);
}

function itemTypeOf(y: string): ItemType | null {
  if (y === 'emoji' || y === 'symbol' || y === 'kaomoji') return y;
  return null;
}

/** FlexSearch encoder: ASCII word tokens only. Non-ASCII is dropped. */
function encodeAscii(text: string): string[] {
  return text.toLowerCase().match(TOKEN_RE) ?? [];
}

/** Lowercase + NFD strip combining marks + đ→d. CJK/glyph parts simply do not
 * produce [a-z0-9] tokens and only ever hit the exact-paste path. */
function foldText(text: string): string {
  return text.toLowerCase().replace(/\u0111/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function foldTokens(text: string): string[] {
  return foldText(text).match(TOKEN_RE) ?? [];
}

function replacePhrases(tokens: string[]): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    let matched = false;
    for (const [parts, canonical] of PHRASE_ENTRIES) {
      if (parts.length > tokens.length - i) continue;
      let ok = true;
      for (let j = 0; j < parts.length; j++) {
        if (tokens[i + j] !== parts[j]) { ok = false; break; }
      }
      if (ok) {
        out.push(canonical);
        i += parts.length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      out.push(tokens[i]);
      i++;
    }
  }
  return out;
}

function dedupe(tokens: string[]): string[] {
  return [...new Set(tokens)];
}

interface NormalizedQuery {
  allTokens: string[];
  meaningful: string[];
}

function normalizeQuery(raw: string, profile: 'text' | 'icon'): NormalizedQuery {
  const allTokens = dedupe(replacePhrases(foldTokens(raw)));
  const meaningful = profile === 'icon'
    ? allTokens.filter((tok) => tok.length >= 2)
    : allTokens.filter((tok) => tok.length >= 2 && !STOPWORDS.has(tok));
  return { allTokens, meaningful };
}

/** Real tokens first (longest first, ≤2 slots); a canonical alias only fills a
 * leftover slot.tokenIndex keeps the token each variant belongs to (coverage). */
function buildPrimaryVariants(tokens: string[]): Variant[] {
  const order = tokens.map((_, i) => i).sort((a, b) => tokens[b].length - tokens[a].length);
  const variants: Variant[] = order.slice(0, MAX_PRIMARY_VARIANTS).map((i) => ({
    term: tokens[i],
    tokenIndex: i,
    kind: 'real' as VariantKind,
  }));
  if (variants.length < MAX_PRIMARY_VARIANTS) {
    for (const i of order) {
      const canonical = QUERY_ALIASES[tokens[i]];
      if (canonical && !variants.some((v) => v.term === canonical)) {
        variants.push({ term: canonical, tokenIndex: i, kind: 'alias' });
        if (variants.length >= MAX_PRIMARY_VARIANTS) break;
      }
    }
  }
  return variants;
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => i);
  for (let j = 1; j <= b.length; j++) {
    let prev = dp[0];
    dp[0] = j;
    for (let i = 1; i <= a.length; i++) {
      const tmp = dp[i];
      dp[i] = Math.min(dp[i] + 1, dp[i - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[a.length];
}

/** Prune (|len diff| ≤ 2 + same first letter) -> cap 200 by (|len diff|, stable
 * ID) -> Levenshtein ≤ 2, tie-break (distance, stable ID). Returns the best
 * candidate id (head-word for TEXT, localId for ICON) or null. */
function typoBest<T extends { id: string; stable: string }>(token: string, candidates: T[]): T | null {
  const pruned = candidates
    .filter((c) => Math.abs(c.id.length - token.length) <= TYPO_MAX_DIST && c.id[0] === token[0])
    .sort((a, b) => Math.abs(a.id.length - token.length) - Math.abs(b.id.length - token.length) || a.stable.localeCompare(b.stable))
    .slice(0, TYPO_CANDIDATE_CAP);
  let best: (T & { dist: number }) | null = null;
  for (const cand of pruned) {
    const dist = levenshtein(token, cand.id);
    if (dist > TYPO_MAX_DIST) continue;
    if (!best || dist < best.dist || (dist === best.dist && cand.stable < best.stable)) {
      best = { ...cand, dist };
    }
  }
  return best;
}

export function initSearch(data: SearchItem[]): number {
  const start = performance.now();

  allItems = data;
  for (const type of ALL_TYPES) {
    typeIndexes[type] = new Index({
      encode: encodeAscii,
      tokenize: 'forward',
      resolution: 9,
    });
  }

  textExactMap = { emoji: new Map(), symbol: new Map(), kaomoji: new Map() };
  nameExactMap = { emoji: new Map(), symbol: new Map(), kaomoji: new Map() };
  for (const type of ALL_TYPES) typeCounts[type] = 0;

  for (let i = 0; i < data.length; i++) {
    const item = data[i];
    const type = itemTypeOf(item.y);
    if (!type) continue;

    const content = `${item.g} ${item.n} ${item.s ?? ''}`;
    typeIndexes[type]!.add(i, content);
    typeCounts[type]++;

    const textNorm = normalizeExact(item.t);
    if (textNorm && !textExactMap[type].has(textNorm)) textExactMap[type].set(textNorm, i);

    // First item per (type, exact name): kaomoji theme names repeat hundreds
    // of times (e.g. 301x 'bear') — boosting all would flood L1. Per-type
    // keeps the scoped exact hit alive instead of a global first-match.
    const nameNorm = normalizeName(item.n);
    if (nameNorm && !nameExactMap[type].has(nameNorm)) nameExactMap[type].set(nameNorm, i);
  }

  return performance.now() - start;
}

export function search(query: string, options: SearchOptions = {}): SearchItem[] {
  if (allItems.length === 0) return [];

  const rawQuery = query.trim();
  if (!rawQuery) return [];

  const limit = options.limit ?? DEFAULT_LIMIT;
  const hits = new Map<number, Hit>();

  // L0: exact glyph paste — O(1), before any token filtering/early return.
  // Scoped to the requested type when one is given, else first-per-type.
  const exactTextNorm = normalizeExact(rawQuery);
  const exactTypes: ItemType[] = options.type ? [options.type] : ALL_TYPES;
  for (const t of exactTypes) {
    const exactId = textExactMap[t].get(exactTextNorm);
    if (exactId !== undefined) mergeHit(hits, exactId, 0, -1, 0);
  }

  const { allTokens, meaningful } = normalizeQuery(rawQuery, 'text');

  // L1: exact name (folded, phrase-replaced; single token included). Runs
  // before filtering so a 1-char / stopword query can still exact-match.
  const forms = new Set<string>();
  if (meaningful.length > 0) forms.add(meaningful.join(' '));
  if (allTokens.length > 0) forms.add(allTokens.join(' '));
  for (const form of forms) {
    for (const t of exactTypes) {
      const id = nameExactMap[t].get(form);
      if (id !== undefined) mergeHit(hits, id, 1, -1, 0);
    }
  }

  // No meaningful token (1-char non-exact, stopword-only, CJK): exact only.
  if (meaningful.length === 0) return rankTextHits(hits, meaningful.length, limit);

  const activeTypes: ItemType[] = options.type ? [options.type] : ALL_TYPES;
  runTextLookups(activeTypes, buildPrimaryVariants(meaningful), hits);

  // Typo-light (L4): exactly 1 token ≥5 chars and <3 in-scope recall hits.
  if (
    meaningful.length === 1 &&
    meaningful[0].length >= TYPO_MIN_LEN &&
    hits.size < RECALL_THRESHOLD
  ) {
    const head = typoBest(
      meaningful[0],
      HEAD_WORDS.map((w) => ({ id: w, stable: w }))
    )?.id;
    if (head) {
      const term = QUERY_ALIASES[head] ?? head;
      runTextLookups(activeTypes, [{ term, tokenIndex: 0, kind: 'typo' }], hits);
    }
  }

  return rankTextHits(hits, meaningful.length, limit);
}

function runTextLookups(types: ItemType[], variants: Variant[], hits: Map<number, Hit>): void {
  for (const type of types) {
    const idx = typeIndexes[type];
    if (!idx) continue;
    for (const variant of variants) {
      lookupCounter++;
      let raw: unknown;
      try {
        // Collect every hit (fetch = doc count); cutting happens after sort.
        raw = idx.search(variant.term, typeCounts[type] || FETCH_LIMIT_FALLBACK);
      } catch {
        continue;
      }
      if (!Array.isArray(raw)) continue;
      const layer = LAYER_OF[variant.kind];
      for (let rank = 0; rank < raw.length; rank++) {
        const entry = raw[rank];
        const id = typeof entry === 'number' ? entry : (entry as { id: number }).id;
        if (typeof id !== 'number') continue;
        mergeHit(hits, id, layer, variant.tokenIndex, rank);
      }
    }
  }
}

function rankTextHits(hits: Map<number, Hit>, totalTokens: number, limit: number): SearchItem[] {
  return Array.from(hits.entries())
    .map(([id, hit]) => ({ item: allItems[id], id, hit, coverage: coverageOf(hit, totalTokens) }))
    .filter((x) => Boolean(x.item))
    .sort((a, b) => {
      if (a.hit.layer !== b.hit.layer) return a.hit.layer - b.hit.layer;
      if (a.coverage !== b.coverage) return b.coverage - a.coverage;
      if (a.hit.rank !== b.hit.rank) return a.hit.rank - b.hit.rank;
      const qa = qualityScore(a.item);
      const qb = qualityScore(b.item);
      if (qa !== qb) return qb - qa;
      const byName = a.item.n.localeCompare(b.item.n);
      if (byName !== 0) return byName;
      return a.id - b.id;
    })
    .slice(0, limit)
    .map((x) => x.item);
}

export function getItemCount(): number {
  return allItems.length;
}

export function qualityScore(item: SearchItem): number {
  let score = 100;
  if (item.c === 'uncategorized' || item.c === 'misc') score -= 30;
  if (item.y === 'kaomoji') {
    score -= Math.max(0, item.t.length - 24) * 0.8;
    if (/[A-Za-z]{3,}/.test(item.t)) score -= 50;
  }
  if (item.y === 'emoji' && /[\u{1F3FB}-\u{1F3FF}]/u.test(item.t)) score -= 60;
  return score;
}

/** Total FlexSearch lookups performed since init (for the benchmark). */
export function getLookupCount(): number {
  return lookupCounter;
}

/** Reset the lookup counter (used by the benchmark between phases). */
export function resetLookupCount(): void {
  lookupCounter = 0;
}

function normalizeExact(text: string): string {
  return String(text).replace(/\s+/g, '').toLowerCase();
}

function normalizeName(text: string): string {
  return foldText(text).match(TOKEN_RE)?.join(' ') ?? '';
}

// ---- catalog (ICON profile) ----

interface CatalogEntryHit extends Hit {
  catalogId: string;
  localId: string;
}

function mergeCatalogHit(
  hits: Map<string, CatalogEntryHit>,
  catalogId: string,
  localId: string,
  layer: number,
  tokenIndex: number,
  rank: number
): void {
  const key = `${catalogId}/${localId}`;
  const existing = hits.get(key);
  if (!existing) {
    hits.set(key, { catalogId, localId, layer, covered: new Set([tokenIndex]), rank });
    return;
  }
  existing.covered.add(tokenIndex);
  if (layer < existing.layer) {
    existing.layer = layer;
    existing.rank = rank;
  } else if (layer === existing.layer && rank < existing.rank) {
    existing.rank = rank;
  }
}

const CSS_FAMILY_RE = /font-family\s*:\s*['"]?([^'"();,]+)|[?&]family=([^&'"()\s:;]+)/;

/** Exact localId candidates: stable-ID paste (scoped), CSS paste, phrase/multi-
 * word forms with -/_ swaps, and single-token exact. Runs before token
 * filtering so 1-char exact localIds also work. */
function buildExactCandidates(
  raw: string,
  allTokens: string[],
  meaningful: string[],
  catalogIds: string[]
): Array<{ candidate: string; scope: string | null }> {
  const candidates = new Map<string, string | null>();
  const addForms = (base: string, scope: string | null): void => {
    const b = base.trim().toLowerCase();
    if (!b) return;
    for (const form of [b, b.replace(/-/g, '_'), b.replace(/_/g, '-')]) {
      if (!candidates.has(form)) candidates.set(form, scope);
    }
  };
  const folded = foldText(raw);
  const css = CSS_FAMILY_RE.exec(folded);
  if (css) addForms(css[1] ?? css[2] ?? '', null);
  const slash = folded.indexOf('/');
  if (slash > 0) {
    const prefix = folded.slice(0, slash);
    const scope = catalogIds.includes(prefix) ? prefix : null;
    addForms(folded.slice(slash + 1), scope);
  }
  if (meaningful.length > 0) {
    addForms(meaningful.join('-'), null);
    addForms(meaningful.join('_'), null);
  }
  if (allTokens.length > 0) {
    addForms(allTokens.join('-'), null);
    addForms(allTokens.join('_'), null);
  }
  return [...candidates.entries()].map(([candidate, scope]) => ({ candidate, scope }));
}

export function searchCatalogs(query: string, catalogIds: string[], limit = 120): CatalogHit[] {
  const raw = query.trim();
  if (!raw || catalogIds.length === 0) return [];

  const { allTokens, meaningful } = normalizeQuery(raw, 'icon');
  const hits = new Map<string, CatalogEntryHit>();

  // Exact — before any token early-return. Scoped stable-id in its own
  // catalog is L0; plain exact localId/name is L1 (rank 1 in a wrong-scope
  // catalog for a scoped candidate).
  const exactCandidates = buildExactCandidates(raw, allTokens, meaningful, catalogIds);
  for (const catalogId of catalogIds) {
    const names = catalogNames.get(catalogId);
    if (!names) continue;
    const exactNames = catalogExactNames.get(catalogId);
    for (const { candidate, scope } of exactCandidates) {
      const layer = scope !== null && scope === catalogId ? 0 : 1;
      const rank = scope !== null && scope !== catalogId ? 1 : 0;
      if (names.has(candidate)) {
        mergeCatalogHit(hits, catalogId, candidate, layer, -1, rank);
      }
      for (const localId of exactNames?.get(candidate) ?? []) {
        mergeCatalogHit(hits, catalogId, localId, layer, -1, rank);
      }
    }
  }

  if (meaningful.length === 0) return finishCatalogHits(hits, meaningful.length, limit);

  // L2 real tokens / L3 alias variants (≤2 slots, real first).
  const variants = buildPrimaryVariants(meaningful);
  for (const catalogId of catalogIds) {
    const idx = catalogIndexes.get(catalogId);
    if (!idx) continue;
    runCatalogLookups(idx, catalogId, variants, hits);
  }

  // Typo-light (L4): 1 token ≥5, in-scope recall <3. Pool = localIds of the
  // requested catalogs; best localId gets an explicit hit + piece lookups.
  if (
    meaningful.length === 1 &&
    meaningful[0].length >= TYPO_MIN_LEN &&
    hits.size < RECALL_THRESHOLD
  ) {
    const token = meaningful[0];
    const pool: Array<{ id: string; stable: string; catalogId: string }> = [];
    for (const catalogId of catalogIds) {
      for (const localId of catalogNames.get(catalogId)?.keys() ?? []) {
        pool.push({ id: localId, stable: `${catalogId}/${localId}`, catalogId });
      }
    }
    const winner = typoBest(token, pool);
    if (winner) {
      mergeCatalogHit(hits, winner.catalogId, winner.id, 4, 0, 0);
      const pieces = winner.id.split(/[-_]+/).filter(Boolean);
      const pieceVariants: Variant[] = pieces.map((term) => ({ term, tokenIndex: 0, kind: 'typo' }));
      for (const catalogId of catalogIds) {
        const idx = catalogIndexes.get(catalogId);
        if (idx) runCatalogLookups(idx, catalogId, pieceVariants, hits);
      }
    }
  }

  return finishCatalogHits(hits, meaningful.length, limit);
}

function runCatalogLookups(
  idx: Index,
  catalogId: string,
  variants: Variant[],
  hits: Map<string, CatalogEntryHit>
): void {
  for (const variant of variants) {
    lookupCounter++;
    let rawIds: unknown;
    try {
      rawIds = idx.search(variant.term, catalogCounts.get(catalogId) || FETCH_LIMIT_FALLBACK);
    } catch {
      continue;
    }
    if (!Array.isArray(rawIds)) continue;
    const layer = LAYER_OF[variant.kind];
    for (let rank = 0; rank < rawIds.length; rank++) {
      const entry = rawIds[rank];
      const localId = typeof entry === 'object' && entry !== null
        ? String((entry as { id: unknown }).id)
        : String(entry);
      mergeCatalogHit(hits, catalogId, localId, layer, variant.tokenIndex, rank);
    }
  }
}

function finishCatalogHits(hits: Map<string, CatalogEntryHit>, totalTokens: number, limit: number): CatalogHit[] {
  return Array.from(hits.values())
    .map((hit) => ({ ...hit, coverage: coverageOf(hit, totalTokens) }))
    .sort((a, b) => {
      if (a.layer !== b.layer) return a.layer - b.layer;
      if (a.coverage !== b.coverage) return b.coverage - a.coverage;
      if (a.rank !== b.rank) return a.rank - b.rank;
      const byCatalog = a.catalogId.localeCompare(b.catalogId);
      if (byCatalog !== 0) return byCatalog;
      return a.localId.localeCompare(b.localId);
    })
    .slice(0, limit)
    .map((hit) => ({ catalogId: hit.catalogId, localId: hit.localId, score: hit.layer }));
}
