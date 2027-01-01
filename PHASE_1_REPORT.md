# Phase 1 report

23 December 2026. All 16 acceptance criteria are met on this computer. The qualifications are under
[Limitations](#limitations).

## Test results

| Check | Result |
| --- | --- |
| Strict type check | No errors |
| Unit and integration tests | 197 passed, 0 failed |
| End-to-end tests against the packaged program | 22 passed, 0 failed, 66 seconds |
| KJV validation | 0 problems |

End-to-end tests drive the packaged `Production Studio.exe` in real windows. File dialogs and the clipboard are
replaced in those tests. Raw results: [end-to-end](docs/test-results/e2e.json),
[unit and integration](docs/test-results/unit-integration.json). To repeat them, see [DEVELOPMENT.md](DEVELOPMENT.md).

Testing found and fixed one fault worth naming: search results took keyboard focus from the search field while
the operator was still typing.

## Acceptance criteria

| # | Criterion | Evidence |
| --- | --- | --- |
| 1 | Starts on Windows 11 | Packaged program started on Windows 11 Pro build 22631 |
| 2 | Professional desktop interface | Main screens reviewed from [screenshots](docs/screenshots), in dark and light |
| 3 | Works without internet | `offline.spec.ts` completes the main workflow from first start with the network blocked |
| 4 | Local Bible database populated | First start imports it; `startup.spec.ts` |
| 5 | Complete, verified KJV | 66 books, 1,189 chapters, 31,102 verses. See below |
| 6 | Reference parsing | `parser.test.ts`, and `bible.spec.ts` in the program |
| 7 | Full-text search | `search-and-slides.test.ts`, `database.test.ts`, `bible.spec.ts` |
| 8 | Accurate results | Expected verses asserted for known phrases; index integrity checked after import |
| 9 | Presentations created and saved | `presentations.spec.ts` |
| 10 | Scripture slides | `presentations.spec.ts`; long passages paged in `output.spec.ts` |
| 11 | Separate output window | `output.spec.ts`, including full screen on the second display |
| 12 | Scripture projected | `output.spec.ts` |
| 13 | Output updates in real time | 2 ms median, 3 ms slowest, from command to changed page |
| 14 | Data persists after restart | `presentations.spec.ts` and `settings.spec.ts` close and reopen the program |
| 15 | Tests pass | Table above |
| 16 | Report | This document |

## Scripture data

The text is eBible.org's public domain `eng-kjv2006`. Its source, checksum and licence are in
[PROVENANCE.md](resources/bible/PROVENANCE.md).

- Every book, chapter and verse is present once and none is empty.
- All 31,102 verses match eBible.org's separate verse-per-line export of the same edition.
- An independent copy on GitHub has identical numbering. 59 verses differ in wording or spelling. I read about 45
  of them, all small variants such as *sin* and *sins*. The eBible.org text was kept.
  [Full list](resources/bible/cross-check.json).

## Performance

Intel Core i3-7020U, 7.9 GB memory. Times are inside the database process and exclude the trip to the window.

| Operation | Median | 95th percentile | Slowest |
| --- | --- | --- | --- |
| Reference lookup | 0.07 ms | 0.13 ms | 3.2 ms |
| Open a chapter | 0.07 ms | 0.15 ms | 0.9 ms |
| Phrase search | 1.9 ms | 4.3 ms | 7.9 ms |
| Keyword search | 0.8 ms | 2.1 ms | 7.0 ms |
| Search for "the", the worst case | 55 ms | 70 ms | 70 ms |
| Suggestions while typing | 0.9 ms | 2.3 ms | 4.5 ms |

Raw figures: [benchmark.json](docs/benchmark.json).

| Packaged program, one run each | Ready after | Private memory |
| --- | --- | --- |
| First start, with import | 6.9 s | 261 MB |
| Next start | 1.6 s | 206 MB |

## Native database module

`better-sqlite3` 12.12.0 loads and runs an FTS5 query inside Electron 43 (ABI 148). Plain Node.js refuses the same
file because it expects ABI 137, which confirms it is the Electron build. It is the project's published binary, not
one compiled here: this computer has no C++ compiler.

## Limitations

**Not tested**
- The installer was built but not run. The unpacked program inside it was tested.
- The network adapter was not switched off. Name lookups were blocked, traffic was sent to a dead proxy, and no
  outside connections were open when checked.
- The projector cable was not unplugged during use.
- Output timing measures when the page changes, not when light leaves the screen.
- Only this computer was used. The development command `dev` started, but its interface was not inspected.

**Behaviour to know about**
- The program is unsigned, so SmartScreen may warn on installation.
- Only the KJV is included. "Love is patient" is not KJV wording, so it finds no verse; the program points to
  1 Corinthians 13:4 instead. That help covers 12 well-known phrases.
- Backups contain presentations, favourites, collections, history and settings, but not custom themes. Copy
  `%APPDATA%\ProductionStudio\themes` separately.
- Database locations are shown in Settings but cannot be changed.
- Cameras, audio, streaming and the other later modules are labelled as planned and do nothing.
- In the United Kingdom, printing the KJV is subject to Crown letters patent.

**Maintenance**
- Electron 43 is the oldest supported major version. Move to a newer one, together with `better-sqlite3` 13, before
  support ends.

## Left on this computer

Outside the project folder: `%APPDATA%\ProductionStudio`, created by a trial start (Windows may keep this copy private to the Claude app), and download caches for pnpm,
Electron and electron-builder. No existing files were changed.
