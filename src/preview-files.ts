import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { link, lstat, open, opendir, realpath, unlink } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { safeRoot } from './acquisition.js';
import { WinbinError } from './errors.js';

const MAX_READ = 8 * 1024 * 1024;
const MAX_DIRECTORY_BYTES = 64 * 1024 * 1024;

function integrity(message: string): never { throw new WinbinError('INTEGRITY_FAILURE', message); }
function safeError(error: unknown, message: string): WinbinError {
  return error instanceof WinbinError ? error : new WinbinError('INTEGRITY_FAILURE', message);
}
function regular(stat: BigIntStats): boolean {
  return stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1n && stat.ino > 0n;
}
function same(left: BigIntStats, right: BigIntStats): boolean {
  return regular(right) && left.dev === right.dev && left.ino === right.ino && left.size === right.size;
}

/** The caller supplies a canonical managed parent; this reads a stable, bounded regular leaf. */
export async function readRegularFile(path: string, maxBytes: number): Promise<Buffer> {
  if (typeof path !== 'string' || path.length === 0 || path.length > 4096 || path.includes('\0') ||
      !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_READ) {
    throw new WinbinError('INVALID_INPUT', 'Invalid managed file read or byte limit.');
  }
  let handle: FileHandle | undefined;
  let bytes: Buffer | undefined;
  let failure: WinbinError | undefined;
  try {
    const before = await lstat(path, { bigint: true });
    if (!regular(before)) return integrity('Managed source is not a singly linked regular file.');
    if (before.size > BigInt(maxBytes)) throw new WinbinError('RESOURCE_LIMIT', 'Managed source exceeds its byte limit.');
    handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    if (!same(before, await handle.stat({ bigint: true }))) return integrity('Managed source changed before reading.');
    const buffer = Buffer.alloc(Number(before.size) + 1);
    let count = 0;
    while (count < buffer.length) {
      const { bytesRead } = await handle.read(buffer, count, buffer.length - count, null);
      if (bytesRead === 0) break;
      count += bytesRead;
      if (count > Number(before.size)) return integrity('Managed source grew during reading.');
    }
    if (count !== Number(before.size) || !same(before, await handle.stat({ bigint: true })) ||
        !same(before, await lstat(path, { bigint: true }))) return integrity('Managed source changed during reading.');
    bytes = Buffer.from(buffer.subarray(0, count));
  } catch (error) { failure = safeError(error, 'Managed source could not be read safely.'); }
  finally {
    try { await handle?.close(); }
    catch { failure = new WinbinError(failure?.code ?? 'INTERNAL', `${failure?.message ?? 'Managed source closure failed.'} Cleanup requires manual inspection.`); }
  }
  if (failure) throw failure;
  return bytes!;
}

