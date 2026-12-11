import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { reserveV2SigningApproval } from '../src/v2-signing-approval.js';
import type { V2ApprovalReservation } from '../src/v2-signing-approval.js';

const hash = (input: Buffer | string) => createHash('sha256').update(input).digest('hex');
const attempt = {
  repositoryId: '1480954989',
  workflowRef: 'rcreecy/winbin-mcp/.github/workflows/publish-data.yml@refs/heads/main',
  workflowSha: 'a'.repeat(40),
  profile: 'v2-reviewed-candidate',
  job: 'attest',
  subject: 'catalog.json',
  subjectSha256: 'b'.repeat(64),
  reviewSha256: 'c'.repeat(64),
  sourceRevision: 'a'.repeat(40),
  releaseId: '101',
  shardAssetId: '102',
  runId: '103',
  runAttempt: 1,
  requesterPrincipalId: '104',
};
const approval = {
  environment: 'v2-signing-approval',
  environmentId: '201',
  approvalRecordId: 'fixture-202',
  decision: 'approved',
  approverPrincipalId: '203',
  bindingSha256: hash(JSON.stringify(attempt)),
  approvedAt: '2026-12-11T00:00:00.000Z',
  expiresAt: '2026-12-11T00:01:00.000Z',
};
const policy = { environmentId: '201', reviewerPrincipalIds: ['203'], maxValidityMs: 60_000 };
const now = () => Date.parse('2026-12-11T00:00:30.000Z');
const encode = (candidate = attempt, evidence = approval) => Buffer.from(JSON.stringify({ schemaVersion: 1, attempt: candidate, approval: evidence }));
const unused = async () => { throw new Error('Invalid input must not reserve the attempt'); };

test('independent approval claims a run attempt at most once, including concurrent use and receipt reissue', async () => {
  const used = new Set<string>();
  const claim = async ({ attemptKey }: V2ApprovalReservation) => {
    if (used.has(attemptKey)) return false;
    used.add(attemptKey);
    return true;
  };
  const results = await Promise.allSettled([
    reserveV2SigningApproval(encode(), attempt, approval, policy, now, claim),
    reserveV2SigningApproval(encode(), attempt, approval, policy, now, claim),
  ]);
  const accepted = results.find(result => result.status === 'fulfilled');
  assert.equal(accepted?.value.receiptSha256, hash(encode()));
  assert.equal(accepted?.value.expiresAt, approval.expiresAt);
  assert.equal(results.filter(result => result.status === 'rejected').length, 1);
  const reissued = { ...approval, approvalRecordId: 'fixture-reissued' };
  await assert.rejects(reserveV2SigningApproval(encode(attempt, reissued), attempt, reissued, policy, now, claim),
    { code: 'SNAPSHOT_UNAVAILABLE' });
  assert.equal(used.size, 1);
});

test('missing, malformed, mismatched or unauthorized approval lacks a usable reservation', async () => {
  const changedAttempts = [
    { reviewSha256: 'd'.repeat(64) }, { sourceRevision: 'e'.repeat(40) }, { releaseId: '301' }, { shardAssetId: '302' },
    { runId: '303' }, { runAttempt: 2 }, { workflowRef: 'other-workflow' }, { profile: 'v1-unpublished-build' },
    { job: 'build' }, { subject: 'other.json' }, { subjectSha256: 'e'.repeat(64) },
  ];
  for (const change of changedAttempts) {
    await assert.rejects(reserveV2SigningApproval(encode(), { ...attempt, ...change }, approval, policy, now, unused),
      { code: 'INTEGRITY_FAILURE' });
  }
  const unobserved = { ...approval, approvalRecordId: 'caller-proposed-id' };
  const self = { ...approval, approverPrincipalId: attempt.requesterPrincipalId };
  const changed = { ...attempt, releaseId: '301' };
  for (const [bytes, expected, observed, configured] of [
    [null, attempt, approval, policy],
    [Buffer.alloc(4097), attempt, approval, policy],
    [Buffer.concat([Buffer.from(' '), encode()]), attempt, approval, policy],
    [encode(), attempt, null, policy],
    [encode(), attempt, { ...approval, decision: 'rejected' }, policy],
    [encode(attempt, unobserved), attempt, approval, policy],
    [encode(attempt, self), attempt, self, { ...policy, reviewerPrincipalIds: [attempt.requesterPrincipalId] }],
    [encode(), attempt, approval, { ...policy, reviewerPrincipalIds: ['204'] }],
    [encode(), attempt, approval, { ...policy, environmentId: '204' }],
    [encode(changed), changed, approval, policy],
  ] as const) {
    await assert.rejects(reserveV2SigningApproval(bytes, expected, observed, configured, now, unused), { code: 'INTEGRITY_FAILURE' });
  }
});

test('future, stale, overlong and uncertain reservations fail closed', async () => {
  for (const timestamp of [Date.parse(approval.approvedAt) - 1, Date.parse(approval.expiresAt) + 1, NaN]) {
    await assert.rejects(reserveV2SigningApproval(encode(), attempt, approval, policy, () => timestamp, unused),
      { code: 'SNAPSHOT_UNAVAILABLE' });
  }
  await assert.rejects(reserveV2SigningApproval(encode(), attempt, approval, { ...policy, maxValidityMs: 59_999 }, now, unused),
    { code: 'SNAPSHOT_UNAVAILABLE' });
  let time = now();
  await assert.rejects(reserveV2SigningApproval(encode(), attempt, approval, policy, () => time, async () => {
    time = Date.parse(approval.expiresAt) + 1;
    return true;
  }), { code: 'SNAPSHOT_UNAVAILABLE' });
  await assert.rejects(reserveV2SigningApproval(encode(), attempt, approval, policy, now, async () => { throw new Error('private backend'); }),
    { code: 'SNAPSHOT_UNAVAILABLE', message: 'Signing approval reservation status is uncertain.' });
});
