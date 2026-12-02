import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { initialCheckpoint, encodeCheckpoint, decodeCheckpoint, checkpointDigest, claimCheckpoint, finalizeCheckpoint } from '../src/checkpoint.js';
import type { Checkpoint, CheckpointOutcome } from '../src/checkpoint.js';
import { WinbinError } from '../src/errors.js';
import { LocalIndex } from '../src/index.js';
import type { IndexObservation } from '../src/index.js';
import { packageIdentity } from '../src/package-source.js';
import { releaseRegistry } from '../src/maintenance.js';

const revision = '1'.repeat(40);
const owner = { runId: '123456789', attempt: 1 };
const startedAt = '2026-12-02T12:00:00.000Z';
const endedAt = '2026-12-02T12:00:01.000Z';
function error(code: string) { return (value: unknown) => value instanceof WinbinError && value.code === code; }
function observation(): IndexObservation {
  return { sourceId: packageIdentity.url, recordId: 'compatctrl.dll', packageSha256: packageIdentity.sha256,
    updateId: packageIdentity.updateId, kb: packageIdentity.kb, filename: 'compatctrl.dll',
    content: { sha256: '53395103ac4eccd6174c371d8d397233a7fbf1f440cd206807271703bd1f4160',
      machine: 34404, timestamp: 3755329859, sizeOfImage: 188416, format: 'PE32+' }, classification: 'observed' };
}
function initial(): Checkpoint { return initialCheckpoint(revision, owner); }
function claim(previous = initial()): Checkpoint {
  return claimCheckpoint(previous, checkpointDigest(previous), revision, owner, startedAt)!;
}
function success(): Checkpoint {
  const claimed = claim();
  return finalizeCheckpoint(claimed, checkpointDigest(claimed), { state: 'processed_partial', observation: observation() }, endedAt);
}

test('initial fixed-package checkpoint uses canonical bytes and deterministic content digest', () => {
  const value = initial();
  const bytes = encodeCheckpoint(value);
  assert.equal(value.packageId, releaseRegistry.packageId);
  assert.equal(value.generation, 0); assert.equal(value.previousDigest, null);
  assert.equal(value.processing.state, 'discovered'); assert.equal(value.processing.attempts, 0);
  assert.equal(value.processing.lastAttemptAt, null); assert.equal(value.observation, null);
  assert.deepEqual(decodeCheckpoint(bytes), value);
  assert.equal(bytes.at(-1), 10); assert.notEqual(bytes.at(-2), 10);
  assert.equal(checkpointDigest(value), createHash('sha256').update(bytes).digest('hex'));
  const reordered = Object.fromEntries(Object.entries(value).reverse());
  reordered.owner = Object.fromEntries(Object.entries(value.owner).reverse());
  reordered.processing = Object.fromEntries(Object.entries(value.processing).reverse());
  assert.deepEqual(encodeCheckpoint(reordered), bytes);
  assert.ok(bytes.length < 16 * 1024);
});

test('decode rejects malformed, noncanonical, duplicate-key, and oversized JSON before use', () => {
  const value = initial();
  const encoded = encodeCheckpoint(value);
  const duplicate = encoded.toString('utf8').replace('"schemaVersion":1', '"schemaVersion":0,"schemaVersion":1');
  for (const text of ['{', encoded.toString('utf8').trimEnd(), `${encoded.toString('utf8')}\n`,
    `${JSON.stringify(value, null, 2)}\n`, duplicate, ` ${encoded.toString('utf8')}`]) {
    assert.throws(() => decodeCheckpoint(Buffer.from(text)), error('INTEGRITY_FAILURE'));
  }
  assert.throws(() => decodeCheckpoint(Buffer.alloc(16 * 1024 + 1, 32)), error('RESOURCE_LIMIT'));
  assert.throws(() => decodeCheckpoint('wrong type' as unknown as Buffer), error('INVALID_INPUT'));
});

test('schema and every owner/processing primitive are strict and unknown secret fields are rejected', () => {
  const base = initial();
  assert.throws(() => encodeCheckpoint({ ...base, schemaVersion: 2 }), error('INCOMPATIBLE_SCHEMA'));
  for (const change of [{ generation: -1 }, { generation: 1.1 }, { generation: 1_000_001 },
    { generation: '0' }, { previousDigest: 'A'.repeat(64) }, { packageId: 'different package' },
    { sourceRevision: 'bad' }, { token: 'secret' }, { observation: {} }]) {
    assert.throws(() => encodeCheckpoint({ ...base, ...change }), error('INVALID_INPUT'));
  }
  for (const changed of [{ runId: '' }, { runId: 'x' }, { runId: '1'.repeat(21) }, { runId: 123 },
    { attempt: 0 }, { attempt: 1001 }, { attempt: 1.5 }, { secret: 'never persist' }]) {
    assert.throws(() => encodeCheckpoint({ ...base, owner: { ...owner, ...changed } }), error('INVALID_INPUT'));
  }
  for (const changed of [{ state: 'complete' }, { attempts: '0' }, { attempts: -1 },
    { attempts: 1001 }, { errorCode: 'details with secret' }, { lastAttemptAt: startedAt },
    { lastSuccessAt: endedAt }, { snapshotId: 'latest' }, { stack: 'private' }]) {
    assert.throws(() => encodeCheckpoint({ ...base, processing: { ...base.processing, ...changed } }), error('INVALID_INPUT'));
  }
});

