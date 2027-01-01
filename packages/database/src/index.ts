export { DatabaseError, openDatabase, verifyFts5, type Db } from './connection/open';
export { checksum, migrate, schemaVersion, type Migration } from './migrations/runner';
export { BIBLE_MIGRATIONS } from './schema/bible';
export { APPLICATION_MIGRATIONS } from './schema/application';
export { readDataset, validateDataset, type Dataset, type ValidationReport } from './seeds/dataset';
export { ImportError, checkFtsIndex, ensureBundledBible, importDataset, seedBooks, type ImportProgress, type ImportResult } from './seeds/importer';
export { createBibleRepository, labelFor } from './repositories/bible';
export { DatabaseService, type BackupFile, type DatabaseServiceOptions } from './service';
