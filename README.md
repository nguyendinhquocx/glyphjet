<div align="center">

# GlyphJet

Emoji, symbols, kaomoji, SVG icons, a timer, a PDF reader, and a code/Markdown reader — in one small floating popup for Windows.

[![CI](https://github.com/nguyendinhquocx/glyphjet/actions/workflows/ci.yml/badge.svg)](https://github.com/nguyendinhquocx/glyphjet/actions/workflows/ci.yml)
[![Version](https://img.shields.io/badge/version-0.4.0-2ea44f.svg)](https://github.com/nguyendinhquocx/glyphjet/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform: Windows 11](https://img.shields.io/badge/Platform-Windows%2011-0078D4.svg)](https://github.com/nguyendinhquocx/glyphjet/releases)
[![Built with Tauri](https://img.shields.io/badge/Built%20with-Tauri%20v2-FFC131.svg)](https://v2.tauri.app)

</div>

Press `Alt+;` anywhere, find what you need, copy it, and get back to work. **23,868 items** — 14,870 glyphs and 8,998 SVG icons — bundled locally. No network, no account, no telemetry.

<p align="center">
  <img src="docs/screenshots/release-0.4.0/demo-five-views.gif" width="640" alt="GlyphJet demo: Code view with a Mermaid diagram, PDF reader, Timer, Icons search for robot, and Glyphs search for trai tim" />
</p>

## Features

- **One popup, five views** — `Code | PDF | Timer | Icons | Glyphs`, switched with `Ctrl+1/2/3/4/5` or by clicking. `Alt+;` toggles the popup from anywhere.
- **PDF reader** — open a file with the `Mở file` button or drag-and-drop a `.pdf` onto the popup from any view. Continuous scrolling with a fit-width default; zoom with `Ctrl+wheel` or the `−` / `Fit` / `+` buttons; `←/→` jump pages. Text is selectable and copyable natively. Progress — page, scroll position, and zoom — is remembered per file for the last 12 files, across restarts. PDFs are read locally; nothing is uploaded.
- **Code reader** — open a local code/Markdown file by typing or pasting a path (multiline paths are re-joined on `Enter`; ambiguous matches fail loudly instead of opening the wrong file). Markdown renders with image previews and Mermaid diagrams (rendered locally, no network); YAML frontmatter is hidden in preview. Source files are read-only — edits happen in a separate draft (Nháp) that supports pasting screenshots, and `Lưu + copy path` saves a **new** `.md` file and copies its absolute path. `Ctrl+O` file picker, `Ctrl+F` focus path, `Ctrl+P` draft, `Ctrl+E` preview toggle, `Ctrl+S` save.
- **Search that understands Vietnamese** — the same algorithm as [icon.quoc.app](https://icon.quoc.app): diacritics optional (`hình tròn` = `hinh tron`), phrase map (`trai tim` → heart, `mui ten` → arrow), typo tolerance (`haert` → heart), English synonyms, and exact matching when you paste a symbol like `→`.
- **Glyphs** — 1,895 emoji, 3,091 Unicode symbols, and 9,884 kaomoji. Browse by category with `Prev / Page x/y / Next` in the header, or search across all three at once.
- **Icons** — 8,998 SVG icons: Tabler (5,093, outline + filled) and Material Symbols outlined (3,905), filterable by source. Click or press `Enter` to copy SVG code to the clipboard; Tabler outline copies at stroke-width 1, 32 px. Press `i` on an icon for its modal — variant switcher plus stroke/size sliders where the variant supports them.
- **Timer** — opens in front by default (“Open in Timer” is on). `Space` runs/pauses, `Delete` resets, capped at 24 hours. The timer keeps counting while the popup is hidden; the elapsed time shows on its tab. Timer state lives in memory — quitting the app resets it.
- **Copy only** — glyphs and icons land on the clipboard as text/SVG code. GlyphJet never pastes into other apps and never downloads files.
- **Tray + autostart** — a tray icon opens the popup, toggles “Launch on startup”, and quits. The hotkey defaults to `Alt+;` because Windows reserves `Win+;`/`Win+.` for its own emoji panel.

## Screenshots

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/release-0.4.0/code-view.png" alt="Code view: Markdown preview with a fenced code block and a Mermaid flowchart rendered full-width" />
      <br />
      <sub><b>Code</b> — local Markdown/code reader with rendered preview, Mermaid diagrams, and a RAM draft that saves a new file.</sub>
    </td>
    <td width="50%">
      <img src="docs/screenshots/release-0.4.0/pdf-view.png" alt="PDF view: a two-page document rendered in the popup with continuous scrolling" />
      <br />
      <sub><b>PDF</b> — continuous reader, per-file progress remembered across restarts.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/release-0.2.0/icons-search-robot.png" alt="Icons view: search results for “robot” with source filters" />
      <br />
      <sub><b>Icons</b> — search across Tabler + Material, filter by source.</sub>
    </td>
    <td width="50%">
      <img src="docs/screenshots/release-0.2.0/icon-modal-tabler.png" alt="Icon modal for tabler/robot with Stroke and Size sliders and a Copy SVG button" />
      <br />
      <sub><b>Icon modal</b> — adjust variant, stroke, and size before copying SVG.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/release-0.2.0/timer-running.png" alt="Timer view running at 00:04.82 with a Pause button" />
      <br />
      <sub><b>Timer</b> — big digits, <code>Space</code> to run/pause, <code>Delete</code> to reset.</sub>
    </td>
    <td width="50%">
      <img src="docs/screenshots/release-0.2.0/glyphs-browse.png" alt="Glyphs browse view: kaomoji category with Prev, Page 1/10, Next in the header" />
      <br />
      <sub><b>Glyphs browse</b> — categories with header pagination (Prev / Page / Next).</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <img src="docs/screenshots/release-0.2.0/hero-glyphs-search.png" width="480" alt="Glyphs search: typing “trai tim” returns heart emoji and symbols" />
      <br />
      <sub><b>Vietnamese search</b> — <code>trai tim</code> (no diacritics needed) finds hearts across Emoji and Symbols.</sub>
    </td>
  </tr>
</table>

## Install

Download the MSI or NSIS installer for Windows 11 (64-bit) from the **[Releases](https://github.com/nguyendinhquocx/glyphjet/releases)** page and run it. WebView2 is preinstalled on Windows 11.

After installing, press `Alt+;` — the popup opens on the Timer (first press of `Space` starts it). Start typing any letter to jump straight into the picker you used last (Glyphs or Icons); switch views any time with `Ctrl+1/2/3/4/5` (`Code`, `PDF`, `Timer`, `Icons`, `Glyphs`), or drop a PDF file onto the popup to open it in the PDF view.

## Keyboard shortcuts

| Action | Shortcut |
|---|---|
| Toggle popup | `Alt+;` (default) |
| Switch view | `Ctrl+1` Code · `Ctrl+2` PDF · `Ctrl+3` Timer · `Ctrl+4` Icons · `Ctrl+5` Glyphs |
| Code: open file | Type/paste a path + `Enter`, `Ctrl+O` picker, `Ctrl+F` focus path |
| Code: draft | `Ctrl+P` draft · `Ctrl+E` Xem/Viết · `Ctrl+S` save + copy path |
| Run / pause / resume timer | `Space` (in Timer) |
| Reset timer | `Delete` (in Timer) |
| Copy focused item | Click, or `Enter` — in a search box, `Enter` copies the first result |
| Icon copy options | `i` on a focused icon cell opens the modal |
| Move / change page | Arrow keys, `Page Up` / `Page Down` |
| PDF: previous / next page | `←` / `→` (in the PDF view) |
| PDF: scroll | `↑` / `↓`, `Space`, `Page Up` / `Page Down`, `Home` / `End` |
| PDF: zoom | `Ctrl+wheel`, or the `−` / `Fit` / `+` buttons |
| Close | `Esc`: closes the icon modal; in Timer with “Open in Timer” on, hides the popup, with it off, returns to the last picker; in a picker or the PDF view, hides the popup |

## Build from source

### Requirements

- **Windows 11** (64-bit), with **WebView2 Runtime**
- **Node.js** 20+ and **pnpm**
- **Rust** stable, with **MSVC Build Tools**
- **Python 3.13** (`py -3.13` on Windows) for the data sync scripts

### Steps

```bash
git clone https://github.com/nguyendinhquocx/glyphjet.git
cd glyphjet
pnpm install
```

Glyph and icon data come from a local checkout of the [icon.quoc.app](https://icon.quoc.app) web project. The two sync scripts read `GLYPHJET_WEB_DATA` differently — `sync_data.py` expects the `data.json` **file**, `sync_icons.py` expects the checkout **root** (its `public/` or `catalogs/` folder also works). Set it per command, e.g. in PowerShell:

```powershell
$env:GLYPHJET_WEB_DATA = "D:\path\to\icon\public\data.json"
pnpm sync:data
pnpm build:taxonomy    # refresh taxonomy.json from the synced data

$env:GLYPHJET_WEB_DATA = "D:\path\to\icon"
pnpm sync:icons        # generate the icon index + assets (before any build)
pnpm test
pnpm tauri dev         # develop
pnpm tauri build       # installer → src-tauri/target/release/bundle/{msi,nsis}/
```

Notes:

- Run `pnpm sync:icons` **before** `pnpm tauri build`. Its output (`public/icons/`) is generated locally and gitignored — never committed. `pnpm test` and `pnpm build` pass without it, but the Icons view then has no catalog to load.
- `pnpm sync:data` then `pnpm build:taxonomy` are only needed when the glyph catalog changes; the synced `src/data.json` in this repo is already current.

### Repository layout

```
src/          TypeScript frontend (vanilla, no framework) — views, search, keyboard
src-tauri/    Rust shell — hotkey, window, clipboard, tray, settings
public/pdfjs/ Wasm codecs for scanned PDFs (JBIG2, OpenJPEG, QCMS) + licenses
scripts/      sync_data.py, sync_icons.py, build_taxonomy.py, bench-search.mjs
tests/        search + taxonomy regression (Vitest)
```

The Rust shell owns the global hotkey, spotlight window, clipboard, tray, and settings persistence; the frontend renders the Code reader, PDF reader, Timer, Icons, and Glyphs in WebView2. The Code view lazy-loads markdown-it and Mermaid (pinned, strict security level, sanitized SVG shown as a blob image — the CSP never allows remote images), and validates wrapped clipboard paths through a narrow Rust command before opening anything. The PDF view lazy-loads [pdf.js](https://github.com/mozilla/pdf.js) on first use and keeps the document bytes in Rust memory. Glyph search is a FlexSearch index with Vietnamese phrase folding, a bounded synonym map, and an exact-glyph fast path — built at startup and queried per keystroke. The Icons index loads lazily on first entering the Icons view, so cold start stays fast.

## Data and credits

- **Emoji** — Unicode CLDR short names and categories.
- **Symbols** — Unicode blocks (arrows, math, currency, geometric, dingbats, box-drawing, …).
- **Kaomoji** — curated from community kaomoji collections, grouped into thematic categories.
- **Search taxonomy** — shared with the [icon.quoc.app](https://icon.quoc.app) web project; the algorithm and `data.json` stay in sync across both.
- **Icons** — [Tabler Icons](https://github.com/tabler/tabler-icons) 3.44.0 (MIT; outline and filled) and [Material Symbols](https://www.npmjs.com/package/@material-symbols/svg-400) 0.47.1 outlined (Apache-2.0). Only the variants above ship in the app; assets are generated at build time by `pnpm sync:icons`, not vendored in this repo.
- **PDF** — [pdf.js](https://github.com/mozilla/pdf.js) 6.5.438 (Apache-2.0), lazy-loaded only when the PDF view first opens. Its wasm codecs (JBIG2 — BSD-3-Clause/PDFium, OpenJPEG — BSD-2-Clause, QCMS — MIT) ship under `public/pdfjs/wasm/` together with their license files.

## Contributing

Issues and pull requests are welcome. For non-trivial changes, please open an issue first to discuss what you would like to change.

## License

[MIT](LICENSE) © Quoc Nguyen
