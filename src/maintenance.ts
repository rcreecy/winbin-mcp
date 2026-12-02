import { open, lstat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { safeRoot } from './acquisition.js';
import { WinbinError } from './errors.js';
import type { ErrorCode } from './errors.js';
import { packageIdentity } from './package-source.js';

const MAX_DATABASE_BYTES = 8 * 1024 * 1024;
const MAX_ATTEMPTS = 1000;
const SNAPSHOT = /^local:[a-f0-9]{64}$/;
const TABLES = [
  'CREATE TABLE registry (package_id TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL)',
  'CREATE TABLE processing (package_id TEXT PRIMARY KEY NOT NULL REFERENCES registry(package_id), state TEXT NOT NULL, attempts INTEGER NOT NULL, last_attempt_at TEXT, last_success_at TEXT, snapshot_id TEXT, last_error_code TEXT)',
];
const ERROR_CODES: readonly ErrorCode[] = ['INVALID_INPUT', 'UNSUPPORTED', 'NO_MATCH', 'AMBIGUOUS',
  'INCOMPLETE_IDENTITY', 'UPSTREAM_UNAVAILABLE', 'RATE_LIMITED', 'NETWORK_FAILURE', 'INTEGRITY_FAILURE',
  'RESOURCE_LIMIT', 'INCOMPATIBLE_SCHEMA', 'SNAPSHOT_UNAVAILABLE', 'OFFLINE', 'INTERNAL'];

/** One independently validated package, not a historical release discovery claim. */
export const releaseRegistry = Object.freeze({
  packageId: `${packageIdentity.sha256}:${packageIdentity.updateId}`,
  packageSha256: packageIdentity.sha256, updateId: packageIdentity.updateId, upstreamRevision: null,
  kb: packageIdentity.kb, product: 'Windows 11', branch: '24H2', architecture: 'x64',
  upstreamReleaseDate: '2024-10-08',
  upstreamSource: 'https://support.microsoft.com/en-us/servicing/os/windows/setup-du/2024/10/kb5045520-setup-dynamic-update-for-windows-11-version-24h2-october-8-2024',
});

export type MaintenanceState = 'discovered' | 'processing' | 'processed_partial' | 'failed';
interface LedgerRecord {
  state: MaintenanceState;
  attempts: number;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  snapshotId: string | null;
  lastErrorCode: ErrorCode | null;
}
export interface MaintenanceResult {
  packageId: string;
  state: 'processed_partial';
  snapshotId: string;
  cacheHit: boolean;
  attempts: number;
  lastAttemptAt: string;
  lastSuccessAt: string;
  upstreamReleaseDate: string;
  upstreamSource: string;
  scope: { registryPackages: 1; discovery: 'fixed-package registry'; historicalPackageDenominator: null };
  limitations: string[];
}

function integrity(message: string): never { throw new WinbinError('INTEGRITY_FAILURE', message); }
function utc(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 24) return false;
  try { return new Date(value).toISOString() === value; } catch { return false; }
}
function transaction<T>(db: DatabaseSync, run: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try { const result = run(); db.exec('COMMIT'); return result; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}
function readRecord(db: DatabaseSync): LedgerRecord {
  const records = db.prepare(`SELECT package_id, state, attempts,
    CASE WHEN last_attempt_at IS NULL OR length(CAST(last_attempt_at AS BLOB)) <= 24 THEN last_attempt_at ELSE '' END AS last_attempt_at,
    CASE WHEN last_success_at IS NULL OR length(CAST(last_success_at AS BLOB)) <= 24 THEN last_success_at ELSE '' END AS last_success_at,
    CASE WHEN snapshot_id IS NULL OR length(CAST(snapshot_id AS BLOB)) <= 70 THEN snapshot_id ELSE '' END AS snapshot_id,
    CASE WHEN last_error_code IS NULL OR length(CAST(last_error_code AS BLOB)) <= 32 THEN last_error_code ELSE '' END AS last_error_code
    FROM processing LIMIT 2`).all();
  const row = records[0];
  if (records.length !== 1 || !row || row.package_id !== releaseRegistry.packageId ||
      !['discovered', 'processing', 'processed_partial', 'failed'].includes(row.state as string) ||
      !Number.isInteger(row.attempts) || (row.attempts as number) < 0 || (row.attempts as number) > MAX_ATTEMPTS ||
      (row.last_attempt_at !== null && !utc(row.last_attempt_at)) ||
      (row.last_success_at !== null && !utc(row.last_success_at)) ||
      (row.snapshot_id !== null && (typeof row.snapshot_id !== 'string' || !SNAPSHOT.test(row.snapshot_id))) ||
      (row.last_error_code !== null && !ERROR_CODES.includes(row.last_error_code as ErrorCode))) {
    return integrity('Maintenance ledger record is invalid.');
  }
  if ((row.state === 'discovered' && (row.attempts !== 0 || row.last_attempt_at !== null)) ||
      (row.state !== 'discovered' && (row.attempts === 0 || row.last_attempt_at === null)) ||
      (row.state === 'processed_partial' && (row.snapshot_id === null || row.last_success_at === null || row.last_error_code !== null)) ||
      (row.state !== 'processed_partial' && (row.snapshot_id !== null || row.last_success_at !== null)) ||
      (row.state === 'failed' && row.last_error_code === null) ||
      (row.state !== 'failed' && row.last_error_code !== null)) return integrity('Maintenance ledger state is inconsistent.');
  return { state: row.state as MaintenanceState, attempts: row.attempts as number,
    lastAttemptAt: row.last_attempt_at as string | null, lastSuccessAt: row.last_success_at as string | null,
    snapshotId: row.snapshot_id as string | null, lastErrorCode: row.last_error_code as ErrorCode | null };
}
function initialize(db: DatabaseSync): void {
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1000;');
  const pageSize = db.prepare('PRAGMA page_size').get()?.page_size;
  const pageCount = db.prepare('PRAGMA page_count').get()?.page_count;
  if (typeof pageSize !== 'number' || typeof pageCount !== 'number' || pageSize * pageCount > MAX_DATABASE_BYTES) {
    throw new WinbinError('RESOURCE_LIMIT', 'Maintenance database exceeds 8 MiB.');
  }
  db.exec(`PRAGMA max_page_count=${Math.floor(MAX_DATABASE_BYTES / pageSize)}`);
  const schema = () => db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*' ORDER BY name").all();
  const entries = schema();
  if (entries.length === 0 && db.prepare('PRAGMA user_version').get()?.user_version === 0) {
    transaction(db, () => { for (const sql of TABLES) db.exec(sql); db.exec('PRAGMA user_version=1'); });
  }
  const installed = schema();
  if (installed.length !== TABLES.length || installed.some((entry, index) => entry.type !== 'table' ||
      entry.name !== ['processing', 'registry'][index] || entry.sql !== TABLES[index === 0 ? 1 : 0]) ||
      db.prepare('PRAGMA user_version').get()?.user_version !== 1) {
    throw new WinbinError('INCOMPATIBLE_SCHEMA', 'Maintenance database schema is unsupported.');
  }
  transaction(db, () => {
    const registry = db.prepare('SELECT package_id, CASE WHEN length(CAST(payload AS BLOB)) <= 2048 THEN payload ELSE NULL END AS payload FROM registry LIMIT 2').all();
    if (registry.length === 0) {
      db.prepare('INSERT INTO registry (package_id, payload) VALUES (?, ?)').run(releaseRegistry.packageId, JSON.stringify(releaseRegistry));
      db.prepare("INSERT INTO processing (package_id, state, attempts) VALUES (?, 'discovered', 0)").run(releaseRegistry.packageId);
    } else if (registry.length !== 1 || registry[0]!.package_id !== releaseRegistry.packageId || registry[0]!.payload !== JSON.stringify(releaseRegistry)) {
      integrity('Maintenance registry differs from the supported package.');
    }
    readRecord(db);
  });
}
async function checkFiles(path: string): Promise<void> {
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    try {
      const stat = await lstat(`${path}${suffix}`);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) return integrity('Unsafe maintenance database path.');
      if (stat.size > MAX_DATABASE_BYTES) throw new WinbinError('RESOURCE_LIMIT', 'Maintenance database exceeds 8 MiB.');
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
}
function result(record: LedgerRecord, cacheHit: boolean): MaintenanceResult {
  return {
    packageId: releaseRegistry.packageId, state: 'processed_partial', snapshotId: record.snapshotId!, cacheHit,
    attempts: record.attempts, lastAttemptAt: record.lastAttemptAt!, lastSuccessAt: record.lastSuccessAt!,
    upstreamReleaseDate: releaseRegistry.upstreamReleaseDate, upstreamSource: releaseRegistry.upstreamSource,
    scope: { registryPackages: 1, discovery: 'fixed-package registry', historicalPackageDenominator: null },
    limitations: ['Only the validated KB5045520 x64 package is registered.',
      'Processed partial describes the selected extraction scope, not an installed OS inventory.',
      'A stale worker lock requires manual inspection and removal before retry.'],
  };
}

/**
 * Serialize one fixed-package operation. The callback owns its parser's 15-second bound.
 * It must be idempotent: a crash can persist processing before the callback completes.
 * Stale locks are never removed automatically. After inspection, an interrupted claim can be retried.
 */
export async function maintain(root: string, processPackage: () => Promise<{ snapshotId: string }>): Promise<MaintenanceResult> {
  if (typeof processPackage !== 'function') throw new WinbinError('INVALID_INPUT', 'Maintenance callback is required.');
  if (typeof root !== 'string' || root.length === 0 || root.length > 4096) throw new WinbinError('INVALID_INPUT', 'Invalid maintenance root.');
  let directory: string;
  try { directory = await safeRoot(root); }
  catch (error) {
    if (error instanceof WinbinError) throw error;
    throw new WinbinError('INTERNAL', 'Maintenance root is unavailable.');
  }
  const lockPath = join(directory, '.maintenance.lock');
  let lock;
  try { lock = await open(lockPath, 'wx', 0o600); }
  catch { throw new WinbinError('RESOURCE_LIMIT', 'Maintenance worker busy; inspect any stale lock before retry.'); }
  let db: DatabaseSync | undefined;
  const lockIdentity = await lock.stat();
  const run = async (): Promise<MaintenanceResult> => {
    await lock.writeFile(JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }));
    await lock.sync();
    const path = join(directory, 'maintenance.sqlite');
    await checkFiles(path);
    db = new DatabaseSync(path, { allowExtension: false, timeout: 1000 });
    initialize(db);
    const current = readRecord(db);
    if (current.state === 'processed_partial') return result(current, true);
    if (current.attempts >= MAX_ATTEMPTS) throw new WinbinError('RESOURCE_LIMIT', 'Maintenance attempt limit requires inspection.');
    transaction(db, () => db!.prepare("UPDATE processing SET state='processing', attempts=attempts+1, last_attempt_at=?, last_error_code=NULL WHERE package_id=?")
      .run(new Date().toISOString(), releaseRegistry.packageId));
    try {
      const processed: unknown = await processPackage();
      if (typeof processed !== 'object' || processed === null || Array.isArray(processed) ||
          !('snapshotId' in processed) || typeof processed.snapshotId !== 'string' || !SNAPSHOT.test(processed.snapshotId)) {
        return integrity('Maintenance processor returned an invalid snapshot.');
      }
      const snapshotId = processed.snapshotId;
      transaction(db, () => db!.prepare("UPDATE processing SET state='processed_partial', last_success_at=?, snapshot_id=?, last_error_code=NULL WHERE package_id=?")
        .run(new Date().toISOString(), snapshotId, releaseRegistry.packageId));
      return result(readRecord(db), false);
    } catch (error) {
      const code = error instanceof WinbinError && ERROR_CODES.includes(error.code) ? error.code : 'INTERNAL';
      transaction(db, () => db!.prepare("UPDATE processing SET state='failed', last_error_code=?, snapshot_id=NULL, last_success_at=NULL WHERE package_id=?").run(code, releaseRegistry.packageId));
      throw new WinbinError(code, 'Fixed-package maintenance failed; safe error code retained in the local ledger.');
    }
  };
  let completed: MaintenanceResult | undefined;
  let primaryFailure: WinbinError | undefined;
  let cleanupFailure: WinbinError | undefined;
  try {
    completed = await run();
  } catch (error) {
    primaryFailure = error instanceof WinbinError ? error : new WinbinError('INTERNAL', 'Local maintenance database operation failed.');
  } finally {
    let closeFailed = false;
    try { db?.close(); } catch { closeFailed = true; }
    const present = await lstat(lockPath).catch(() => null);
    try { await lock.close(); } catch { closeFailed = true; }
    if (!present || present.isSymbolicLink() || !present.isFile() || present.ino !== lockIdentity.ino || present.dev !== lockIdentity.dev) {
      cleanupFailure = new WinbinError('INTEGRITY_FAILURE', 'Maintenance worker lock changed; manual inspection required.');
    } else {
      try { await unlink(lockPath); }
      catch { cleanupFailure = new WinbinError('INTEGRITY_FAILURE', 'Maintenance lock release failed; manual inspection required.'); }
    }
    if (closeFailed && !cleanupFailure) cleanupFailure = new WinbinError('INTERNAL', 'Maintenance database or lock closure failed.');
  }
  if (primaryFailure) {
    if (cleanupFailure) throw new WinbinError(primaryFailure.code, `${primaryFailure.message} Cleanup also requires manual inspection.`);
    throw primaryFailure;
  }
  if (cleanupFailure) throw cleanupFailure;
  return completed!;
}
