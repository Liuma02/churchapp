import { dbOperationSchemas, type DatabaseStatus, type DbInput, type DbOperation, type DbOutputs, type DbParsedInput } from '@studio/shared';
import { copyFileSync, existsSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ZodError } from 'zod';
import { DatabaseError, openDatabase, verifyFts5, type Db } from './connection/open';
import { migrate, schemaVersion } from './migrations/runner';
import { createLibraryRepository, createPresentationRepository, createSettingsRepository } from './repositories/application';
import { createBibleRepository } from './repositories/bible';
import { createProductionRepository } from './repositories/production';
import { APPLICATION_MIGRATIONS } from './schema/application';
import { BIBLE_MIGRATIONS } from './schema/bible';
import { ensureBundledBible, importDataset, seedBooks, type ImportProgress, type ImportResult } from './seeds/importer';

type Handlers = { [K in DbOperation]: (input: DbParsedInput<K>) => DbOutputs[K] };

/** A small text file carried inside a backup, such as one of the operator's themes. */
export interface BackupFile { name: string; content: string }

export interface DatabaseServiceOptions { directory: string; bundledBible: string; onProgress?: (progress: ImportProgress) => void }

/** Owns both databases. Runs in the database process; nothing else opens these files. */
export class DatabaseService {
  readonly biblePath: string;
  readonly applicationPath: string;
  private readonly bible: Db;
  private application: Db;
  private handlers: Handlers;

  constructor(options: DatabaseServiceOptions) {
    this.biblePath = join(options.directory, 'bible.db');
    this.applicationPath = join(options.directory, 'application.db');
    this.bible = openDatabase(this.biblePath);
    verifyFts5(this.bible);
    migrate(this.bible, BIBLE_MIGRATIONS);
    seedBooks(this.bible);
    ensureBundledBible(this.bible, options.bundledBible, options.onProgress);
    this.application = this.openApplication();
    this.handlers = this.createHandlers();
  }

  /** Validates the input and runs one operation from the published contract. */
  run<K extends DbOperation>(operation: K, input: DbInput<K>): DbOutputs[K] {
    const schema = Object.hasOwn(dbOperationSchemas, operation) ? dbOperationSchemas[operation] : undefined;
    if (!schema) throw new DatabaseError('UNKNOWN_OPERATION', `Unknown operation ${String(operation).slice(0, 60)}`);
    const parsed = schema.safeParse(input);
    if (!parsed.success) throw new DatabaseError('INVALID_INPUT', firstIssue(parsed.error));
    return this.handlers[operation](parsed.data as DbParsedInput<K>);
  }

  importBible(path: string, onProgress?: (progress: ImportProgress) => void): ImportResult {
    return importDataset(this.bible, path, { origin: 'user', ...(onProgress ? { onProgress } : {}) });
  }

  /** Uses SQLite's online backup, so the copy is consistent even while the app is in use. */
  async backup(path: string, files: readonly BackupFile[] = []): Promise<void> {
    await this.application.backup(path);
    const copy = openDatabase(path);
    try {
      copy.pragma('journal_mode = DELETE'); // one file, with nothing left beside it
      copy.exec('CREATE TABLE backup_files (name TEXT PRIMARY KEY, content TEXT NOT NULL) STRICT');
      const add = copy.prepare('INSERT INTO backup_files (name, content) VALUES (?, ?)');
      copy.transaction(() => { for (const f of files) add.run(f.name, f.content); })();
      checkApplicationDatabase(copy);
    } finally { copy.close(); }
  }

  /** Replaces application.db after checking the backup. The previous file is kept beside it. */
  restore(path: string): { previous: string; files: BackupFile[] } {
    let files: BackupFile[] = [];
    const candidate = `${this.applicationPath}.restore`;
    copyFileSync(path, candidate);
    try {
      const source = openDatabase(candidate);
      try {
        checkApplicationDatabase(source);
        // Backups made before version 0.2 hold no files.
        if (source.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'backup_files'").get()) {
          files = source.prepare('SELECT name, content FROM backup_files').all() as BackupFile[];
          source.exec('DROP TABLE backup_files');
        }
        migrate(source, APPLICATION_MIGRATIONS);
        source.pragma('wal_checkpoint(TRUNCATE)');
        source.pragma('journal_mode = DELETE');
      } finally { source.close(); }
    } catch (error) {
      for (const suffix of ['', '-wal', '-shm']) rmSync(candidate + suffix, { force: true });
      if (error instanceof DatabaseError) throw error;
      throw new DatabaseError('INVALID_BACKUP', 'That file is not a Production Studio backup.');
    }
    const previous = this.applicationPath.replace(/\.db$/, '.before-restore.db');
    this.application.pragma('wal_checkpoint(TRUNCATE)');
    this.application.close();
    try {
      rmSync(previous, { force: true });
      renameSync(this.applicationPath, previous);
      for (const suffix of ['-wal', '-shm']) rmSync(this.applicationPath + suffix, { force: true });
      renameSync(candidate, this.applicationPath);
    } catch (error) {
      if (!existsSync(this.applicationPath) && existsSync(previous)) renameSync(previous, this.applicationPath);
      throw error;
    } finally {
      this.application = this.openApplication();
      this.handlers = this.createHandlers();
    }
    return { previous, files };
  }

