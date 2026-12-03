// Opt-in negative proof for the currently absent data-1 release. No signing, publication or Microsoft acquisition.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { safeRoot } from '../src/acquisition.js';
import { WinbinError } from '../src/errors.js';
import { readRegularFile } from '../src/preview-files.js';
import { syncPublishedMetadata } from '../src/publication-client.js';
import { GenerationStore } from '../src/sync.js';

if (process.argv.slice(2).join(' ') !== '--live') {
  console.error('Opt-in required: node dist/scripts/m4-native-client.js --live (fixed native API negative proof).');
  process.exitCode = 2;
} else {
  try {
    const run = promisify(execFile);
    const command = { windowsHide: true, timeout: 5000, maxBuffer: 16384 };
    const revision = (await run('git', ['rev-parse', 'HEAD'], command)).stdout.trim();
    assert.match(revision, /^[a-f0-9]{40}$/);
    const dirty = (await run('git', ['status', '--porcelain'], command)).stdout.length !== 0;
    const parent = await safeRoot(resolve('.local/m4'));
    const root = join(parent, `native-bridge-${revision}`);
    try { await lstat(root); throw new WinbinError('RESOURCE_LIMIT', 'Proof state already exists; inspect it before another attempt.'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    const roots = await readRegularFile(resolve('trust/github-2026-12-02.jsonl'), 256 * 1024);
    const store = await GenerationStore.open(join(root, 'store'));
    await store.configurePolicy({ mode: 'full' });
    const scratch = join(root, 'client');
    const started = performance.now();
    await assert.rejects(syncPublishedMetadata(store, roots, scratch),
      error => error instanceof WinbinError && error.code === 'UPSTREAM_UNAVAILABLE');
    const status = await store.status();
    assert.equal(status.currentGeneration, null);
    assert.equal(status.stale, true);
    assert.equal(status.lastErrorCode, 'UPSTREAM_UNAVAILABLE');
    await assert.rejects(lstat(scratch), (error: NodeJS.ErrnoException) => error.code === 'ENOENT');
    await store.configurePolicy({ mode: 'offline' });
    await assert.rejects(syncPublishedMetadata(store, roots, scratch),
      error => error instanceof WinbinError && error.code === 'OFFLINE');
    await assert.rejects(lstat(scratch), (error: NodeJS.ErrnoException) => error.code === 'ENOENT');
    console.log(JSON.stringify({ experiment: 'E-M4-08-NATIVE', observedAt: new Date().toISOString(),
      sourceRevision: revision, workingTreeDirty: dirty, engines: { node: process.version, sqlite: process.versions.sqlite },
      source: 'native fixed credential-free public GitHub API; data-1 only',
      result: 'UPSTREAM_UNAVAILABLE', currentGeneration: status.currentGeneration, stale: status.stale,
      lastErrorCode: status.lastErrorCode, scratchCreated: false, offlineRejected: true,
      elapsedMs: Math.round(performance.now() - started),
      limitations: ['Negative absent-release proof only; no published v2 signature, documents or shard accepted.',
        'Offline no-network behavior follows the exercised store gate; no OS network trace recorded.',
        'Positive native/store integration tests use synthetic API and verifier fixtures.'],
    }, null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, code: error instanceof WinbinError ? error.code : 'INTERNAL',
      message: 'Native client proof failed; inspect retained local state. No automatic retry or deletion.' }));
    process.exitCode = 1;
  }
}
