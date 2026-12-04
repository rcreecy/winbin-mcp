import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { PublicationJournal } from '../src/publication-journal.js';
import { StagingJournal, decodeStagingControl, encodeStagingControl, validateStagingControlAppend, validateStagingControlHead } from '../src/staging-journal.js';
import type { StageAttempt, StagingControl, StagingControlHead, StagingControlStore, StagingReservation } from '../src/staging-journal.js';
import type { StagingIntent } from '../src/staging-intent.js';
import type { PreparedStagingPlan } from '../src/staging-plan.js';
import { WinbinError } from '../src/errors.js';

const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const code = (expected: string) => (error: unknown) => error instanceof WinbinError && error.code === expected;
const owner = { runId: '123', attempt: 1 };
function intent(): StagingIntent {
  return { schemaVersion: 1, scope: 'pre-id-data-1-staging', dataGeneration: 1, expectedPublishedGeneration: 0,
    sourceRevision: 'a'.repeat(40), localCatalogSha256: 'b'.repeat(64), reviewSha256: 'c'.repeat(64), policyVersion: 1,
    shard: { id: 'windows-11-24h2-x64', snapshotId: `local:${'d'.repeat(64)}`, compression: 'gzip', file: `${'e'.repeat(64)}.sqlite.gz`,
      compressed: { sha256: 'e'.repeat(64), size: 100 }, uncompressed: { sha256: 'f'.repeat(64), size: 1000 } },
    documents: [['database-license', 'LICENSE-DATABASE.txt'], ['documentation-license', 'LICENSE-DOCUMENTATION.txt'],
      ['notices', 'NOTICE.txt'], ['citation', 'CITATION.cff'], ['rights-review', 'rights-review.json']].map(([role, file]) =>
      ({ role, file, sha256: 'c'.repeat(64), size: 1 })) as StagingIntent['documents'] };
}
function successor(previous: StagingControl, phase: StagingControl['phase']): StagingControl {
  return { ...previous, controlRevision: previous.controlRevision + 1, previousDigest: hash(encodeStagingControl(previous)), operationId: randomUUID(), phase,
    claim: phase === 'idle' ? null : previous.claim ?? { claimId: randomUUID(), owner, intent: intent() },
    finalClaim: phase === 'handed-off' ? { commit: 'a'.repeat(40), claimId: randomUUID(), intentSha256: 'b'.repeat(64) } : null };
}
function clone(head: StagingControlHead): StagingControlHead {
  return { commit: head.commit, bytes: Buffer.from(head.bytes), parent: head.parent ? { commit: head.parent.commit, bytes: Buffer.from(head.parent.bytes) } : null };
}
class MemoryStore implements StagingControlStore {
  value: StagingControlHead | null = null;
  writes = 0;
  beforeAppend?: () => Promise<void>;
  loseAcknowledgement = false;
  async read() { return this.value ? clone(this.value) : null; }
  async append(expected: { commit: string; digest: string } | null, bytes: Buffer) {
    const checked = validateStagingControlAppend(this.value, bytes);
    await this.beforeAppend?.();
    if ((this.value?.commit ?? null) !== (expected?.commit ?? null) || (this.value && hash(this.value.bytes) !== expected?.digest)) {
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Synthetic staging predecessor changed.');
    }
    this.value = { commit: (++this.writes).toString(16).padStart(40, '0'), bytes: checked,
      parent: this.value ? { commit: this.value.commit, bytes: Buffer.from(this.value.bytes) } : null };
    if (this.loseAcknowledgement) { this.loseAcknowledgement = false; throw new Error('private backend detail'); }
    return clone(this.value);
  }
}
async function initialized() { const store = new MemoryStore(), journal = new StagingJournal(store); const initial = await journal.initialize(); return { store, journal, initial }; }

test('staging initializes one independent canonical idle root and never resets an existing head', async () => {
  const { store, journal, initial } = await initialized();
  assert.equal(initial.record.scope, 'pre-id-data-1-staging-control'); assert.equal(initial.record.phase, 'idle');
  assert.equal(initial.record.controlRevision, 0); assert.equal(initial.record.claim, null); assert.equal(initial.record.finalClaim, null);
  assert.deepEqual(decodeStagingControl(store.value!.bytes), initial.record);
  initial.record.phase = 'armed'; store.value!.bytes = Buffer.from(store.value!.bytes);
  assert.equal((await journal.initialize()).record.phase, 'idle'); assert.equal(store.writes, 1);
});

test('staging codec rejects schema drift, extra fields, malformed/noncanonical bytes and quotas', async () => {
  const { initial } = await initialized();
  assert.throws(() => encodeStagingControl({ ...initial.record, schemaVersion: 2 }), code('INCOMPATIBLE_SCHEMA'));
  assert.throws(() => encodeStagingControl({ ...initial.record, extra: true }), code('INTEGRITY_FAILURE'));
  assert.throws(() => encodeStagingControl({ ...initial.record, scope: 'final-data-1-publication' }), code('INTEGRITY_FAILURE'));
  for (const bytes of [Buffer.from('{'), Buffer.from(JSON.stringify(initial.record)), Buffer.from('{}\n')]) assert.throws(() => decodeStagingControl(bytes), code('INTEGRITY_FAILURE'));
  assert.throws(() => decodeStagingControl(Buffer.alloc(8193)), code('RESOURCE_LIMIT'));
  assert.throws(() => encodeStagingControl({ ...initial.record, controlRevision: 129 }), code('INTEGRITY_FAILURE'));
});

