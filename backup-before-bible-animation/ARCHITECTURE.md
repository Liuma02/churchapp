# Architecture

## Processes

```
Operator window (React)  ──typed IPC──►  Main process  ──messages──►  Database process
                                             │                        bible.db, application.db
Output window (React)    ◄──frames───────────┘
```

- **Main** owns windows, the live output state, themes and file dialogs. It never runs SQL.
- **Database process** is an Electron utility process and the only code that opens the databases. If it dies it
  is restarted, up to three times in a row, and waiting requests fail with a readable message.
- **Operator window** calls named operations such as `bible.search`. It has no Node.js and cannot send SQL.
- **Output window** can say it is ready and receive frames. It has no other access.

## Code

| Path | Contents |
| --- | --- |
| `packages/shared` | Types, Zod schemas, the operation contract, IPC channel names, slide paging |
| `packages/scripture-engine` | Book data, reference parser, safe FTS query building, highlighting. No dependencies |
| `packages/database` | Connections, migrations, repositories, dataset validation and import, `DatabaseService` |
| `apps/desktop/electron` | `main`, `preload`, `services`, `workers`, `windows` |
| `apps/desktop/renderer` | Interface. `ScriptureStage` draws slides for the output, thumbnails and previews |

A database operation is declared once in `dbOperationSchemas`, with its result in `DbOutputs`. The compiler then
requires a handler. Input is validated in main and again in the database process.

## Databases

Stored in `%APPDATA%\ProductionStudio\database`, in WAL mode with foreign keys on. Migrations are numbered, run in
transactions, and recorded in `schema_migrations` with a checksum. A database from a newer version is refused.

**bible.db**: `books`, `translations`, `verses`, `verses_fts`, plus `chapter_titles` (psalm headings, kept out of
verse 1) and `dataset_imports` (origin and checksum of each import).

`verses_fts` is an external-content FTS5 index, so text is stored once. Triggers on `verses` keep it in step, and
every import ends with an integrity check inside the same transaction. The `joined` column repeats hyphenated
names without the hyphen, so `Bethlehem` also finds `Beth-lehem`.

**application.db**: `presentations`, `presentation_slides`, `scripture_history`, `favourite_scriptures`,
`bible_collections`, `app_settings`. Slides keep a copy of their text, so a later import cannot alter a prepared
service.

## Search

Text that looks like a reference is parsed. Ambiguous input returns choices: `Ju 3` offers Judges and Jude.
Otherwise the exact phrase is tried, then all words, then word beginnings, and the interface says which was used.
Every word is quoted before it reaches FTS5 and passed as a bound parameter, so operators typed by the user do
nothing.

## Output

`OutputController` in main holds the deck, position and live flag. Commands are `PROJECT_SCRIPTURE`,
`CLEAR_OUTPUT`, `NEXT_SLIDE`, `PREVIOUS_SLIDE` and `UPDATE_PRESENTATION`; the output page answers with
`OUTPUT_READY`. Because the state is outside the window, a crashed output is rebuilt on the same slide. If the
live slide is deleted the output clears instead of showing its neighbour.

Sizes in a theme are percentages of the output, so previews match the projector. Text that does not fit is reduced
until it does.

## Themes

JSON files validated by `themeSchema`. Built-in themes ship in `resources/themes` and are read-only. The operator's
own are in `%APPDATA%\ProductionStudio\themes`.

## Security

All windows use context isolation and the Chromium sandbox. IPC is accepted only from the operator window's main
frame. File paths come only from system dialogs. Pages have a content security policy, and main refuses every
network request, new window and navigation. The application's own pages may use cameras and microphones; every other
permission is refused.

## Video, sound and phones

```
Camera, media ─► each window draws the same ProgramStage
Main (ProductionController: scenes, graphics, media clock) ─► operator, output, engine
Engine window (hidden): mixer, recording, virtual camera picture ─► main ─► MP4 file
                                                                 └► virtual camera process ─► OBS driver
Phone ─► phones process (pairing, signalling, cable) ─► receiver window (hidden) ─► every window
```

- **ProductionController** in main holds what is on air. Windows only draw it, so none can lose it.
- **Media clock**: main stores when a file started. Every window works out the position and corrects small
  differences by speed, large ones by jumping (`media/follow.ts`).
- **Engine window** exists only while recording, the virtual camera or the mixer needs it. Recording is written to
  disk each second as fragmented MP4, so a crash loses about a second.
- **Receiver window** ends each phone's WebRTC connection once and passes the encoded video on, so a phone sends
  one stream however many windows show it.
- **Media** is served by id through `studio-media:`. Pages never see a path.

### Phones

Off by default. When on, HTTPS listens on port 47800, and plain HTTP on 47801 on the loopback address only, which
`adb reverse` connects to a phone on a cable.

- The QR code holds a one-time token, valid for ten minutes, and the fingerprint of this computer's key.
- Pairing gives the phone a random secret. The computer stores only its hash. The private key is encrypted for the
  Windows user.
- No STUN or TURN server is configured, so video can only travel inside the local network.
- The Android app accepts only the key whose fingerprint it scanned. A browser cannot check it, so the operator
  accepts the certificate by hand.
- adb is not shipped, because its licence does not allow it. An installed copy is used.

**iPhone over USB** is not built. iOS has no adb. A cable route would need a native iOS app and a usbmuxd
connection, which needs a Mac to build and an Apple developer account to install.