function descriptor(name: string): { sha256: string; maxBytes: number } | undefined {
  const catalog = /^catalog-([a-f0-9]{64})\.json$/.exec(name);
  if (catalog) return { sha256: catalog[1]!, maxBytes: 64 * 1024 };
  const shard = /^([a-f0-9]{64})\.sqlite\.gz$/.exec(name);
  return shard ? { sha256: shard[1]!, maxBytes: 2 * 1024 * 1024 } : undefined;
}
async function assertDirectory(path: string, expected: BigIntStats): Promise<void> {
  const current = await lstat(path, { bigint: true });
  if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== expected.dev || current.ino !== expected.ino ||
      await realpath(path) !== path) return integrity('Managed preview directory changed.');
}
async function removeOwned(path: string, expected: BigIntStats, missingOkay: boolean): Promise<void> {
  let stat: BigIntStats;
  try { stat = await lstat(path, { bigint: true }); }
  catch (error) { if (missingOkay && (error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  // A staging object can have two names briefly after atomic publication.
  if (!stat.isFile() || stat.isSymbolicLink() || stat.dev !== expected.dev || stat.ino !== expected.ino || stat.nlink > 2n) {
    return integrity('Managed preview cleanup target changed.');
  }
  await unlink(path);
}

/** Publish hash-named offline preview bytes under a local lock, without replacing existing files. */
export async function publishPreviewBytes(directory: string, name: string, bytes: Buffer): Promise<{ reused: boolean }> {
  if (typeof directory !== 'string' || directory.length === 0 || directory.length > 4096 || directory.includes('\0') ||
      typeof name !== 'string' || !Buffer.isBuffer(bytes)) throw new WinbinError('INVALID_INPUT', 'Invalid managed preview input.');
  const expected = descriptor(name);
  if (!expected) throw new WinbinError('INVALID_INPUT', 'Unsupported managed preview filename.');
  if (bytes.length < 1 || bytes.length > expected.maxBytes) throw new WinbinError('RESOURCE_LIMIT', 'Preview object exceeds its byte limit.');
  // Capture caller bytes before the first await; later mutations cannot change the checked publication.
  const copy = Buffer.from(bytes);
  if (createHash('sha256').update(copy).digest('hex') !== expected.sha256) return integrity('Preview filename does not match its SHA-256.');
  let root: string;
  try { root = await safeRoot(directory); }
  catch (error) { throw safeError(error, 'Managed preview directory is unavailable.'); }
  const rootIdentity = await lstat(root, { bigint: true }).catch(() => integrity('Managed preview directory is unavailable.'));
  const lockPath = join(root, '.preview.lock');
  let lock: FileHandle;
  try { lock = await open(lockPath, 'wx', 0o600); }
  catch { throw new WinbinError('RESOURCE_LIMIT', 'Preview publisher is busy or its lock is unavailable; inspect stale locks before retrying.'); }
  const target = join(root, name);
  const staging = join(root, `.preview-${randomUUID()}.part`);
  let lockIdentity: BigIntStats | undefined;
  let stagingIdentity: BigIntStats | undefined;
  let stagingCreated = false;
  let file: FileHandle | undefined;
  let result: { reused: boolean } | undefined;
  let failure: WinbinError | undefined;
  let cleanupFailure = false;
  try {
    lockIdentity = await lock.stat({ bigint: true });
    if (!regular(lockIdentity)) return integrity('Unsafe preview publisher lock.');
    await assertDirectory(root, rootIdentity);
    let count = 0;
    let used = 0n;
    let exists = false;
    const entries = await opendir(root);
    for await (const entry of entries) {
      if (entry.name === '.preview.lock') continue;
      const allowed = descriptor(entry.name);
      if (!allowed) return integrity('Preview directory contains an unknown entry; inspect before retrying.');
      if (++count > 32) throw new WinbinError('RESOURCE_LIMIT', 'Preview directory exceeds 32 managed objects.');
      const stat = await lstat(join(root, entry.name), { bigint: true });
      if (!regular(stat) || stat.size < 1n) return integrity('Preview directory contains an unsafe object.');
      if (stat.size > BigInt(allowed.maxBytes)) throw new WinbinError('RESOURCE_LIMIT', 'Preview directory contains an oversized object.');
      used += stat.size;
      if (used > BigInt(MAX_DIRECTORY_BYTES)) throw new WinbinError('RESOURCE_LIMIT', 'Preview directory exceeds 64 MiB.');
      if (entry.name === name) exists = true;
    }
    if (exists) {
      if (!(await readRegularFile(target, expected.maxBytes)).equals(copy)) return integrity('Existing preview object differs from its expected bytes.');
      result = { reused: true };
    } else {
      if (count >= 32 || used + BigInt(copy.length) > BigInt(MAX_DIRECTORY_BYTES)) {
        throw new WinbinError('RESOURCE_LIMIT', 'Preview publication exceeds its object or byte quota.');
      }
      await assertDirectory(root, rootIdentity);
      file = await open(staging, 'wx', 0o600);
      stagingCreated = true;
      stagingIdentity = await file.stat({ bigint: true });
      if (!regular(stagingIdentity)) return integrity('Unsafe preview staging object.');
      await assertDirectory(root, rootIdentity);
      await file.writeFile(copy);
      await file.sync();
      await file.close(); file = undefined;
      if (!(await readRegularFile(staging, expected.maxBytes)).equals(copy)) return integrity('Preview staging bytes failed verification.');
      await assertDirectory(root, rootIdentity);
      let reused = false;
      try { await link(staging, target); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; reused = true; }
      await removeOwned(staging, stagingIdentity, false);
      stagingIdentity = undefined;
      stagingCreated = false;
      if (!(await readRegularFile(target, expected.maxBytes)).equals(copy)) return integrity('Published preview object failed verification.');
      result = { reused };
    }
  } catch (error) { failure = safeError(error, 'Managed preview publication failed safely.'); }
  finally {
    try { await file?.close(); } catch { cleanupFailure = true; }
    if (stagingIdentity) {
      try { await assertDirectory(root, rootIdentity); await removeOwned(staging, stagingIdentity, true); }
      catch { cleanupFailure = true; }
    }
    else if (stagingCreated) cleanupFailure = true;
    try { await lock.close(); } catch { cleanupFailure = true; }
    try {
      await assertDirectory(root, rootIdentity);
      if (!lockIdentity) integrity('Preview lock identity could not be established; manual inspection required.');
      const present = await lstat(lockPath, { bigint: true });
      if (!same(lockIdentity, present)) integrity('Preview publisher lock changed; manual inspection required.');
      await removeOwned(lockPath, lockIdentity, false);
    } catch { cleanupFailure = true; }
  }
  if (failure) {
    if (cleanupFailure) throw new WinbinError(failure.code, `${failure.message} Cleanup requires manual inspection.`);
    throw failure;
  }
  if (cleanupFailure) return integrity('Preview cleanup requires manual inspection.');
  return result!;
}
