import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { claimHosted, finalizeHosted, readExactCompletedCheckpoint, restoreHosted } from '../src/hosted-maintenance.js';
import { initialCheckpoint, claimCheckpoint, checkpointDigest, finalizeCheckpoint } from '../src/checkpoint.js';
import { packageIdentity } from '../src/package-source.js';
import type { StoredCheckpoint } from '../src/hosted-store.js';
import { WinbinError } from '../src/errors.js';

const context = { sourceRevision: 'a'.repeat(40), owner: { runId: '123', attempt: 1 } };
const now = '2026-12-02T20:00:00.000Z';
const observation = { sourceId: packageIdentity.url, recordId: 'compatctrl.dll', packageSha256: packageIdentity.sha256,
  updateId: packageIdentity.updateId, kb: packageIdentity.kb, filename: 'compatctrl.dll', classification: 'observed' as const,
  content: { sha256: '53395103ac4eccd6174c371d8d397233a7fbf1f440cd206807271703bd1f4160',
    machine: 34404, timestamp: 3755329859, sizeOfImage: 188416, format: 'PE32+' as const } };

function fakeStore(terminal = false) {
  let value: StoredCheckpoint | null = null;
  let writes = 0;
  return {
    read: async () => value,
    append: async (previous: StoredCheckpoint | null, checkpoint: StoredCheckpoint['checkpoint']) => {
      assert.equal(previous?.commit, value?.commit);
      value = { commit: String(++writes).padStart(40, '0'), checkpoint };
      return value;
    },
    priorOwnerTerminal: async () => terminal,
    assertPublicRepository: async () => {},
    get writes() { return writes; },
  };
}

test('claim is durable before work; reducer binds ownership; completed rerun writes nothing', async () => {
  const store = fakeStore();
  const claimed = await claimHosted(store, context, now);
  assert.equal(store.writes, 2); // Discovery followed by the cost-bearing claim.
  assert.equal(claimed.stored.checkpoint.processing.state, 'processing');
  await assert.rejects(finalizeHosted(store, { ...context, owner: { runId: '999', attempt: 1 } }, claimed.stored,
    'success', JSON.stringify({ state: 'processed_partial', observation }), now),
  error => error instanceof WinbinError && error.code === 'INTEGRITY_FAILURE');
  const done = await finalizeHosted(store, context, claimed.stored, 'success', JSON.stringify({ state: 'processed_partial', observation }), now);
  assert.equal(done.checkpoint.processing.state, 'processed_partial');
  const reused = await claimHosted(store, { ...context, owner: { runId: '124', attempt: 1 } }, now);
  assert.equal(reused.reused, true);
  assert.equal(store.writes, 3);
});

test('failed jobs never promote a success assertion; malformed output persists only a safe failure', async () => {
  for (const [status, body, expected] of [
    ['failure', JSON.stringify({ state: 'processed_partial', observation }), 'INTERNAL'],
    ['success', '{"secret":"never persist"}', 'INTEGRITY_FAILURE'],
    ['failure', '', 'INTERNAL'],
    ['success', 'x'.repeat(16385), 'RESOURCE_LIMIT'],
    ['failure', JSON.stringify({ state: 'failed', errorCode: 'NETWORK_FAILURE' }), 'NETWORK_FAILURE'],
  ]) {
    const store = fakeStore();
    const claimed = await claimHosted(store, context, now);
    const failed = await finalizeHosted(store, context, claimed.stored, status!, body!, now);
    assert.equal(failed.checkpoint.processing.state, 'failed');
    assert.equal(failed.checkpoint.processing.errorCode, expected);
    assert.ok(!JSON.stringify(failed).includes('never persist'));
    const retry = await claimHosted(store, { ...context, owner: { runId: '124', attempt: 1 } }, now);
    assert.equal(retry.stored.checkpoint.processing.attempts, 2);
    await assert.rejects(finalizeHosted(store, context, claimed.stored, 'failure', '', now));
  }
});

test('an interrupted owner must be verified terminal before recovery', async () => {
  const store = fakeStore();
  await claimHosted(store, context, now);
  await assert.rejects(claimHosted(store, { ...context, owner: { runId: '124', attempt: 1 } }, now));
  assert.equal(store.writes, 2);
});

