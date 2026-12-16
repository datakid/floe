<p align="center"><img src="images/floe-logo.png" alt="Floe logo" width="96"></p>

<h1 align="center">Floe 1.2.1</h1>

Local data preparation for web and Tauri desktop. Based on [board-alpha12 at b76857e](https://github.com/datakid/floe/tree/b76857ed3acad0e310f552892db2dc11a0613f6f). GitHub's comparison showed three candidate commits and no main-only file diff. This is a source import of the app, engines, dependencies, CLI and test tools, not a mirror of Git history, upstream automation or documentation. See [upstream notes](docs/upstream.md) for prior behavior; their test results are not results for this revision.

<p align="center">
  <img src="images/screenshots/workspace.png" alt="Floe workspace with the sample project: queries, a data grid and the applied steps" width="49%">
  <img src="images/screenshots/import.png" alt="Floe import view with Open file, Folder, Paste data and Open project" width="49%">
</p>

## Entry points

- Serve the root over localhost HTTP and open `/index.html`. `/demo.html` starts the sample. For web distribution use Node 18+ and `npm run build`, then serve `dist/`, not the source repository. No public deployment for this revision.
- Desktop requires Rust and Tauri 2 system prerequisites. Use `npm --prefix desktop run setup`, then `npm --prefix desktop run dev` or `npm --prefix desktop run dev:polars`. Run `npm --prefix desktop run icons` to regenerate old icons. The shared UI is staged with `npm run build:desktop-frontend`.
- CLI: `node scripts/floe.mjs`.

## Changes

Shared warm-neutral workspace, four-tile SVG icon, illustrated import view, scrollable transformation groups with arrow controls, empty states and responsive tabs. Row controls validate whole numbers and explain offsets. The JS engine skips index allocations for contiguous filters and copies reversed, alternate and interior-range rows directly into output columns. Native Polars uses a prefix slice fast path and positional expressions rather than a temporary `__i` column in alternate and bottom removal. Python exports follow those row semantics. Offline installation requires the complete asset set and cleanup targets versioned Floe caches.

Projects retain Floe's existing step model and `.floe` format. Browser persistence uses IndexedDB, OPFS when supported, localStorage preferences and Cache Storage for app assets and shared files. Desktop uses the existing Tauri file and project commands. Files are processed locally. No storage migration or new server service.

## Release gates still pending

Static inspection only. Run `/tests.html` (includes 256 row masks and 624 block selections), `/tests-ui.html` in a clean browser profile with exposed GC, both frontend builds, `npm --prefix desktop run test:engine` for generated parity fixtures, and `node scripts/check-python-export.mjs` with Python Polars installed. Compare `/bench.html` against the base before making performance claims. Exercise offline upgrades, imports, cancellation, saving and reopening, preview vs full exports, keyboard/touch navigation and both desktop configurations on target systems. No native build or installer has been verified here.