  close(): void {
    this.bible.close();
    this.application.close();
  }

  private openApplication(): Db {
    const db = openDatabase(this.applicationPath);
    const version = schemaVersion(db);
    if (version > 0 && version < APPLICATION_MIGRATIONS.length) {
      // An upgrade changes the operator's own data, so a copy from before it is kept.
      const copy = this.applicationPath.replace(/\.db$/, `.before-schema-${version + 1}.db`);
      if (!existsSync(copy)) db.prepare('VACUUM INTO ?').run(copy);
    }
    migrate(db, APPLICATION_MIGRATIONS);
    return db;
  }

  private status(): DatabaseStatus {
    const size = (path: string): number => (existsSync(path) ? statSync(path).size : 0);
    return {
      bible: { path: this.biblePath, schemaVersion: schemaVersion(this.bible), sizeBytes: size(this.biblePath), translations: this.handlers['bible.translations'](undefined) },
      application: { path: this.applicationPath, schemaVersion: schemaVersion(this.application), sizeBytes: size(this.applicationPath) },
      sqliteVersion: (this.bible.prepare('SELECT sqlite_version() AS v').get() as { v: string }).v,
      fts5: true, // the constructor refuses to start without it
      journalMode: String(this.application.pragma('journal_mode', { simple: true })),
      foreignKeys: this.application.pragma('foreign_keys', { simple: true }) === 1,
    };
  }

  private createHandlers(): Handlers {
    const bible = createBibleRepository(this.bible);
    const presentations = createPresentationRepository(this.application);
    const library = createLibraryRepository(this.application);
    const settings = createSettingsRepository(this.application);
    const production = createProductionRepository(this.application);
    const nothing = (action: () => void): null => { action(); return null; };
    return {
      'status.get': () => this.status(),
      'bible.books': () => bible.books(),
      'bible.translations': () => bible.translations(),
      'bible.chapter': (i) => bible.chapter(i),
      'bible.passages': (i) => bible.passages(i),
      'bible.search': (i) => bible.search(i),
      'bible.suggest': (i) => bible.suggest(i, library.history('search', 50).map((h) => h.query)),
      'history.list': (i) => library.history(i.kind, i.limit),
      'history.addSearch': (i) => nothing(() => library.addSearch(i)),
      'history.addProjection': (i) => nothing(() => library.addProjection(i)),
      'history.clear': (i) => nothing(() => library.clearHistory(i.kind)),
      'favourites.list': () => library.favourites(),
      'favourites.add': (i) => library.addFavourite(bible.passages({ translation: i.translation, references: [i.reference] })[0]!),
      'favourites.remove': (i) => nothing(() => library.removeFavourite(i.id)),
      'favourites.setCollection': (i) => nothing(() => library.setFavouriteCollection(i.id, i.collectionId)),
      'collections.list': () => library.collections(),
      'collections.create': (i) => library.createCollection(i.name),
      'collections.rename': (i) => nothing(() => library.renameCollection(i.id, i.name)),
      'collections.delete': (i) => nothing(() => library.deleteCollection(i.id)),
      'presentations.list': () => presentations.list(),
      'presentations.get': (i) => presentations.get(i.id),
      'presentations.create': (i) => presentations.create(i.name),
      'presentations.rename': (i) => presentations.rename(i.id, i.name),
      'presentations.duplicate': (i) => presentations.duplicate(i.id),
      'presentations.delete': (i) => nothing(() => presentations.remove(i.id)),
      'presentations.setTheme': (i) => presentations.setTheme(i.id, i.themeId),
      'slides.addScripture': (i) => presentations.addPassages(i.presentationId, bible.passages(i)),
      'slides.update': (i) => presentations.updateSlide(i),
      'slides.reorder': (i) => presentations.reorder(i.presentationId, i.slideIds),
      'slides.remove': (i) => presentations.removeSlides(i.presentationId, i.slideIds),
      'settings.get': () => settings.get(),
      'settings.update': (i) => settings.update(i),
      ...production,
    };
  }
}

function checkApplicationDatabase(db: Db): void {
  let ok = false;
  try {
    const tables = db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('schema_migrations', 'presentations', 'presentation_slides', 'app_settings')").get() as { n: number };
    ok = tables.n === 4 && db.pragma('integrity_check', { simple: true }) === 'ok';
  } catch { ok = false; }
  if (!ok) throw new DatabaseError('INVALID_BACKUP', 'That file is not a Production Studio backup, or it is damaged.');
}

function firstIssue(error: ZodError): string {
  const issue = error.issues[0];
  return issue ? `${issue.path.length ? `${issue.path.join('.')}: ` : ''}${issue.message}` : 'Invalid input';
}