test('claim links exact predecessor and current source/owner without mutating original state', () => {
  const previous = initial();
  const nextOwner = { runId: '987654321', attempt: 2 };
  const claimed = claimCheckpoint(previous, checkpointDigest(previous), '2'.repeat(40), nextOwner, startedAt)!;
  assert.equal(claimed.generation, 1); assert.equal(claimed.previousDigest, checkpointDigest(previous));
  assert.deepEqual(claimed.owner, nextOwner); assert.equal(claimed.sourceRevision, '2'.repeat(40));
  assert.equal(claimed.processing.state, 'processing'); assert.equal(claimed.processing.attempts, 1);
  assert.equal(claimed.processing.lastAttemptAt, startedAt); assert.equal(claimed.observation, null);
  assert.equal(previous.processing.state, 'discovered'); assert.equal(previous.generation, 0);
  assert.throws(() => claimCheckpoint(previous, '0'.repeat(64), revision, owner, startedAt), error('INTEGRITY_FAILURE'));
  assert.throws(() => claimCheckpoint(previous, 'not a digest', revision, owner, startedAt), error('INVALID_INPUT'));
  const staleGeneration = { ...claimed, generation: 2 };
  assert.throws(() => claimCheckpoint(staleGeneration, checkpointDigest(claimed), revision, owner, endedAt, true), error('INTEGRITY_FAILURE'));
});

test('success binds the exact validated package record and reproduces the M2 snapshot in memory', () => {
  const claimed = claim();
  const done = finalizeCheckpoint(claimed, checkpointDigest(claimed), { state: 'processed_partial', observation: observation() }, endedAt);
  assert.equal(done.generation, 2); assert.equal(done.previousDigest, checkpointDigest(claimed));
  assert.equal(done.processing.state, 'processed_partial'); assert.equal(done.processing.lastSuccessAt, endedAt);
  assert.equal(done.processing.lastAttemptAt, startedAt); assert.equal(done.processing.errorCode, null);
  assert.deepEqual(done.owner, claimed.owner); assert.equal(done.sourceRevision, claimed.sourceRevision);
  assert.deepEqual(done.observation, observation());
  const index = new LocalIndex(':memory:');
  try { assert.equal(done.processing.snapshotId, index.ingest(observation()).snapshotId); }
  finally { index.close(); }
  assert.deepEqual(decodeCheckpoint(encodeCheckpoint(done)), done);
  const wrongSnapshot = { ...done, processing: { ...done.processing, snapshotId: `local:${'0'.repeat(64)}` } };
  assert.throws(() => encodeCheckpoint(wrongSnapshot), error('INTEGRITY_FAILURE'));
  assert.throws(() => finalizeCheckpoint(claimed, checkpointDigest(initial()), { state: 'processed_partial', observation: observation() }, endedAt), error('INTEGRITY_FAILURE'));
});

test('content conflicts, package substitutions, declarations and hidden fields cannot enter a success', () => {
  const claimed = claim();
  const finish = (value: IndexObservation) => finalizeCheckpoint(claimed, checkpointDigest(claimed), { state: 'processed_partial', observation: value }, endedAt);
  for (const changed of [{ sourceId: 'https://example.test/' }, { recordId: 'other.dll' }, { filename: 'other.dll' },
    { packageSha256: '0'.repeat(64) }, { updateId: 'other' }, { kb: 'KB0' }, { classification: 'declared' }]) {
    assert.throws(() => finish({ ...observation(), ...changed } as IndexObservation), error('INTEGRITY_FAILURE'));
  }
  for (const [field, changed] of [['sha256', '0'.repeat(64)], ['machine', 0xaa64], ['timestamp', 2], ['sizeOfImage', 4096], ['format', 'PE32']] as const) {
    const value = observation();
    value.content = { ...value.content!, [field]: changed };
    assert.throws(() => finish(value), error('INTEGRITY_FAILURE'));
  }
  assert.throws(() => finish({ ...observation(), token: 'secret' } as IndexObservation), error('INVALID_INPUT'));
  assert.throws(() => finish({ ...observation(), content: { ...observation().content!, path: 'private' } } as IndexObservation), error('INVALID_INPUT'));
});

