import type { Migration } from '../migrations/runner';

const NOW = "(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))";
const reference = (books: number): string => `
  translation_code TEXT NOT NULL,
  book_number INTEGER NOT NULL CHECK (book_number BETWEEN 1 AND ${books}),
  chapter_start INTEGER NOT NULL,
  verse_start INTEGER NOT NULL,
  chapter_end INTEGER NOT NULL,
  verse_end INTEGER NOT NULL,`;

const REFERENCE = reference(66);
const REFERENCE_COLUMNS = 'translation_code, book_number, chapter_start, verse_start, chapter_end, verse_end, reference, text';
const SLIDE_COLUMNS = `id, presentation_id, position, slide_type, ${REFERENCE_COLUMNS}, verses_json, theme_id, display_config, created_at, updated_at`;
const FAVOURITE_COLUMNS = `id, ${REFERENCE_COLUMNS}, collection_id, created_at, updated_at`;

export const APPLICATION_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'presentations and settings',
    sql: `
CREATE TABLE presentations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  theme_id TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  updated_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;
CREATE INDEX idx_presentations_updated ON presentations(updated_at DESC);

CREATE TABLE presentation_slides (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  presentation_id INTEGER NOT NULL REFERENCES presentations(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  slide_type TEXT NOT NULL DEFAULT 'scripture' CHECK (slide_type IN ('scripture')),${REFERENCE}
  reference TEXT NOT NULL,
  text TEXT NOT NULL,
  verses_json TEXT NOT NULL CHECK (json_valid(verses_json)),
  theme_id TEXT,
  display_config TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(display_config)),
  created_at TEXT NOT NULL DEFAULT ${NOW},
  updated_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;
CREATE INDEX idx_slides_presentation ON presentation_slides(presentation_id, position);

CREATE TABLE app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL CHECK (json_valid(value)),
  created_at TEXT NOT NULL DEFAULT ${NOW},
  updated_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT, WITHOUT ROWID;
`,
  },
  {
    version: 2,
    name: 'history, favourites and collections',
    sql: `
CREATE TABLE scripture_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('search', 'projection')),
  query TEXT NOT NULL,
  mode TEXT,
  translation_code TEXT NOT NULL,
  reference_json TEXT CHECK (reference_json IS NULL OR json_valid(reference_json)),
  result_count INTEGER,
  created_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;
CREATE INDEX idx_history_kind ON scripture_history(kind, id DESC);

CREATE TABLE bible_collections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(name) BETWEEN 1 AND 120),
  created_at TEXT NOT NULL DEFAULT ${NOW},
  updated_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;

CREATE TABLE favourite_scriptures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,${REFERENCE}
  reference TEXT NOT NULL,
  text TEXT NOT NULL,
  collection_id INTEGER REFERENCES bible_collections(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  updated_at TEXT NOT NULL DEFAULT ${NOW},
  UNIQUE (translation_code, book_number, chapter_start, verse_start, chapter_end, verse_end)
) STRICT;
CREATE INDEX idx_favourites_collection ON favourite_scriptures(collection_id);
`,
  },
  {
    version: 3,
    name: 'live production',
    sql: `
CREATE TABLE media (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'audio')),
  file_name TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  playable INTEGER CHECK (playable IN (0, 1)),
  duration_ms INTEGER,
  width INTEGER,
  height INTEGER,
  created_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;

CREATE TABLE phones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  platform TEXT NOT NULL CHECK (platform IN ('android', 'iphone', 'other')),
  secret_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  last_seen TEXT
) STRICT;

CREATE TABLE cameras (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  device_id TEXT NOT NULL,
  device_label TEXT NOT NULL,
  size TEXT NOT NULL,
  frame_rate INTEGER NOT NULL,
  mirror INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;

CREATE TABLE scenes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  position INTEGER NOT NULL,
  layers_json TEXT NOT NULL CHECK (json_valid(layers_json)),
  created_at TEXT NOT NULL DEFAULT ${NOW},
  updated_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;

CREATE TABLE graphics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind TEXT NOT NULL,
  config_json TEXT NOT NULL CHECK (json_valid(config_json)),
  created_at TEXT NOT NULL DEFAULT ${NOW},
  updated_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;

CREATE TABLE audio_channels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('input', 'media')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  device_id TEXT,
  device_label TEXT NOT NULL DEFAULT '',
  gain_db REAL NOT NULL DEFAULT 0,
  muted INTEGER NOT NULL DEFAULT 0,
  monitor INTEGER NOT NULL DEFAULT 0,
  low_cut INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO audio_channels (kind, name, monitor) VALUES ('media', 'Media', 1);

CREATE TABLE recordings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  path TEXT NOT NULL,
  started_at TEXT NOT NULL DEFAULT ${NOW},
  duration_ms INTEGER,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('recording', 'complete', 'interrupted'))
) STRICT;
`,
  },
  {
    version: 4,
    name: 'sound from phones',
    sql: `
ALTER TABLE audio_channels ADD COLUMN when_shown INTEGER NOT NULL DEFAULT 0;
ALTER TABLE audio_channels ADD COLUMN sync_ms INTEGER NOT NULL DEFAULT 0;
INSERT INTO audio_channels (kind, name, device_id, device_label) SELECT 'input', name, 'phone:' || id, name FROM phones;
`,
  },
  {
    version: 5,
    name: 'slides and favourites from the Apocrypha',
    replacesTables: true,
    sql: `
CREATE TABLE slides_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  presentation_id INTEGER NOT NULL REFERENCES presentations(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  slide_type TEXT NOT NULL DEFAULT 'scripture' CHECK (slide_type IN ('scripture')),${reference(80)}
  reference TEXT NOT NULL,
  text TEXT NOT NULL,
  verses_json TEXT NOT NULL CHECK (json_valid(verses_json)),
  theme_id TEXT,
  display_config TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(display_config)),
  created_at TEXT NOT NULL DEFAULT ${NOW},
  updated_at TEXT NOT NULL DEFAULT ${NOW}
) STRICT;
INSERT INTO slides_new (${SLIDE_COLUMNS}) SELECT ${SLIDE_COLUMNS} FROM presentation_slides;
DROP TABLE presentation_slides;
ALTER TABLE slides_new RENAME TO presentation_slides;
CREATE INDEX idx_slides_presentation ON presentation_slides(presentation_id, position);

CREATE TABLE favourites_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,${reference(80)}
  reference TEXT NOT NULL,
  text TEXT NOT NULL,
  collection_id INTEGER REFERENCES bible_collections(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  updated_at TEXT NOT NULL DEFAULT ${NOW},
  UNIQUE (translation_code, book_number, chapter_start, verse_start, chapter_end, verse_end)
) STRICT;
INSERT INTO favourites_new (${FAVOURITE_COLUMNS}) SELECT ${FAVOURITE_COLUMNS} FROM favourite_scriptures;
DROP TABLE favourite_scriptures;
ALTER TABLE favourites_new RENAME TO favourite_scriptures;
CREATE INDEX idx_favourites_collection ON favourite_scriptures(collection_id);
`,
  },
  {
    version: 6,
    name: 'Sirach becomes Ecclesiasticus',
    sql: `
UPDATE presentation_slides SET reference = 'Ecclesiasticus' || substr(reference, 7) WHERE book_number = 73 AND reference GLOB 'Sirach *';
UPDATE favourite_scriptures SET reference = 'Ecclesiasticus' || substr(reference, 7) WHERE book_number = 73 AND reference GLOB 'Sirach *';
UPDATE scripture_history SET query = 'Ecclesiasticus' || substr(query, 7) WHERE kind = 'projection' AND query GLOB 'Sirach *';
`,
  },
];
