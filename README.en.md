<div align="center">
  <img src="docs/assets/logo.svg" alt="PDF-Toolkit Logo" width="112" height="112" />
  <h1>PDF-Toolkit</h1>
  <p><strong>A high-performance, local-first desktop PDF workstation</strong></p>
  <p>Built with Tauri v2 · React 19 · TypeScript · Tailwind CSS v4 · PDF.js · pdf-lib · Rust (<code>lopdf</code>)</p>
  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" /></a>
    <img src="https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Rust-lopdf%200.34-DEA584?logo=rust&logoColor=black" alt="Rust" />
  </p>
  <p>
    <a href="README.md">简体中文</a> | <strong>English</strong>
  </p>
</div>

---

## Overview

**PDF-Toolkit** is a local-first desktop PDF workstation bringing together reading, annotations, signatures, calibrated measurements, direct content editing, AcroForm forms, page organization, merge/stitch/split studios, compression, encryption, redaction, format conversion, OCR, and document comparison in one unified app.

All core parsing, rendering, page manipulation, optimization, security, and local Word conversion execute directly on your machine—zero cloud uploads, zero accounts, and zero telemetry.

## Screenshots

| Home & Quick Tools | Reader (Dark Theme) |
| :---: | :---: |
| ![Home & Quick Tools](docs/screenshots/home.png) | ![Reader Dark Theme](docs/screenshots/reader-dark.png) |

<p align="center">
  <img src="docs/screenshots/organize.png" alt="Page Organizer Studio" width="820" /><br />
  <sub>Page Organizer Studio: drag-and-drop reordering, multi-select actions, CropBox editor, Merge/Stitch &amp; Split studios</sub>
</p>

## Key Features

- **Reading & Navigation**: Virtualized HiDPI viewport with WebWorker rendering, LRU cache, PerfHud, continuous/single/two-page/cover layouts, Light/Dark/Sepia themes, incremental regex/case-sensitive search, selectable text layer, outline/bookmarks/thumbnails/attachments, multi-tab workspace, presentation mode, and `Ctrl+K` command palette.
- **Annotations, Signatures & Measurement**: Text markup, ink, shapes, arrows, callouts, sticky notes, free text, stamps, persistent signature library (draw/type/image), calibrated distance/perimeter/area tools with snapping, and JSON/Markdown export.
- **Direct Edit & AcroForm**: Text editing, image insertion, hyperlinks, interactive form filling, visual form designer, and JSON import/export.
- **Page Organizer, Merge & Split**: Reorder, reverse, rotate, delete, duplicate, extract, insert blank/external pages, CropBox editor, sequential/interleaved merge, vector vertical/horizontal/N-up stitching, and custom/every-N/odd-even/single split modes.
- **Security, Optimization & Compliance**: Rust-powered stream compression & image downsampling, encryption/permissions/decryption, metadata editor, sanitizer, watermarks, headers/footers, Bates numbering, and permanent redaction with reports.
- **Conversion, OCR & Diff**: PDF-to-images (folder export & vertical long-image stitching), images-to-PDF, local Word-to-PDF (`.docx`/`.doc`/`.rtf`/`.odt` via Microsoft Word, WPS, or LibreOffice), text/Markdown extraction, WebWorker OCR via `tesseract.js` (downloads language data from CDN on first use), and visual/text document diffing.

## Development

```powershell
git clone https://github.com/sysfox-dev/PDF-ToolKit.git
cd PDF-ToolKit
pnpm install
pnpm dev          # Frontend dev server (browser pdf-lib fallback)
pnpm tauri dev    # Full Tauri v2 desktop app (native Rust engine)
```

## Verification & Build

```powershell
pnpm typecheck
pnpm test
pnpm build
Push-Location src-tauri; cargo check; Pop-Location
pnpm tauri build
```

## Project Layout

```text
docs/
  assets/logo.svg       # Vector app logo (+ logo.png preview)
  screenshots/          # Curated UI screenshots
src/
  types/pdf.ts          # Shared frontend contracts & domain types
  lib/                  # pdfjs setup, Tauri/browser fallback bridge, sample generators
  engine/               # Renderer, LRU cache, search engine & serializer
  store/                # Zustand store with modular slices
  components/           # shell, viewer, annotations, editor, organizer, tools
  styles/tokens.css     # Design tokens (light / dark / sepia) & base CSS
  i18n/                 # zh-CN / en-US localization dictionaries
  __tests__/            # Vitest smoke & unit tests
src-tauri/
  tauri.conf.json       # Window, CSP & bundle config
  capabilities/         # Dialog & filesystem capabilities
  src/commands.rs       # Tauri IPC command handlers
  src/pdf/              # Modular Rust PDF engine (inspect, pages, optimize, security, watermark, redact, convert, word, diff)
```

## License

Licensed under the [MIT License](LICENSE).

```text
MIT License

Copyright (c) 2026 Teror Fox

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