test('failure records a safe code and retry advances attempts, generation, owner and digest link', () => {
  const claimed = claim();
  const failed = finalizeCheckpoint(claimed, checkpointDigest(claimed), { state: 'failed', errorCode: 'NETWORK_FAILURE' }, endedAt);
  assert.equal(failed.processing.state, 'failed'); assert.equal(failed.processing.errorCode, 'NETWORK_FAILURE');
  assert.equal(failed.observation, null); assert.equal(failed.processing.snapshotId, null); assert.equal(failed.processing.lastSuccessAt, null);
  const retryOwner = { runId: '999', attempt: 1 };
  const retry = claimCheckpoint(failed, checkpointDigest(failed), '3'.repeat(40), retryOwner, endedAt)!;
  assert.equal(retry.generation, 3); assert.equal(retry.processing.attempts, 2); assert.equal(retry.previousDigest, checkpointDigest(failed));
  assert.deepEqual(retry.owner, retryOwner); assert.equal(retry.processing.errorCode, null);
  assert.equal(retry.sourceRevision, '3'.repeat(40));
  assert.throws(() => finalizeCheckpoint(claimed, checkpointDigest(claimed), { state: 'failed', errorCode: 'secret details' } as unknown as CheckpointOutcome, endedAt), error('INVALID_INPUT'));
  assert.throws(() => finalizeCheckpoint(claimed, checkpointDigest(claimed), { state: 'failed', errorCode: 'INTERNAL', stack: 'private' } as CheckpointOutcome, endedAt), error('INVALID_INPUT'));
  assert.equal(encodeCheckpoint(failed).includes(Buffer.from('secret')), false);
});

test('processing claims require independently verified terminal-owner permission before retry', () => {
  const previous = claim();
  const nextOwner = { runId: '456', attempt: 2 };
  assert.throws(() => claimCheckpoint(previous, checkpointDigest(previous), revision, nextOwner, endedAt), error('RESOURCE_LIMIT'));
  const retried = claimCheckpoint(previous, checkpointDigest(previous), revision, nextOwner, endedAt, true)!;
  assert.equal(retried.processing.attempts, 2); assert.equal(retried.generation, previous.generation + 1);
  assert.equal(retried.previousDigest, checkpointDigest(previous)); assert.deepEqual(retried.owner, nextOwner);
  assert.throws(() => claimCheckpoint(previous, checkpointDigest(previous), revision, nextOwner, endedAt, 1 as unknown as boolean), error('INVALID_INPUT'));
});

test('finalization accepts only a live claim and preserves owner; completed record skips processing', () => {
  const discovered = initial();
  assert.throws(() => finalizeCheckpoint(discovered, checkpointDigest(discovered), { state: 'failed', errorCode: 'INTERNAL' }, endedAt), error('INVALID_INPUT'));
  const done = success();
  const digest = checkpointDigest(done);
  assert.equal(claimCheckpoint(done, digest, '4'.repeat(40), { runId: '5678', attempt: 1 }, endedAt), null);
  assert.equal(checkpointDigest(done), digest);
  assert.throws(() => claimCheckpoint(done, '0'.repeat(64), revision, owner, endedAt), error('INTEGRITY_FAILURE'));
  assert.throws(() => finalizeCheckpoint(done, digest, { state: 'failed', errorCode: 'INTERNAL' }, endedAt), error('INVALID_INPUT'));
  const claimed = claim();
  assert.throws(() => finalizeCheckpoint(claimed, checkpointDigest(claimed), {
    state: 'failed', errorCode: 'INTERNAL', owner: { runId: 'forged', attempt: 1 },
  } as CheckpointOutcome, endedAt), error('INVALID_INPUT'));
  const forged = { ...claimed, owner: { runId: '999', attempt: 1 } };
  assert.throws(() => finalizeCheckpoint(forged, checkpointDigest(claimed), { state: 'failed', errorCode: 'INTERNAL' }, endedAt), error('INTEGRITY_FAILURE'));
});

test('resource limits, UTC precision and timestamp ordering are enforced during transitions', () => {
  const claimed = claim();
  const exhausted = { ...claimed, processing: { ...claimed.processing, attempts: 1000 }, generation: 1000 };
  assert.throws(() => claimCheckpoint(exhausted, checkpointDigest(exhausted), revision, owner, endedAt, true), error('RESOURCE_LIMIT'));
  const lastGeneration = { ...claimed, generation: 1_000_000 };
  assert.throws(() => finalizeCheckpoint(lastGeneration, checkpointDigest(lastGeneration), { state: 'failed', errorCode: 'INTERNAL' }, endedAt), error('RESOURCE_LIMIT'));
  for (const now of ['2026-12-02T12:00:00Z', '2026-12-02T12:00:00.000+00:00', 'not-time']) {
    assert.throws(() => claimCheckpoint(initial(), checkpointDigest(initial()), revision, owner, now), error('INVALID_INPUT'));
  }
  const before = '2026-12-02T11:59:59.999Z';
  assert.throws(() => claimCheckpoint(claimed, checkpointDigest(claimed), revision, owner, before, true), error('INVALID_INPUT'));
  assert.throws(() => finalizeCheckpoint(claimed, checkpointDigest(claimed), { state: 'failed', errorCode: 'INTERNAL' }, before), error('INVALID_INPUT'));
});
