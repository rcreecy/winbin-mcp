import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { safeRoot } from '../src/acquisition.js';
import { WinbinError } from '../src/errors.js';
import { HistoricalLedger, historicalLedgerMaxBytes } from '../src/historical-ledger.js';
import { acquireHistoricalWorkspaceLock, historicalWorkspaceLockName } from '../src/historical-workspace-lock.js';

const sha = /^[a-f0-9]{64}$/;

function hotJournalNeeded(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ERR_SQLITE_ERROR' &&
    'errcode' in error && error.errcode === 776; // SQLITE_READONLY_ROLLBACK
}

function boundedFileDigest(path: string, limit: number) {
  const file = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!file) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'A required B0 journal recovery file is missing.');
  const unsafe = () => new WinbinError('INTEGRITY_FAILURE', 'B0 journal recovery file is unsafe, changed or outside its byte bound.');
  if (!file.isFile() || file.nlink !== 1n || file.size < 1n || file.size > BigInt(limit)) throw unsafe();
  const matches = (stat: BigIntStats) => stat.isFile() && stat.nlink === 1n && stat.dev === file.dev &&
    stat.ino === file.ino && stat.size === file.size && stat.mtimeNs === file.mtimeNs;
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (!matches(fstatSync(fd, { bigint: true }))) throw unsafe();
    const bytes = Number(file.size), hash = createHash('sha256'), buffer = Buffer.alloc(64 * 1024);
    let offset = 0;
    while (offset < bytes) {
      const count = readSync(fd, buffer, 0, Math.min(buffer.length, bytes - offset), offset);
      if (count === 0) throw unsafe();
      hash.update(buffer.subarray(0, count));
      offset += count;
    }
    if (!matches(fstatSync(fd, { bigint: true })) || !matches(lstatSync(path, { bigint: true }))) throw unsafe();
    return { bytes, sha256: hash.digest('hex') };
  } finally { closeSync(fd); }
}

function recoverHotJournal(path: string, databaseSha256: string, journalSha256: string) {
  const database = boundedFileDigest(path, historicalLedgerMaxBytes);
  const journalPath = path + '-journal';
  const journal = boundedFileDigest(journalPath, 2 * 1024 ** 3 - database.bytes);
  if (database.sha256 !== databaseSha256 || journal.sha256 !== journalSha256) {
    throw new WinbinError('INTEGRITY_FAILURE', 'The B0 journal recovery digests do not match.');
  }
  try {
    new HistoricalLedger(path, { readOnly: true }).close();
    throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'The B0 database does not require hot rollback journal recovery.');
  } catch (error) { if (!hotJournalNeeded(error)) throw error; }
  new HistoricalLedger(path, { recoverJournalOnly: true }).close();
  if (lstatSync(journalPath, { throwIfNoEntry: false })) {
    throw new WinbinError('INTEGRITY_FAILURE', 'The B0 rollback journal remains after recovery; inspect retained state.');
  }
  return { recovered: true, inputDatabaseSha256: database.sha256, journalSha256: journal.sha256,
    databaseSha256: boundedFileDigest(path, historicalLedgerMaxBytes).sha256 };
}

try {
  const [mode, workspace, id, input] = process.argv.slice(2);
  const validId = id !== undefined && z.string().uuid().safeParse(id).success;
  const inspecting = mode === '--inspect' && (id === undefined || validId) && process.argv.length <= 5;
  const interrupting = mode === '--interrupt-stopped' && validId && input !== undefined &&
    sha.test(input) && process.argv.length === 6;
  const recoveringJournal = mode === '--recover-journal-stopped' && id !== undefined && input !== undefined &&
    sha.test(id) && sha.test(input) && process.argv.length === 6;
  if (!workspace || (!inspecting && !interrupting && !recoveringJournal)) {
    throw new WinbinError('INVALID_INPUT', 'Use --inspect <workspace> [attempt-id], --interrupt-stopped <workspace> <attempt-id> <input-sha256>, or --recover-journal-stopped <workspace> <database-sha256> <journal-sha256>.');
  }
  const absolute = resolve(workspace);
  if ((process.platform === 'win32' && absolute.startsWith('\\\\')) ||
      !lstatSync(absolute, { throwIfNoEntry: false })?.isDirectory()) {
    throw new WinbinError('INVALID_INPUT', 'B0 recovery requires an existing local workspace.');
  }
  const root = await safeRoot(absolute);
  const path = join(root, 'construction.sqlite');
  if (inspecting) {
    const ledger = new HistoricalLedger(path, { readOnly: true });
    try {
      const workspaceLocked = Boolean(lstatSync(join(root, historicalWorkspaceLockName), { throwIfNoEntry: false }));
      console.log(JSON.stringify({ schemaVersion: 1, workspaceLocked, attempt: ledger.attempt(id) }));
    } finally { ledger.close(); }
  } else if (recoveringJournal) {
    const release = await acquireHistoricalWorkspaceLock(root);
    let recovered: ReturnType<typeof recoverHotJournal>;
    try { recovered = recoverHotJournal(path, id, input); }
    finally { await release(); }
    console.log(JSON.stringify({ schemaVersion: 1, ...recovered }));
  } else {
    const release = await acquireHistoricalWorkspaceLock(root);
    let recovered: ReturnType<HistoricalLedger['attempt']>;
    try {
      const previous = new HistoricalLedger(path, { readOnly: true });
      try {
        const attempt = previous.attempt(id);
        if (attempt?.status !== 'running' || attempt.inputSha256 !== input) {
          throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'The supplied ID and input digest do not identify a running reservation.');
        }
      } finally { previous.close(); }
      const ledger = new HistoricalLedger(path);
      try {
        ledger.interrupt(id!, input);
        recovered = ledger.attempt(id);
      } finally { ledger.close(); }
    } finally { await release(); }
    console.log(JSON.stringify({ schemaVersion: 1, attempt: recovered }));
  }
} catch (error) {
  const failure = error instanceof WinbinError ? error : hotJournalNeeded(error)
    ? new WinbinError('SNAPSHOT_UNAVAILABLE', 'B0 has a hot rollback journal; inspect and preserve both files before explicit recovery.')
    : new WinbinError('INTERNAL', 'B0 reservation recovery failed.');
  console.error(JSON.stringify(failure.toJSON()));
  process.exitCode = 1;
}
