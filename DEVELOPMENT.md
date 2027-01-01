# Development

## Requirements

- Windows 11, 64-bit, with about 2 GB free.
- Node.js 22.12 or later with Corepack (included up to Node.js 24). Corepack supplies the pinned pnpm, so
  pnpm need not be installed. If `corepack` is missing, run `npm install -g corepack`.
- Internet access for the first install only.

No C++ compiler is needed: the SQLite module is fetched as a binary built for Electron. Compiling it yourself
needs Visual Studio Build Tools with the **Desktop development with C++** workload.

### The computer this was built on (23 December 2026)

| | |
| --- | --- |
| Windows | 11 Pro 23H2, build 22631 |
| Processor, graphics, memory | Intel Core i3-7020U, HD Graphics 620, 7.9 GB |
| Displays | 1366×768 main, 1360×768 external |
| Disk | 16 GB free of 109 GB at the start |
| Node.js, npm, Corepack | 24.12.0, 11.19.1, 0.34.5 |
| pnpm | Not installed; 12.30.1 through Corepack |
| Git | 2.55.0 |
| Rust, Cargo | 1.100.0 (not used) |
| Python | 3.14.2 (not used) |
| Visual Studio Build Tools | 2022 (17.14) installed, **without** the C++ tools or a Windows SDK |

The project folder was empty, so it was created from scratch.

## Set up

```powershell
corepack pnpm install
```
```powershell
corepack pnpm rebuild:native
```
```powershell
corepack pnpm verify:native
```

`verify:native` loads the module inside Electron and runs an FTS5 query. Stop here if it fails.

## Commands

All start with `corepack pnpm`.

| Command | Purpose |
| --- | --- |
| `dev` | Run with live reload |
| `build`, `start` | Build into `apps/desktop/out`, then run that build |
| `typecheck` | Strict TypeScript check of everything |
| `test` | Unit and integration tests, inside Electron's Node.js |
| `test:e2e` | Build, then drive the real application |
| `benchmark docs/benchmark.json` | Measure lookups and searches |
| `kjv:import --validate-only` | Check a dataset. Add `--file` for your own |
| `kjv:import --database <path>` | Import into a database. The default is the installed one; close the app first |
| `kjv:build` | Rebuild `kjv.json` from the archived source |
| `package:win` | Build the installer into `release` |

To run the end-to-end tests against the packaged program:

```powershell
$env:STUDIO_EXE = "$PWD\release\win-unpacked\Production Studio.exe"; corepack pnpm exec playwright test --trace off; Remove-Item Env:STUDIO_EXE
```

The tests open real windows, including one full screen on a second display. They use temporary data folders,
set through `PRODUCTION_STUDIO_DATA_DIR`, and replace the clipboard and file dialogs.

`tests/e2e/display.spec.ts` turns the second display off and on, so it runs only with `STUDIO_SWITCH_DISPLAYS=1`.
Camera tests use Chromium's test camera, never the real one. `phones.spec.ts` needs Microsoft Edge, which plays the phone.

## The Android app

`apps/android-camera` is a separate Gradle project. It needs JDK 21, Gradle 9.9 and the Android SDK (platform 36,
build tools 36.1.0). On this computer they are in `C:\Users\liuma\Android`.

```powershell
cd apps\android-camera; $env:ANDROID_HOME = "C:\Users\liuma\Android\Sdk"; C:\Users\liuma\Android\gradle-9.9.4\bin\gradle.bat :app:testDebugUnitTest :app:assembleDebug
```

The app is signed with this computer's debug key. An update must be built here, or the old app removed first.
Add `-Pemulator` for an x86_64 build.

## The native module

`better-sqlite3` must match Electron's ABI (148 for Electron 43), not that of the installed Node.js (137).
`rebuild:native` runs `@electron/rebuild`, and electron-builder repeats it when packaging. Plain `node` cannot
load the result, which is why tests and scripts run through `scripts/run-electron-node.mjs`.

Version 12.12.0 comes from the project's GitHub tag because it was not published to npm, and it is the first
with a build for Electron 43. From version 13 the module uses Node-API and one binary serves every runtime.
Move to 13 together with the next Electron upgrade.

## Your own Bible dataset

Use **Settings, Scripture, Import a dataset**, or `kjv:import`. Files must hold all 66 books with KJV verse
numbering, in one of two layouts:

```json
{ "translation": { "code": "KJV", "name": "…", "language": "en", "source": "…", "licence": "…", "version": "…" },
  "books": [{ "number": 1, "chapters": [{ "chapter": 1, "verses": [{ "verse": 1, "text": "…" }] }] }] }
```
```json
{ "translation": { "…": "…" }, "verses": [{ "book": "Genesis", "chapter": 1, "verse": 1, "text": "…" }] }
```
