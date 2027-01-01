import type { Migration } from '../migrations/runner';

const JOINED = (column: string): string => `CASE WHEN instr(${column}, '-') > 0 THEN replace(${column}, '-', '') ELSE '' END`;

export const BIBLE_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'books, translations and verses',
    sql: `
CREATE TABLE books (
  id INTEGER PRIMARY KEY,
  book_number INTEGER NOT NULL UNIQUE CHECK (book_number BETWEEN 1 AND 66),
  name TEXT NOT NULL UNIQUE,
  abbreviation TEXT NOT NULL UNIQUE,
  testament TEXT NOT NULL CHECK (testament IN ('OT', 'NT')),
  chapter_count INTEGER NOT NULL CHECK (chapter_count > 0)
) STRICT;

CREATE TABLE translations (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  language TEXT NOT NULL,
  source TEXT NOT NULL,
  licence TEXT NOT NULL,
  version TEXT NOT NULL
) STRICT;

CREATE TABLE verses (
  id INTEGER PRIMARY KEY,
  translation_id INTEGER NOT NULL REFERENCES translations(id) ON DELETE RESTRICT,
  book_number INTEGER NOT NULL REFERENCES books(book_number) ON DELETE RESTRICT,
  chapter INTEGER NOT NULL CHECK (chapter > 0),
  verse INTEGER NOT NULL CHECK (verse > 0),
  text TEXT NOT NULL CHECK (length(text) > 0),
  -- The unique index also serves every reference and chapter lookup.
  UNIQUE (translation_id, book_number, chapter, verse)
) STRICT;

-- Headings such as "A Psalm of David." belong to a chapter, not to its first verse.
CREATE TABLE chapter_titles (
  translation_id INTEGER NOT NULL REFERENCES translations(id) ON DELETE CASCADE,
  book_number INTEGER NOT NULL REFERENCES books(book_number),
  chapter INTEGER NOT NULL,
  title TEXT NOT NULL,
  PRIMARY KEY (translation_id, book_number, chapter)
) STRICT, WITHOUT ROWID;

CREATE TABLE dataset_imports (
  id INTEGER PRIMARY KEY,
  translation_id INTEGER NOT NULL REFERENCES translations(id) ON DELETE CASCADE,
  origin TEXT NOT NULL CHECK (origin IN ('bundled', 'user')),
  sha256 TEXT NOT NULL,
  verse_count INTEGER NOT NULL,
  imported_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX idx_dataset_imports_translation ON dataset_imports(translation_id, id);
`,
  },
  {
    version: 2,
    name: 'full-text index',
    sql: `
-- External-content index: the text is stored once, in verses. "joined" repeats verses that
-- contain hyphenated names without the hyphen, so "Bethlehem" also finds "Beth-lehem".
CREATE VIEW verses_fts_content AS
  SELECT v.id AS id, v.text AS text, ${JOINED('v.text')} AS joined, b.name AS book_name, t.code AS translation
  FROM verses v JOIN books b ON b.book_number = v.book_number JOIN translations t ON t.id = v.translation_id;

CREATE VIRTUAL TABLE verses_fts USING fts5(
  text, joined, book_name, translation,
  content='verses_fts_content', content_rowid='id',
  tokenize='unicode61 remove_diacritics 2', prefix='2 3'
);

CREATE TRIGGER verses_fts_insert AFTER INSERT ON verses BEGIN
  INSERT INTO verses_fts(rowid, text, joined, book_name, translation)
    SELECT new.id, new.text, ${JOINED('new.text')}, b.name, t.code
    FROM books b, translations t WHERE b.book_number = new.book_number AND t.id = new.translation_id;
END;
CREATE TRIGGER verses_fts_delete AFTER DELETE ON verses BEGIN
  INSERT INTO verses_fts(verses_fts, rowid, text, joined, book_name, translation)
    SELECT 'delete', old.id, old.text, ${JOINED('old.text')}, b.name, t.code
    FROM books b, translations t WHERE b.book_number = old.book_number AND t.id = old.translation_id;
END;
CREATE TRIGGER verses_fts_update AFTER UPDATE ON verses BEGIN
  INSERT INTO verses_fts(verses_fts, rowid, text, joined, book_name, translation)
    SELECT 'delete', old.id, old.text, ${JOINED('old.text')}, b.name, t.code
    FROM books b, translations t WHERE b.book_number = old.book_number AND t.id = old.translation_id;
  INSERT INTO verses_fts(rowid, text, joined, book_name, translation)
    SELECT new.id, new.text, ${JOINED('new.text')}, b.name, t.code
    FROM books b, translations t WHERE b.book_number = new.book_number AND t.id = new.translation_id;
END;

-- These values are copied into the index, so they may not change underneath it.
CREATE TRIGGER books_name_locked BEFORE UPDATE OF name, book_number ON books
  WHEN EXISTS (SELECT 1 FROM verses WHERE book_number = old.book_number)
BEGIN SELECT RAISE(ABORT, 'books with verses cannot be renamed'); END;
CREATE TRIGGER translations_code_locked BEFORE UPDATE OF id, code ON translations
  WHEN (new.id <> old.id OR new.code <> old.code) AND EXISTS (SELECT 1 FROM verses WHERE translation_id = old.id)
BEGIN SELECT RAISE(ABORT, 'translations with verses cannot change code'); END;
`,
  },
  {
    version: 3,
    name: 'room for the Apocrypha',
    replacesTables: true,
    sql: `
CREATE TABLE books_new (
  id INTEGER PRIMARY KEY,
  book_number INTEGER NOT NULL UNIQUE CHECK (book_number BETWEEN 1 AND 80),
  name TEXT NOT NULL UNIQUE,
  abbreviation TEXT NOT NULL UNIQUE,
  testament TEXT NOT NULL CHECK (testament IN ('OT', 'NT', 'AP')),
  chapter_count INTEGER NOT NULL CHECK (chapter_count > 0)
) STRICT;
INSERT INTO books_new SELECT id, book_number, name, abbreviation, testament, chapter_count FROM books;
DROP TABLE books;
ALTER TABLE books_new RENAME TO books;
CREATE TRIGGER books_name_locked BEFORE UPDATE OF name, book_number ON books
  WHEN EXISTS (SELECT 1 FROM verses WHERE book_number = old.book_number)
BEGIN SELECT RAISE(ABORT, 'books with verses cannot be renamed'); END;
`,
  },
  {
    version: 4,
    name: 'Sirach becomes Ecclesiasticus',
    // The name is also in the full-text index, so its verses are taken out under the old name and put back under the new.
    sql: `
DROP TRIGGER books_name_locked;
INSERT INTO verses_fts(verses_fts, rowid, text, joined, book_name, translation)
  SELECT 'delete', id, text, joined, book_name, translation FROM verses_fts_content WHERE book_name = 'Sirach';
UPDATE books SET name = 'Ecclesiasticus', abbreviation = 'Ecclus' WHERE book_number = 73 AND name = 'Sirach';
INSERT INTO verses_fts(rowid, text, joined, book_name, translation)
  SELECT id, text, joined, book_name, translation FROM verses_fts_content WHERE book_name = 'Ecclesiasticus';
CREATE TRIGGER books_name_locked BEFORE UPDATE OF name, book_number ON books
  WHEN EXISTS (SELECT 1 FROM verses WHERE book_number = old.book_number)
BEGIN SELECT RAISE(ABORT, 'books with verses cannot be renamed'); END;
`,
  },
];
