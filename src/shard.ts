import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdtemp, open, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { safeRoot } from './acquisition.js';
import { decodeCatalog, encodeCatalog } from './catalog.js';
import type { Catalog } from './catalog.js';
import { decodeCheckpoint, encodeCheckpoint } from './checkpoint.js';
import type { Checkpoint } from './checkpoint.js';
import { WinbinError } from './errors.js';
import { LocalIndex } from './index.js';

const MAX_SQLITE_BYTES = 8 * 1024 * 1024;
const MAX_SHARD_BYTES = 2 * 1024 * 1024;
const MAX_CATALOG_BYTES = 64 * 1024;
const PREFIX = 'winbin-shard-';

export interface LocalBundle {
  readonly catalogBytes: Buffer;
  readonly sqliteBytes: Buffer;
  readonly shardBytes: Buffer;
}
interface LocalOrigin {
  catalog: string;
  sqlite: string;
  shard: string;
}
// This local runtime capability is deliberately not serializable publication trust.
const origins = new WeakMap<LocalBundle, LocalOrigin>();

/** Transfer a same-runtime origin into private bounded copies; hashes/JSON alone never create this capability. */
export function captureLocalBundle(bundle: LocalBundle): LocalBundle {
  const origin = bundle && origins.get(bundle);
  if (!origin) throw new WinbinError('UNSUPPORTED', 'A same-runtime local bundle origin is required.');
  const catalog = bundle.catalogBytes, sqlite = bundle.sqliteBytes, shard = bundle.shardBytes;
  if (![catalog, sqlite, shard].every(Buffer.isBuffer)) throw new WinbinError('INTEGRITY_FAILURE', 'Invalid local bundle buffers.');
  if (catalog.length > MAX_CATALOG_BYTES || sqlite.length > MAX_SQLITE_BYTES || shard.length > MAX_SHARD_BYTES) throw new WinbinError('RESOURCE_LIMIT', 'Local bundle capture exceeds byte limits.');
  const copy = Object.freeze({ catalogBytes: Buffer.from(catalog), sqliteBytes: Buffer.from(sqlite), shardBytes: Buffer.from(shard) });
  if (sha256(copy.catalogBytes) !== origin.catalog || sha256(copy.sqliteBytes) !== origin.sqlite || sha256(copy.shardBytes) !== origin.shard) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Captured bytes differ from their generated local origin.');
  }
  origins.set(copy, { ...origin }); return copy;
}

function sha256(bytes: Buffer): string { return createHash('sha256').update(bytes).digest('hex'); }
function integrity(message: string): never { throw new WinbinError('INTEGRITY_FAILURE', message); }
function limit(): never { throw new WinbinError('RESOURCE_LIMIT', 'Local shard exceeds its resource limits'); }

async function temporary(scratchRoot: string): Promise<{ root: string; path: string }> {
  const root = await safeRoot(scratchRoot);
  return { root, path: await mkdtemp(join(root, PREFIX)) };
}
async function removeTemporary(temp: { root: string; path: string }): Promise<void> {
  const target = resolve(temp.path);
  if (dirname(target) !== temp.root || !basename(target).startsWith(PREFIX)) return integrity('Unsafe local shard cleanup path');
  let stat;
  try { stat = await lstat(target); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(target) !== target) return integrity('Local shard temporary directory changed');
  await rm(target, { recursive: true });
}
async function readSqlite(path: string): Promise<Buffer> {
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink !== 1) return integrity('Unsafe generated SQLite file');
    if (stat.size < 1 || stat.size > MAX_SQLITE_BYTES) return limit();
    const bytes = Buffer.alloc(stat.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const { bytesRead } = await handle.read(bytes, count, bytes.length - count);
      if (bytesRead === 0) break;
      count += bytesRead;
    }
    if (count !== stat.size || (await handle.stat()).size !== stat.size) return integrity('Generated SQLite changed during read');
    return Buffer.from(bytes.subarray(0, count));
  } finally { await handle.close(); }
}
function checkIndex(index: LocalIndex, snapshotId: string): void {
  const status = index.status();
  if (status.snapshotId !== snapshotId || status.observationCount !== 1 ||
      status.artifactCount !== 1 || status.provisionalCount !== 0) return integrity('Local shard does not match its single-observation snapshot');
}