test('recovery binds the terminal check to the predecessor workflow revision', async () => {
  const store = fakeStore();
  await claimHosted(store, context, now);
  const successor = { sourceRevision: 'b'.repeat(40), owner: { runId: '124', attempt: 1 } };
  const calls: unknown[][] = [];
  const checking = (terminal: boolean) => ({
    ...store,
    priorOwnerTerminal: async (...args: unknown[]) => {
      calls.push(args);
      return terminal && args[1] === context.sourceRevision;
    },
  });
  await assert.rejects(claimHosted(checking(false), successor, now));
  assert.equal(store.writes, 2);
  const recovered = await claimHosted(checking(true), successor, now);
  assert.deepEqual(calls, [[context.owner, context.sourceRevision], [context.owner, context.sourceRevision]]);
  assert.equal(recovered.stored.checkpoint.processing.attempts, 2);
  assert.equal(recovered.stored.checkpoint.sourceRevision, successor.sourceRevision);
});

test('validated JSON restores fresh SQLite without package bytes or a processing callback', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-hosted-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const initial = initialCheckpoint(context.sourceRevision, context.owner);
  const claimed = claimCheckpoint(initial, checkpointDigest(initial), context.sourceRevision, context.owner, now)!;
  const successTime = '2026-12-02T20:00:01.000Z';
  const completed = finalizeCheckpoint(claimed, checkpointDigest(claimed), { state: 'processed_partial', observation }, successTime);
  const commit = 'b'.repeat(40);
  const digest = checkpointDigest(completed);
  let policyChecked = false;
  let readCount = 0;
  let current: StoredCheckpoint | null = null;
  const store = {
    assertPublicRepository: async () => { policyChecked = true; },
    read: async () => {
      assert.ok(policyChecked);
      readCount++;
      return current;
    },
  };
  const invalidInput = (error: unknown) => error instanceof WinbinError && error.code === 'INVALID_INPUT';
  const unavailable = (error: unknown) => error instanceof WinbinError && error.code === 'SNAPSHOT_UNAVAILABLE';
  await assert.rejects(readExactCompletedCheckpoint(store, 'main', digest), invalidInput);
  await assert.rejects(readExactCompletedCheckpoint(store, commit, ''), invalidInput);
  assert.equal(readCount, 0);
  assert.equal(policyChecked, false);
  await assert.rejects(readExactCompletedCheckpoint(store, commit, digest), unavailable);
  current = { commit, checkpoint: claimed };
  await assert.rejects(readExactCompletedCheckpoint(store, commit, checkpointDigest(claimed)), unavailable);
  current = { commit: 'c'.repeat(40), checkpoint: completed };
  await assert.rejects(readExactCompletedCheckpoint(store, commit, digest), unavailable);
  current = { commit, checkpoint: completed };
  await assert.rejects(readExactCompletedCheckpoint(store, commit, 'd'.repeat(64)), unavailable);
  const exact = await readExactCompletedCheckpoint(store, commit, digest);
  assert.deepEqual(exact, current);
  const restored = await restoreHosted(exact.checkpoint, root);
  assert.equal(restored.observations, 1);
  assert.equal(restored.snapshotId, completed.processing.snapshotId);
  assert.equal(restored.processingLastAttemptAt, now);
  assert.equal(restored.processingLastSuccessAt, successTime);
  assert.deepEqual(await restoreHosted(completed, root), restored);
});

test('restore-only entrypoint rejects an unreviewed source or credential before touching the store', () => {
  const script = fileURLToPath(new URL('../scripts/hosted.js', import.meta.url));
  const env = {
    ...process.env, GH_TOKEN: '', GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REPOSITORY: 'rcreecy/winbin-mcp', GITHUB_REF: 'refs/heads/main', GITHUB_SHA: context.sourceRevision,
    GITHUB_RUN_ID: context.owner.runId, GITHUB_RUN_ATTEMPT: String(context.owner.attempt),
  };
  for (const input of [
    { EXPECTED_SOURCE: 'b'.repeat(40), GH_TOKEN: '' },
    { EXPECTED_SOURCE: context.sourceRevision, GH_TOKEN: 'inert-credential-sentinel' },
  ]) {
    const result = spawnSync(process.execPath, [script, 'restore-only', '--live'],
      { env: { ...env, ...input }, encoding: 'utf8', timeout: 5000, maxBuffer: 16 * 1024 });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    const error: unknown = JSON.parse(result.stderr);
    assert.deepEqual(error, { code: 'INVALID_INPUT',
      message: 'Restore-only requires the exact reviewed workflow revision and no control credential', retryable: false });
  }
});
