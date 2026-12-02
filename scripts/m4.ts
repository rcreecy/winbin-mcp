import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { safeRoot } from '../src/acquisition.js';
import { decodeCatalog, requirePublishedCatalog } from '../src/catalog.js';
import { decodeCheckpoint, encodeCheckpoint } from '../src/checkpoint.js';
import { WinbinError } from '../src/errors.js';
import { buildLocalBundle, openLocalBundle } from '../src/shard.js';
import { publishPreviewBytes, readRegularFile } from '../src/preview-files.js';

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

if (process.argv.slice(2).join(' ') !== '--offline') {
  console.error('Opt-in required: npm run experiment:m4 -- --offline (metadata only; no publication or network)');
  process.exitCode = 2;
} else {
  try {
    const root = await safeRoot(resolve('.local/m4'));
    const scratch = join(root, 'scratch');
    const exported = await safeRoot(join(root, 'preview'));
    const sourcePath = fileURLToPath(new URL('../../docs/development/evidence/m3-hosted-maintenance.json', import.meta.url));
    const sourceDirectory = dirname(sourcePath);
    const sourceDirectoryStat = await lstat(sourceDirectory);
    if (!sourceDirectoryStat.isDirectory() || sourceDirectoryStat.isSymbolicLink()) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Unsafe source evidence directory');
    }
    const sourceParent = await safeRoot(sourceDirectory);
    const source = JSON.parse((await readRegularFile(join(sourceParent, basename(sourcePath)), 32768)).toString('utf8'));
    if (!source || typeof source !== 'object' || Array.isArray(source) || source.experiment !== 'E-M3-03' ||
        !source.durableState || typeof source.durableState !== 'object' || Array.isArray(source.durableState) ||
        typeof source.durableState.commit !== 'string' || !/^[a-f0-9]{40}$/.test(source.durableState.commit)) {
      throw new WinbinError('INVALID_INPUT', 'Invalid source evidence envelope');
    }
    const checkpoint = decodeCheckpoint(encodeCheckpoint(source.durableState.checkpoint));
    if (source.sourceRevision !== checkpoint.sourceRevision) throw new WinbinError('INTEGRITY_FAILURE', 'Source evidence revision mismatch');
    const run = promisify(execFile);
    const revision = (await run('git', ['rev-parse', 'HEAD'], { windowsHide: true })).stdout.trim();
    const dirty = (await run('git', ['status', '--porcelain'], { windowsHide: true })).stdout.length !== 0;
    const started = performance.now();
    const first = await buildLocalBundle(checkpoint, scratch, revision);
    const second = await buildLocalBundle(checkpoint, scratch, revision);
    assert.deepEqual(first.sqliteBytes, second.sqliteBytes);
    assert.deepEqual(first.shardBytes, second.shardBytes);
    assert.deepEqual(first.catalogBytes, second.catalogBytes);
    const catalog = decodeCatalog(first.catalogBytes);
    assert.equal(catalog.publication.state, 'unpublished');
    assert.throws(() => requirePublishedCatalog(catalog), error => error instanceof WinbinError && error.code === 'UNSUPPORTED');
    const reader = await openLocalBundle(first, scratch);
    let resolved;
    try {
      resolved = reader.index.resolve({ filename: 'compatctrl.dll' });
      assert.equal(resolved.snapshotId, checkpoint.processing.snapshotId);
      assert.equal(resolved.candidate.id, `sha256:${checkpoint.observation!.content!.sha256}`);
      assert.throws(() => reader.index.ingest(checkpoint.observation!), error => error instanceof WinbinError && error.code === 'UNSUPPORTED');
    } finally { await reader.close(); }
    const catalogHash = sha256(first.catalogBytes);
    await publishPreviewBytes(exported, catalog.shards[0].file, first.shardBytes);
    await publishPreviewBytes(exported, `catalog-${catalogHash}.json`, first.catalogBytes);
    const proof = { experiment: 'E-M4-01', observedAt: new Date().toISOString(), generatorRevision: revision,
      workingTreeDirty: dirty, sourceCheckpointCommit: source.durableState.commit,
      snapshotId: resolved.snapshotId, candidateId: resolved.candidate.id,
      engines: catalog.generator, catalogSha256: catalogHash,
      sqlite: catalog.shards[0].uncompressed, gzip: catalog.shards[0].compressed,
      deterministic: { sqlite: true, gzip: true, catalog: true }, readerMode: 'read_only',
      publication: 'unpublished', catalogPublicationGate: 'rejected_unpublished',
      elapsedMs: Math.round(performance.now() - started), networkRequests: 0,
      networkEvidence: 'Local checked-in metadata and local subprocesses only; no OS network trace recorded.',
      limitations: ['same_runtime_reproducibility', 'single_observation_dataset', 'local_origin_reader_only',
        'no_publisher_provenance_verified', 'no_remote_SQLite_import', 'no_sync_or_publication'],
    };
    const reportPath = join(root, 'report.json');
    try {
      const previous = await lstat(reportPath);
      if (!previous.isFile() || previous.isSymbolicLink() || previous.nlink !== 1) {
        throw new WinbinError('INTEGRITY_FAILURE', 'Unsafe previous offline report');
      }
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    const staged = join(root, `.report-${randomUUID()}.tmp`);
    const report = await open(staged, 'wx', 0o600);
    try {
      try { await report.writeFile(JSON.stringify(proof, null, 2) + '\n'); await report.sync(); } finally { await report.close(); }
      await rename(staged, reportPath);
    } finally { await unlink(staged).catch(() => {}); }
    console.log(JSON.stringify(proof, null, 2));
  } catch (error) {
    const safe = error instanceof WinbinError ? error : new WinbinError('INTERNAL', 'Offline metadata experiment failed');
    console.error(JSON.stringify(safe.toJSON()));
    process.exitCode = 1;
  }
}