test('control transitions preserve exact reservation owner, nonce and intent through terminal handoff', async () => {
  const { initial } = await initialized(); let previous = initial.record, history: StagingControl | undefined;
  for (const phase of ['reserved', 'armed', 'handoff-armed', 'handed-off'] as const) {
    const next = successor(previous, phase);
    const current: StagingControlHead = { commit: '1'.repeat(40), bytes: encodeStagingControl(previous), parent: null };
    // Build the actual immediate predecessor for non-root test records.
    if (previous.controlRevision !== 0) current.parent = { commit: '2'.repeat(40), bytes: encodeStagingControl(history!) };
    assert.deepEqual(validateStagingControlAppend(current, encodeStagingControl(next)), encodeStagingControl(next));
    history = previous; previous = next;
  }
});

test('forbidden cancellation, takeover, nonce reuse and terminal reset fail before backend mutation', async () => {
  const { initial } = await initialized(), reserved = successor(initial.record, 'reserved'), armed = successor(reserved, 'armed');
  const reservedHead = { commit: '1'.repeat(40), bytes: encodeStagingControl(reserved), parent: { commit: '2'.repeat(40), bytes: encodeStagingControl(initial.record) } };
  assert.throws(() => validateStagingControlAppend(reservedHead, encodeStagingControl({ ...armed, operationId: reserved.operationId })), code('INTEGRITY_FAILURE'));
  const changed = structuredClone(armed); changed.claim!.owner.attempt++;
  assert.throws(() => validateStagingControlAppend(reservedHead, encodeStagingControl(changed)), code('INTEGRITY_FAILURE'));
  const armedHead = { commit: '3'.repeat(40), bytes: encodeStagingControl(armed), parent: { commit: reservedHead.commit, bytes: reservedHead.bytes } };
  assert.throws(() => validateStagingControlAppend(armedHead, encodeStagingControl(successor(armed, 'idle'))), code('INTEGRITY_FAILURE'));
  assert.throws(() => validateStagingControlAppend(armedHead, encodeStagingControl(successor(armed, 'armed'))), code('INTEGRITY_FAILURE'));
});

test('head checks bind immediate predecessor and return defensive canonical copies', async () => {
  const { initial } = await initialized(), reserved = successor(initial.record, 'reserved');
  const value = { commit: '1'.repeat(40), bytes: encodeStagingControl(reserved), parent: { commit: '2'.repeat(40), bytes: encodeStagingControl(initial.record) } };
  const checked = validateStagingControlHead(value); checked.bytes.fill(0); checked.parent!.bytes.fill(0);
  assert.equal(decodeStagingControl(value.bytes).phase, 'reserved');
  assert.throws(() => validateStagingControlHead({ ...value, parent: null }), code('INTEGRITY_FAILURE'));
  const changed = { ...reserved, previousDigest: '0'.repeat(64) };
  assert.throws(() => validateStagingControlHead({ ...value, bytes: encodeStagingControl(changed) }), code('INTEGRITY_FAILURE'));
});

test('simultaneous root initializers have distinct operation nonces and only one CAS winner', async () => {
  const store = new MemoryStore(); let arrivals = 0, release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }); store.beforeAppend = async () => { if (++arrivals === 2) release(); await gate; };
  const values = await Promise.allSettled([new StagingJournal(store).initialize(), new StagingJournal(store).initialize()]);
  assert.equal(values.filter(value => value.status === 'fulfilled').length, 1); assert.equal(store.writes, 1);
  assert.ok(code('SNAPSHOT_UNAVAILABLE')((values.find(value => value.status === 'rejected') as PromiseRejectedResult).reason));
});

test('lost acknowledgement retains durable state and emits no private backend details or automatic retry', async () => {
  const store = new MemoryStore(); store.loseAcknowledgement = true; const journal = new StagingJournal(store);
  await assert.rejects(journal.initialize(), error => code('NETWORK_FAILURE')(error) && !(error as Error).message.includes('private backend detail'));
  assert.equal(store.writes, 1); assert.equal((await journal.status())!.record.phase, 'idle');
});

test('fabricated reservations, attempts, plans and final journals cannot supply capabilities', async () => {
  const { store, journal } = await initialized(); const before = store.writes;
  const handle: StagingReservation = { claimId: randomUUID(), owner };
  await assert.rejects(journal.cancel(handle), code('UNSUPPORTED')); await assert.rejects(journal.arm({ ...handle }), code('UNSUPPORTED'));
  await assert.rejects(journal.reserve({} as PreparedStagingPlan, owner), code('UNSUPPORTED'));
  const attempt: StageAttempt = { phase: 'armed', claimId: handle.claimId, publicationAuthorized: false };
  const final = new PublicationJournal({ read: async () => null, append: async () => { assert.fail('No final write permitted.'); } });
  await assert.rejects(journal.handoff(attempt, final, async () => { assert.fail('No verifier permitted.'); }), code('UNSUPPORTED'));
  await assert.rejects(journal.handoff(attempt, {} as PublicationJournal, async () => { assert.fail('No verifier permitted.'); }), code('INVALID_INPUT'));
  assert.equal(store.writes, before);
});

test('malformed backend heads and private read errors are sanitized without writes', async () => {
  const { store } = await initialized(); store.value!.parent = { commit: 'a'.repeat(40), bytes: Buffer.from('{}\n') };
  await assert.rejects(new StagingJournal(store).status(), code('INTEGRITY_FAILURE'));
  const failing = new StagingJournal({ read: async () => { throw new Error('private token'); }, append: async () => { assert.fail('No write permitted.'); } });
  await assert.rejects(failing.status(), error => code('NETWORK_FAILURE')(error) && !(error as Error).message.includes('private token'));
});
