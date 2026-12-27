# PDF-Toolkit

A high-performance, local-first desktop PDF workstation built with **Tauri v2**, **React 19**, **TypeScript**, **Tailwind CSS v4**, **PDF.js**, **pdf-lib**, and a **Rust (`lopdf`)** processing engine.

## Stack

- **Desktop Shell**: Tauri v2 (EdgeWebView2 on Windows, native Rust backend)
- **Frontend**: Vite 6, React 19, TypeScript (strict), Tailwind CSS v4, Zustand, Lucide Icons
- **Rendering & Client PDF**: `pdfjs-dist` (local bundled worker, zero CDN), `pdf-lib`, `@pdf-lib/fontkit`, lazy `tesseract.js`
- **Rust PDF Engine**: `lopdf`, `image`, `flate2`, `rayon`, `serde`

## Development

```powershell
pnpm install
pnpm dev          # Frontend dev server (with browser pdf-lib fallbacks)
pnpm tauri dev    # Full Tauri v2 desktop app
```

## Verification

```powershell
pnpm typecheck
pnpm test
pnpm build
Push-Location src-tauri; cargo check; Pop-Location
```

## Project Layout

```text
src/
  types/pdf.ts          # Shared frontend contracts & domain types
  lib/tauri-bridge.ts   # Unified Tauri v2 / browser fallback bridge
  lib/samplePdf.ts      # Sample & stress-test PDF generators (pdf-lib)
  store/                # Zustand store with modular slices
  styles/               # Design tokens (light / dark / sepia) & base CSS
  i18n/                 # zh-CN / en-US localization dictionaries
  __tests__/            # Vitest smoke & unit tests
src-tauri/
  src/commands.rs       # Tauri IPC command handlers
  src/pdf/              # Modular Rust PDF processing engine
```
