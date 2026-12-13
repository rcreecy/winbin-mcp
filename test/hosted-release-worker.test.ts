import assert from 'node:assert/strict';
import test from 'node:test';
import { claimReleaseState, finishReleaseState, initialReleaseState, projectHostedReleaseCheck, releaseStateDigest } from '../src/hosted-release-check.js';
import { verifyScheduledReleaseProof } from '../src/hosted-release-proof.js';
import { createHostedReleaseWorker } from '../src/hosted-release-worker.js';

const context = { owner: { runId: '12345', attempt: 1 }, sourceRevision: 'a'.repeat(40) };
const policy = 'b'.repeat(64);
const commit = 'c'.repeat(40);
const now = '2026-12-02T12:00:01.000Z';
const initial = initialReleaseState();
const claim = { ...context, policySha256: policy, predecessorSha256: releaseStateDigest(initial),
  startedAt: '2026-12-02T12:00:00.000Z', expiresAt: '2026-12-02T12:00:20.000Z' };
const checkpoint = claimReleaseState(initial, claim, policy)!;
const page = Buffer.from('<details><summary><strong>Version 24H2 (OS build 26100)</strong></summary>' +
  "<table id='historyTable_1'><tr><th>Header</th></tr>" +
  '<tr><td>Channel</td><td>Update</td><td>2026-12-01</td><td>26100.1000</td><td><a>KB5000001</a></td></tr></table></details>');

test('release worker checks the current durable owner, caps capture to the claim, and returns only the projected receipt', async () => {
  const store = { assertPublicRepository: async () => {}, read: async () => ({ commit, checkpoint }) };
  let requests = 0;
  const capture = (remaining: number) => async () => {
    assert.equal(remaining, 19_000);
    requests++;
    return { bytes: page, contentType: 'text/html', retrievedAt: now };
  };
  const worker = createHostedReleaseWorker(store, async () => policy, () => now, capture);
  const receipt = await worker(commit, context);
  assert.equal(receipt.releases[0]?.kb, 'KB5000001');
  assert.equal(receipt.sourceBytes, page.length);
  assert.equal(JSON.stringify(receipt).includes('<table'), false);
  await assert.rejects(worker(commit, context), /already spent/);
  await assert.rejects(createHostedReleaseWorker(store, async () => policy, () => now, capture)(commit,
    { ...context, owner: { ...context.owner, attempt: 2 } }), /does not own/);
  await assert.rejects(createHostedReleaseWorker(store, async () => policy, () => claim.expiresAt, capture)(commit, context),
    /no longer current/);
  assert.equal(requests, 1);
  let reads = 0;
  await assert.rejects(createHostedReleaseWorker(store, async () => ++reads < 3 ? policy : null, () => now, capture)(commit, context),
    /no longer current/);
  assert.equal(requests, 2);
});

test('scheduled evidence requires successful scheduled job identities and the exact verified durable result', () => {
  const metadata = { id: Number(context.owner.runId), head_sha: context.sourceRevision, head_branch: 'main',
    path: '.github/workflows/maintenance.yml', run_attempt: 1, event: 'schedule', status: 'completed', conclusion: 'success' };
  const receipt = projectHostedReleaseCheck(claim, page, now);
  const completion = '2026-12-02T12:00:02.000Z';
  const stored = { commit, checkpoint: finishReleaseState(checkpoint, policy, JSON.stringify(receipt), completion) };
  const jobs = { jobs: [
    { id: 1, name: 'release-claim', conclusion: 'success', started_at: '2026-12-02T12:00:00Z', completed_at: '2026-12-02T12:00:00Z' },
    { id: 2, name: 'release-worker', conclusion: 'success', started_at: '2026-12-02T12:00:01Z', completed_at: '2026-12-02T12:00:01Z' },
    { id: 3, name: 'release-finalize', conclusion: 'success', started_at: '2026-12-02T12:00:02Z', completed_at: '2026-12-02T12:00:02Z' },
    { id: 4, name: 'worker', conclusion: 'skipped', started_at: null, completed_at: null },
  ] };
  const proof = verifyScheduledReleaseProof(context.owner.runId, policy, metadata, jobs, stored);
  assert.equal(proof.checkedAt, completion);
  assert.equal(proof.vendorDeclarations, 1);
  assert.equal(proof.packageDenominator, null);
  assert.equal(proof.publicationVerified, false);
  assert.equal(JSON.stringify(proof).includes('KB5000001'), false);
  for (const changed of [{ ...metadata, event: 'workflow_dispatch' }, { ...metadata, run_attempt: 2 }]) {
    assert.throws(() => verifyScheduledReleaseProof(context.owner.runId, policy, changed, jobs, stored), /same completed check/);
  }
  assert.throws(() => verifyScheduledReleaseProof(context.owner.runId, 'e'.repeat(64), metadata, jobs, stored), /same completed check/);
  assert.throws(() => verifyScheduledReleaseProof(context.owner.runId, policy, metadata, jobs, { commit, checkpoint }), /same completed check/);
  assert.throws(() => verifyScheduledReleaseProof(context.owner.runId, policy, metadata,
    { jobs: jobs.jobs.map(job => job.id === 2 ? { ...job, started_at: '2026-12-02T12:00:03Z' } : job) }, stored), /same completed check/);
});