/** Build only the validated local M3 dataset; this does not attest or publish it. */
export async function buildLocalBundle(checkpoint: Checkpoint, scratchRoot: string,
  generatorRevision: string, generation = 1): Promise<LocalBundle> {
  if (typeof generatorRevision !== 'string' || !/^[a-f0-9]{40}$/.test(generatorRevision) ||
      !Number.isSafeInteger(generation) || generation < 1 || generation > 1_000_000) {
    throw new WinbinError('INVALID_INPUT', 'Invalid local shard revision or generation');
  }
  const source = decodeCheckpoint(encodeCheckpoint(checkpoint));
  if (source.processing.state !== 'processed_partial' || source.observation === null ||
      source.observation.classification !== 'observed' || source.processing.snapshotId === null || source.processing.lastSuccessAt === null) {
    throw new WinbinError('INCOMPLETE_IDENTITY', 'Local shard requires the completed one-observation checkpoint');
  }
  const sqliteVersion = process.versions.sqlite;
  const zlibVersion = process.versions.zlib;
  if (!sqliteVersion || !zlibVersion) throw new WinbinError('UNSUPPORTED', 'Runtime engine versions are unavailable');
  const temp = await temporary(scratchRoot);
  let index: LocalIndex | undefined;
  let sqliteBytes: Buffer;
  try {
    const path = join(temp.path, 'metadata.sqlite');
    index = new LocalIndex(path);
    index.ingest(source.observation);
    checkIndex(index, source.processing.snapshotId);
    index.close(); index = undefined;
    sqliteBytes = await readSqlite(path);
  } finally {
    try { index?.close(); } finally { await removeTemporary(temp); }
  }
  let shardBytes: Buffer;
  try { shardBytes = gzipSync(sqliteBytes, { level: 9, maxOutputLength: MAX_SHARD_BYTES }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') return limit();
    throw new WinbinError('INTERNAL', 'Local gzip generation failed');
  }
  if (shardBytes.length < 18 || shardBytes.length > MAX_SHARD_BYTES || sqliteBytes.length > shardBytes.length * 128) return limit();
  if (shardBytes[0] !== 0x1f || shardBytes[1] !== 0x8b || shardBytes[2] !== 8 || shardBytes[3] !== 0) {
    throw new WinbinError('UNSUPPORTED', 'Generated gzip header cannot be normalized');
  }
  // RFC 1952: MTIME=0 means unavailable; OS=255 means unknown. FLG=0 has no header CRC.
  shardBytes.writeUInt32LE(0, 4);
  shardBytes[9] = 255;
  const sqliteDigest = sha256(sqliteBytes);
  const shardDigest = sha256(shardBytes);
  const catalog: Catalog = {
    schemaVersion: 1, generation, minimumClientVersion: '0.0.0', sourceCompletedAt: source.processing.lastSuccessAt,
    generator: { revision: generatorRevision, sourceRevision: source.sourceRevision,
      nodeVersion: process.version, sqliteVersion, zlibVersion },
    coverage: { scope: 'windows-11-24h2-x64', state: 'processed_partial', packages: 1,
      observations: 1, globalDenominator: null, sourceFreshness: 'unknown' },
    shards: [{ id: 'windows-11-24h2-x64', snapshotId: source.processing.snapshotId,
      compression: 'gzip', file: `${shardDigest}.sqlite.gz`,
      compressed: { sha256: shardDigest, size: shardBytes.length },
      uncompressed: { sha256: sqliteDigest, size: sqliteBytes.length } }],
    publication: { state: 'unpublished', repository: 'rcreecy/winbin-mcp', repositoryId: '1480954989',
      release: null, workflow: null, assetId: null },
  };
  const catalogBytes = encodeCatalog(catalog);
  const bundle: LocalBundle = Object.freeze({ catalogBytes, sqliteBytes, shardBytes });
  origins.set(bundle, { catalog: sha256(catalogBytes), sqlite: sqliteDigest, shard: shardDigest });
  return bundle;
}

/** Open only a same-runtime local build. Hashes alone never authorize imported SQLite. */
export async function openLocalBundle(bundle: LocalBundle, scratchRoot: string): Promise<{ index: LocalIndex; close(): Promise<void> }> {
  if (typeof bundle !== 'object' || bundle === null || !origins.has(bundle)) {
    throw new WinbinError('UNSUPPORTED', 'Only bundles built by this local runtime can be opened');
  }
  const original = origins.get(bundle)!;
  if (!Buffer.isBuffer(bundle.catalogBytes) || !Buffer.isBuffer(bundle.sqliteBytes) || !Buffer.isBuffer(bundle.shardBytes)) return integrity('Invalid local bundle buffers');
  if (bundle.catalogBytes.length > MAX_CATALOG_BYTES || bundle.sqliteBytes.length > MAX_SQLITE_BYTES ||
      bundle.shardBytes.length > MAX_SHARD_BYTES) return limit();
  // Copy before the first await so later caller mutations cannot change checked bytes.
  const catalogBytes = Buffer.from(bundle.catalogBytes);
  const sqliteBytes = Buffer.from(bundle.sqliteBytes);
  const shardBytes = Buffer.from(bundle.shardBytes);
  if (sha256(catalogBytes) !== original.catalog || sha256(sqliteBytes) !== original.sqlite || sha256(shardBytes) !== original.shard) {
    return integrity('Local bundle bytes differ from their generated origin');
  }
  const catalog = decodeCatalog(catalogBytes);
  const descriptor = catalog.shards[0];
  if (catalog.publication.state !== 'unpublished' || descriptor.compressed.sha256 !== original.shard ||
      descriptor.compressed.size !== shardBytes.length || descriptor.uncompressed.sha256 !== original.sqlite ||
      descriptor.uncompressed.size !== sqliteBytes.length || sqliteBytes.length > shardBytes.length * 128) {
    return integrity('Local bundle catalog does not bind its generated bytes');
  }
  let expanded: Buffer;
  try { expanded = gunzipSync(shardBytes, { maxOutputLength: MAX_SQLITE_BYTES }); }
  catch { return integrity('Local bundle gzip failed bounded validation'); }
  if (!expanded.equals(sqliteBytes) || sha256(expanded) !== descriptor.uncompressed.sha256) return integrity('Expanded local shard differs from its expected SQLite bytes');
  const temp = await temporary(scratchRoot);
  let index: LocalIndex | undefined;
  try {
    const path = join(temp.path, 'metadata.sqlite');
    await writeFile(path, expanded, { flag: 'wx', mode: 0o600 });
    index = new LocalIndex(path, { readOnly: true });
    checkIndex(index, descriptor.snapshotId);
    const opened = index;
    let closed = false;
    return { index: opened, close: async () => {
      if (closed) return;
      closed = true;
      try { opened.close(); } finally { await removeTemporary(temp); }
    } };
  } catch (error) {
    try { index?.close(); } finally { await removeTemporary(temp); }
    throw error;
  }
}
