import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { safeRoot } from '../src/acquisition.js';
import { decodeCatalog, encodeCatalog } from '../src/catalog.js';
import { decodeCheckpoint, encodeCheckpoint } from '../src/checkpoint.js';
import { WinbinError } from '../src/errors.js';
import { readRegularFile } from '../src/preview-files.js';
import { trustedRootSha256, verifyCatalogOffline } from '../src/provenance.js';
import { buildLocalBundle } from '../src/shard.js';

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

if (process.argv.slice(2).join(' ') !== '--offline') {
  console.error('Opt-in required: npm run experiment:m4-trust -- --offline (local rejection proof; no publication or network fetch)');
  process.exitCode = 2;
} else {
  try {
    const root = await safeRoot(resolve('.local/m4'));
    const sourcePath = fileURLToPath(new URL('../../docs/development/evidence/m3-hosted-maintenance.json', import.meta.url));
    const directoryStat = await lstat(dirname(sourcePath));
    if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) throw new WinbinError('INTEGRITY_FAILURE', 'Unsafe source evidence directory');
    const sourceDirectory = await safeRoot(dirname(sourcePath));
    const source = JSON.parse((await readRegularFile(join(sourceDirectory, basename(sourcePath)), 32768)).toString('utf8'));
    if (!source || typeof source !== 'object' || Array.isArray(source) || source.experiment !== 'E-M3-03' ||
        !source.durableState || typeof source.durableState !== 'object' || Array.isArray(source.durableState) ||
        typeof source.durableState.commit !== 'string' || !/^[a-f0-9]{40}$/.test(source.durableState.commit)) {
      throw new WinbinError('INVALID_INPUT', 'Invalid source evidence envelope');
    }
    const checkpoint = decodeCheckpoint(encodeCheckpoint(source.durableState.checkpoint));
    if (source.sourceRevision !== checkpoint.sourceRevision) throw new WinbinError('INTEGRITY_FAILURE', 'Source evidence revision mismatch');
    const rootPath = fileURLToPath(new URL('../../trust/github-2026-12-02.jsonl', import.meta.url));
    const rootsDirectory = await safeRoot(dirname(rootPath));
    const roots = await readRegularFile(join(rootsDirectory, basename(rootPath)), 256 * 1024);
    assert.equal(sha256(roots), trustedRootSha256);
    const run = promisify(execFile);
    const revision = (await run('git', ['rev-parse', 'HEAD'], { timeout: 5000, maxBuffer: 4096, windowsHide: true })).stdout.trim();
    if (!/^[a-f0-9]{40}$/.test(revision)) throw new WinbinError('INTEGRITY_FAILURE', 'Invalid local generator revision');
    const dirty = (await run('git', ['status', '--porcelain'], { timeout: 5000, maxBuffer: 65536, windowsHide: true })).stdout.length !== 0;
    const started = performance.now();
    const draft = await buildLocalBundle(checkpoint, join(root, 'trust-shard-scratch'), revision);
    const malformedBundle = Buffer.from('{}');
    await assert.rejects(verifyCatalogOffline(draft.catalogBytes, malformedBundle, roots, join(root, 'trust-verifier-scratch')),
      error => error instanceof WinbinError && error.code === 'UNSUPPORTED');
    const fixture = decodeCatalog(draft.catalogBytes);
    // Structural dummy IDs exist only for reaching the actual CLI rejection boundary. No release was created or looked up.
    fixture.publication = { state: 'published', repository: 'rcreecy/winbin-mcp', repositoryId: '1480954989',
      release: { id: '1', tag: `data-${fixture.generation}`, immutable: true },
      workflow: { path: '.github/workflows/publish-data.yml', ref: 'refs/heads/main', sha: revision }, assetId: '2' };
    const syntheticCatalog = encodeCatalog(fixture);
    // No executor seam: the installed, version-pinned gh CLI must actually reject this malformed bundle.
    await assert.rejects(verifyCatalogOffline(syntheticCatalog, malformedBundle, roots, join(root, 'trust-verifier-scratch')),
      error => error instanceof WinbinError && error.code === 'INTEGRITY_FAILURE');
    const proof = { experiment: 'E-M4-02', observedAt: new Date().toISOString(), generatorRevision: revision,
      workingTreeDirty: dirty, sourceCheckpointCommit: source.durableState.commit,
      snapshotId: checkpoint.processing.snapshotId, verifier: { name: 'GitHub CLI', version: '2.101.0' },
      trustedRoot: { sha256: sha256(roots), size: roots.length },
      syntheticCatalogSha256: sha256(syntheticCatalog), malformedBundleSha256: sha256(malformedBundle),
      draftRejected: true, draftErrorCode: 'UNSUPPORTED', malformedBundleRejected: true, malformedBundleErrorCode: 'INTEGRITY_FAILURE',
      genuinePositiveAttestationVerified: false, syntheticPublicationFixture: true,
      syntheticIdentifiers: { releaseId: '1', assetId: '2', evidence: 'structural dummy values; no GitHub API lookup or publication' },
      elapsedMs: Math.round(performance.now() - started),
      networkEvidence: 'Local checked-in metadata, pinned roots and local bundle inputs only; no OS network trace recorded.',
      limitations: ['negative_verification_only', 'synthetic_publication_shape', 'no_valid_repository_attestation',
        'no_release_or_asset_API_verification', 'no_production_sync_or_publication_authorization'],
    };
    const reportPath = join(root, 'trust-report.json');
    try {
      const previous = await lstat(reportPath);
      if (!previous.isFile() || previous.isSymbolicLink() || previous.nlink !== 1) throw new WinbinError('INTEGRITY_FAILURE', 'Unsafe previous trust report');
      if (previous.size > 32768) throw new WinbinError('RESOURCE_LIMIT', 'Previous trust report exceeds 32 KiB');
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    const staged = join(root, `.trust-report-${randomUUID()}.tmp`);
    const report = await open(staged, 'wx', 0o600);
    try {
      try { await report.writeFile(JSON.stringify(proof, null, 2) + '\n'); await report.sync(); } finally { await report.close(); }
      await rename(staged, reportPath);
    } finally { await unlink(staged).catch(() => {}); }
    console.log(JSON.stringify(proof, null, 2));
  } catch (error) {
    const safe = error instanceof WinbinError ? error : new WinbinError('INTERNAL', 'Offline trust experiment failed');
    console.error(JSON.stringify(safe.toJSON()));
    process.exitCode = 1;
  }
}
