// Mermaid is a separate, lazy chunk: ordinary Markdown and other views do not
// load it. Diagram text is untrusted; never mount the returned SVG as HTML.
import DOMPurify from "dompurify";

const MAX_SOURCE_CHARS = 8_000;
const MAX_SOURCE_LINES = 250;
const MAX_QUEUED_RENDERS = 4;
let pendingRenders = 0;
let nextId = 0;
let renderQueue: Promise<unknown> = Promise.resolve();
let mermaidPromise: Promise<typeof import("mermaid")["default"]> | null = null;

function getMermaid(): Promise<typeof import("mermaid")["default"]> {
  mermaidPromise ??= import("mermaid").then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      maxTextSize: MAX_SOURCE_CHARS,
      maxEdges: 200,
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      secure: ["secure", "securityLevel", "startOnLoad", "maxTextSize", "maxEdges", "suppressErrorRendering", "htmlLabels", "flowchart", "themeCSS", "themeVariables", "fontFamily", "dompurifyConfig"],
    });
    return mermaid;
  });
  return mermaidPromise;
}

function hasExternalCssUrl(value: string): boolean {
  return Array.from(value.matchAll(/url\s*\(([^)]*)\)/gi)).some((match) => {
    const target = match[1].trim().replace(/^["']|["']$/g, "").trim();
    return !target.startsWith("#");
  });
}

/** Defense in depth: callers display this only as an SVG blob <img>, never HTML. */
export function sanitizeMermaidSvg(svg: string): string {
  const clean = DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ["script", "foreignObject", "image", "iframe", "object", "embed", "a"],
  });
  const document = new DOMParser().parseFromString(clean, "image/svg+xml");
  const root = document.documentElement;
  if (root.localName !== "svg" || document.querySelector("parsererror")) throw new Error("invalid_svg");
  for (const element of [root, ...Array.from(root.querySelectorAll("*"))]) {
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.trim();
      if (name.startsWith("on") || ((name === "href" || name === "xlink:href") && !value.startsWith("#"))) {
        element.removeAttribute(attribute.name);
      }
      if (hasExternalCssUrl(value)) element.removeAttribute(attribute.name);
    }
    if (element.localName === "style") {
      const css = element.textContent ?? "";
      if (/@import|@font-face/i.test(css) || hasExternalCssUrl(css)) throw new Error("unsafe_svg_style");
    }
  }
  return new XMLSerializer().serializeToString(root);
}

/** Serialize renders because Mermaid maintains shared global configuration. */
export function renderMermaidSvg(source: string): Promise<string> {
  if (pendingRenders >= MAX_QUEUED_RENDERS) return Promise.reject(new Error("diagram_queue_full"));
  pendingRenders += 1;
  const run = async () => {
    if (!source.trim() || source.length > MAX_SOURCE_CHARS || source.split(/\r\n|\r|\n/).length > MAX_SOURCE_LINES) throw new Error("invalid_diagram_size");
    // Do not let file-supplied config/directives override host configuration.
    if (/^\s*---[ \t]*(?:\r\n|\r|\n|$)/.test(source) || /%%\s*\{/.test(source)) throw new Error("diagram_config_not_allowed");
    const mermaid = await getMermaid();
    // Mermaid removes an existing DOM element with this id: never accept an id
    // from document text or callers. Keep the generated namespace private.
    let id: string;
    do {
      id = `mmd-gj-${++nextId}`;
    } while (document.getElementById(id) || document.getElementById(`d${id}`) || document.getElementById(`i${id}`));
    const result = await mermaid.render(id, source);
    return sanitizeMermaidSvg(result.svg);
  };
  const result = renderQueue.then(run, run).finally(() => { pendingRenders -= 1; });
  renderQueue = result.then(() => undefined, () => undefined);
  return result;
}
