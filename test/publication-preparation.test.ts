import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import dns from 'node:dns/promises';
import https from 'node:https';
import type { RequestOptions } from 'node:https';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import filesystem, { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { decodeCatalog } from '../src/catalog.js';
import { decodeCheckpoint, encodeCheckpoint } from '../src/checkpoint.js';
import { WinbinError } from '../src/errors.js';
import { decodePublicationManifest } from '../src/publication-manifest.js';
import { preparePublication } from '../src/publication-preparation.js';
import { checkPublicationRepository, preflightPublication, snapshotPublicationPreflight, verifyPublishedPublication } from '../src/publication-preflight.js';
import type { PublicationPreflightOptions, PublicationPreflightSource } from '../src/publication-preflight.js';
import type { PreparedPublication } from '../src/publication-preparation.js';
import type { ProvenanceExecutor } from '../src/provenance.js';
import { validatePublicationRelease, validatePublicationReleaseCandidate } from '../src/release-policy.js';
import { buildLocalBundle } from '../src/shard.js';
import { PublicationJournal, decodePublicationControl, encodePublicationControl } from '../src/publication-journal.js';
import type { PublicationControl, PublicationControlHead, PublicationControlStore } from '../src/publication-journal.js';
import { LocalPublicationGit } from './helpers/publication-git-store.js';
import { createPublicationPreflightSource } from '../src/publication-preflight-source.js';
import type { PublicationIntent, PublishedPublicationEvidence } from '../src/publication-preflight.js';
import { prepareStagingPlan, sealStagingCandidate, snapshotStagingPlan } from '../src/staging-plan.js';
import { decodeStagingIntent, encodeStagingIntent } from '../src/staging-intent.js';
import { StagingJournal, decodeStagingControl } from '../src/staging-journal.js';
import { snapshotStagingHandoff, stagingOwnerMarker, verifyStagingHandoff } from '../src/staging-handoff.js';
import { inspectStagingAttempt } from '../src/staging-observation.js';

const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const code = (expected: string) => (error: unknown) => error instanceof WinbinError && error.code === expected;
const revision = 'a'.repeat(40);
const proposed = { releaseId: '101', shardAssetId: '202' }; // Synthetic, not actual GitHub reservations.
const now = '2026-12-03T12:00:00.000Z';
const roots = await readFile(new URL('../../trust/github-2026-12-02.jsonl', import.meta.url));

// Pure unit backend; the race tests below separately exercise actual non-force Git pushes.
class MemoryPublicationStore implements PublicationControlStore {
  value: PublicationControlHead | null = null;
  writes = 0;
  async read(): Promise<PublicationControlHead | null> { return this.value && structuredCloneHead(this.value); }
  async append(expected: { commit: string; digest: string } | null, bytes: Buffer): Promise<PublicationControlHead> {
    assert.equal(this.value?.commit ?? null, expected?.commit ?? null);
    if (this.value) assert.equal(digest(this.value.bytes), expected?.digest);
    const parent = this.value && { commit: this.value.commit, bytes: Buffer.from(this.value.bytes) };
    this.value = { commit: (++this.writes).toString(16).padStart(40, '0'), bytes: Buffer.from(bytes), parent };
    return structuredCloneHead(this.value);
  }
}
function structuredCloneHead(value: PublicationControlHead): PublicationControlHead {
  return { commit: value.commit, bytes: Buffer.from(value.bytes),
    parent: value.parent && { commit: value.parent.commit, bytes: Buffer.from(value.parent.bytes) } };
}
function twoWriters() {
  let count = 0; let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  return async () => { if (++count === 2) release(); await waiting; };
}
const owner = { runId: '123456789', attempt: 1 };
const syntheticIntent: PublicationIntent = { dataGeneration: 1, expectedPublishedGeneration: 0, sourceRevision: revision,
  manifestSha256: 'b'.repeat(64), reviewSha256: 'c'.repeat(64), releaseId: '101', assetSetSha256: 'd'.repeat(64) };

test('publication journal serializes competing claims using real non-force Git push', { timeout: 30000 }, async t => {
  const f = await fixture(t), store = await LocalPublicationGit.create(f.root);
  const first = new PublicationJournal(store), second = new PublicationJournal(store);
  assert.equal(await first.status(), null); await first.initialize();
  const barrier = twoWriters(); store.beforePush = async value => { if (value.phase === 'claimed') await barrier(); };
  const outcomes = await Promise.allSettled([first.claim(syntheticIntent, owner), second.claim(syntheticIntent, { ...owner, attempt: 2 })]);
  assert.equal(outcomes.filter(value => value.status === 'fulfilled').length, 1);
  const failure = outcomes.find(value => value.status === 'rejected') as PromiseRejectedResult;
  assert.ok(code('SNAPSHOT_UNAVAILABLE')(failure.reason));
  const index = outcomes.findIndex(value => value.status === 'fulfilled');
  const handle = (outcomes[index] as PromiseFulfilledResult<Awaited<ReturnType<PublicationJournal['claim']>>>).value;
  const winner = index === 0 ? first : second, loser = index === 0 ? second : first;
  await assert.rejects(loser.cancel(handle), code('UNSUPPORTED'));
  await assert.rejects(winner.cancel({ ...handle }), code('UNSUPPORTED'));
  delete store.beforePush;
  assert.equal((await winner.cancel(handle)).record.phase, 'idle');
  await assert.rejects(winner.cancel(handle), code('SNAPSHOT_UNAVAILABLE'));
  assert.equal(store.writes, 3);
});

test('publication cancellation races with arming on one exact Git predecessor', { timeout: 30000 }, async t => {
  const f = await fixture(t), prepared = await f.prepare(), p = publisher(prepared);
  const fresh = () => preflightPublication(prepared, p.source, preflightOptions(f.root, f.approval()), p.execute);
  const store = await LocalPublicationGit.create(f.root), journal = new PublicationJournal(store);
  await journal.initialize(); const handle = await journal.claim(snapshotPublicationPreflight(await fresh()), owner);
  const barrier = twoWriters(); store.beforePush = async value => { if (value.controlRevision === 2) await barrier(); };
  const outcomes = await Promise.allSettled([journal.cancel(handle), journal.arm(handle, fresh)]);
  assert.equal(outcomes.filter(value => value.status === 'fulfilled').length, 1);
  assert.ok(code('SNAPSHOT_UNAVAILABLE')((outcomes.find(value => value.status === 'rejected') as PromiseRejectedResult).reason));
  assert.ok(['idle', 'armed'].includes((await journal.status())!.record.phase));
  await assert.rejects(journal.cancel(handle), code('SNAPSHOT_UNAVAILABLE'));
  assert.equal(store.writes, 3);
});

test('same-owner concurrent arms use distinct operation nonces even with fixed Git dates', { timeout: 30000 }, async t => {
  const f = await fixture(t), prepared = await f.prepare(), p = publisher(prepared);
  const fresh = () => preflightPublication(prepared, p.source, preflightOptions(f.root, f.approval()), p.execute);
  const store = await LocalPublicationGit.create(f.root), journal = new PublicationJournal(store);
  await journal.initialize(); const handle = await journal.claim(snapshotPublicationPreflight(await fresh()), owner);
  const barrier = twoWriters(), operations: string[] = [];
  store.beforePush = async value => { if (value.phase === 'armed') { operations.push(value.operationId); await barrier(); } };
  // The bounded verifier permits only one active verification, while both CAS writers remain concurrent.
  let pending = Promise.resolve();
  const serialFresh = () => { const report = pending.then(fresh); pending = report.then(() => undefined); return report; };
  const outcomes = await Promise.allSettled([journal.arm(handle, serialFresh), journal.arm(handle, serialFresh)]);
  assert.equal(operations.length, 2); assert.equal(new Set(operations).size, 2);
  assert.equal(outcomes.filter(value => value.status === 'fulfilled').length, 1);
  assert.ok(code('SNAPSHOT_UNAVAILABLE')((outcomes.find(value => value.status === 'rejected') as PromiseRejectedResult).reason));
  const result = (outcomes.find(value => value.status === 'fulfilled') as PromiseFulfilledResult<{ publicationAuthorized: false }>).value;
  assert.equal(result.publicationAuthorized, false); assert.equal(store.writes, 3);
});

test('lost armed acknowledgement cannot rearm; only verified immutable bytes reconcile publication', { timeout: 30000 }, async t => {
  const f = await fixture(t), prepared = await f.prepare(), p = publisher(prepared);
  const options = preflightOptions(f.root, f.approval());
  const fresh = () => preflightPublication(prepared, p.source, options, p.execute);
  const store = await LocalPublicationGit.create(f.root), journal = new PublicationJournal(store);
  await journal.initialize(); const handle = await journal.claim(snapshotPublicationPreflight(await fresh()), owner);
  store.dropAcknowledgementOnce = true;
  await assert.rejects(journal.arm(handle, fresh), code('NETWORK_FAILURE'));
  assert.equal((await journal.status())!.record.phase, 'armed');
  const restarted = new PublicationJournal(store);
  await assert.rejects(restarted.claim(syntheticIntent, owner), code('RESOURCE_LIMIT'));
  await assert.rejects(journal.cancel(handle), code('SNAPSHOT_UNAVAILABLE'));
  await assert.rejects(journal.arm(handle, () => { assert.fail('armed state must not verify or reissue'); }), code('SNAPSHOT_UNAVAILABLE'));
  await assert.rejects(restarted.reconcilePublished(async () => ({ phase: 'verified-published' } as PublishedPublicationEvidence)), code('UNSUPPORTED'));
  const publishedSource = { ...p.source, readPublishedRelease: p.source.readDraft };
  const published = () => verifyPublishedPublication(prepared, publishedSource, options, p.execute);
  await assert.rejects(published(), code('INTEGRITY_FAILURE'));
  p.draft.draft = false; p.draft.immutable = true;
  p.draft.html_url = 'https://github.com/rcreecy/winbin-mcp/releases/tag/data-1';
  const original = p.wire.get('NOTICE.txt')!; p.wire.set('NOTICE.txt', Buffer.alloc(original.length));
  await assert.rejects(restarted.reconcilePublished(published), code('INTEGRITY_FAILURE'));
  assert.equal((await restarted.status())!.record.phase, 'armed');
  p.wire.set('NOTICE.txt', original);
  const completed = await restarted.reconcilePublished(published);
  assert.equal(completed.recorded, true); assert.equal(completed.publicationAuthorized, false);
  assert.equal(completed.snapshot.record.publishedGeneration, 1); assert.equal(completed.snapshot.record.phase, 'published');
  assert.match(completed.snapshot.record.publishedProofSha256!, /^[a-f0-9]{64}$/);
  assert.equal((await restarted.reconcilePublished(() => { assert.fail('terminal state needs no new mutation'); })).recorded, false);
  assert.equal((await restarted.initialize()).commit, completed.snapshot.commit);
  await assert.rejects(restarted.claim(syntheticIntent, owner), code('UNSUPPORTED'));
  assert.equal(store.writes, 4);
});

test('journal rejects stale, copied, mutated or mismatched verification without arming', async t => {
  const f = await fixture(t), prepared = await f.prepare(), p = publisher(prepared);
  const fresh = () => preflightPublication(prepared, p.source, preflightOptions(f.root, f.approval()), p.execute);
  const stale = await fresh(), wanted = snapshotPublicationPreflight(stale);
  const store = new MemoryPublicationStore(), journal = new PublicationJournal(store);
  await journal.initialize(); const handle = await journal.claim(wanted, owner);
  await assert.rejects(journal.arm(handle, async () => stale), code('SNAPSHOT_UNAVAILABLE'));
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  const readRepository = p.source.readRepository;
  let blocked = false;
  p.source.readRepository = async () => { if (!blocked) { blocked = true; entered(); await gate; } return readRepository(); };
  const inFlight = fresh(); await started;
  await assert.rejects(journal.arm(handle, async () => { release(); return inFlight; }), code('SNAPSHOT_UNAVAILABLE'));
  p.source.readRepository = readRepository;
  await assert.rejects(journal.arm(handle, async () => ({ ...await fresh() })), code('UNSUPPORTED'));
  await assert.rejects(journal.arm(handle, async () => { const result = await fresh(); result.selected.documentAssetIds = new Map([...result.selected.documentAssetIds, ['NOTICE.txt', '999']]); return result; }), code('INTEGRITY_FAILURE'));
  await assert.rejects(journal.arm(handle, async () => { throw new Error('private token must not escape'); }), error =>
    code('INTERNAL')(error) && !(error as Error).message.includes('private token'));
  await journal.cancel(handle);
  const other = await journal.claim({ ...wanted, assetSetSha256: 'e'.repeat(64) }, owner);
  await assert.rejects(journal.arm(other, fresh), code('INTEGRITY_FAILURE'));
  assert.equal((await journal.status())!.record.phase, 'claimed');
});

test('eligibility expiry during arm leaves its durable armed marker intact', { timeout: 30000 }, async t => {
  const f = await fixture(t); f.review.ownership.validUntil = '2026-12-03T12:00:01.000Z';
  f.documents.set('rights-review.json', Buffer.from(JSON.stringify(f.review)));
  const prepared = await f.prepare(), p = publisher(prepared);
  t.mock.timers.enable({ apis: ['Date'], now: new Date(now).getTime() });
  const fresh = () => preflightPublication(prepared, p.source, preflightOptions(f.root, f.approval()), p.execute);
  const store = await LocalPublicationGit.create(f.root), journal = new PublicationJournal(store);
  await journal.initialize(); const handle = await journal.claim(snapshotPublicationPreflight(await fresh()), owner);
  store.beforePush = async value => { if (value.phase === 'armed') t.mock.timers.tick(2000); };
  await assert.rejects(journal.arm(handle, fresh), code('INTEGRITY_FAILURE'));
  assert.equal((await journal.status())!.record.phase, 'armed');
  await assert.rejects(journal.cancel(handle), code('SNAPSHOT_UNAVAILABLE'));
});

test('publication control rejects malformed, noncanonical, oversized and invalid successor records', async () => {
  const store = new MemoryPublicationStore(), journal = new PublicationJournal(store);
  const initial = await journal.initialize(), bytes = encodePublicationControl(initial.record);
  assert.deepEqual(decodePublicationControl(bytes), initial.record);
  assert.throws(() => decodePublicationControl(Buffer.alloc(8193)), code('RESOURCE_LIMIT'));
  assert.throws(() => decodePublicationControl(Buffer.from('{')), code('INTEGRITY_FAILURE'));
  assert.throws(() => decodePublicationControl(Buffer.from(JSON.stringify(initial.record))), code('INTEGRITY_FAILURE'));
  assert.throws(() => encodePublicationControl({ ...initial.record, schemaVersion: 2 }), code('INCOMPATIBLE_SCHEMA'));
  assert.throws(() => encodePublicationControl({ ...initial.record, unexpected: true }), code('INTEGRITY_FAILURE'));
  const handle = await journal.claim(syntheticIntent, owner), valid = structuredCloneHead(store.value!);
  const record = decodePublicationControl(valid.bytes);
  store.value!.bytes = encodePublicationControl({ ...record, previousDigest: '0'.repeat(64) });
  await assert.rejects(journal.status(), code('INTEGRITY_FAILURE'));
  store.value = structuredCloneHead(valid); store.value.parent = null;
  await assert.rejects(journal.status(), code('INTEGRITY_FAILURE'));
  store.value = valid;
  await journal.cancel(handle);
  const cancelled: PublicationControl = decodePublicationControl(store.value!.bytes);
  store.value!.bytes = encodePublicationControl({ ...cancelled, phase: 'armed', claim: record.claim });
  // claimed->armed is valid only with the exact original intent and owner.
  const changed = decodePublicationControl(store.value!.bytes); changed.claim!.owner.attempt++;
  store.value!.bytes = encodePublicationControl(changed);
  await assert.rejects(journal.status(), code('INTEGRITY_FAILURE'));
});

test('publication control revision budget cannot reset or silently advance data generation', async () => {
  const store = new MemoryPublicationStore(), journal = new PublicationJournal(store);
  await journal.initialize();
  for (let count = 0; count < 64; count++) await journal.cancel(await journal.claim(syntheticIntent, owner));
  const final = await journal.status(); assert.equal(final!.record.controlRevision, 128); assert.equal(final!.record.publishedGeneration, 0);
  await assert.rejects(journal.claim(syntheticIntent, owner), code('RESOURCE_LIMIT'));
  assert.equal((await journal.initialize()).commit, final!.commit); assert.equal(store.writes, 129);
});
async function fixture(t: TestContext) {
  const parent = await realpath(tmpdir());
  const root = await realpath(await mkdtemp(join(parent, 'winbin-preparation-test-')));
  t.after(async () => {
    assert.equal(dirname(resolve(root)), parent); assert.ok(basename(root).startsWith('winbin-preparation-test-'));
    assert.equal(await realpath(root), root); await rm(root, { recursive: true, force: true });
  });
  const evidence = JSON.parse((await readFile(new URL('../../docs/development/evidence/m3-hosted-maintenance.json', import.meta.url))).toString());
  const checkpoint = decodeCheckpoint(encodeCheckpoint(evidence.durableState.checkpoint));
  const bundle = await buildLocalBundle(checkpoint, join(root, 'build'), revision);
  const documents = new Map<string, Buffer>();
  for (const [file, source] of [['LICENSE-DATABASE.txt', '../../LICENSES/ODC-By-1.0.txt'],
    ['LICENSE-DOCUMENTATION.txt', '../../LICENSES/CC-BY-4.0.txt'], ['NOTICE.txt', '../../NOTICE'], ['CITATION.cff', '../../CITATION.cff']]) {
    documents.set(file!, await readFile(new URL(source!, import.meta.url)));
  }
  const review = JSON.parse((await readFile(new URL('../../docs/development/evidence/m4-rights-review.draft.json', import.meta.url))).toString());
  // Real local metadata inputs, but all positive rights/ownership assertions below are synthetic test claims only.
  review.indexerRevision = revision;
  review.shardSha256 = digest(bundle.sqliteBytes);
  review.ownership = { decision: 'approved', reviewer: 'Synthetic test reviewer', evidenceReference: 'synthetic-review-fixture',
    reviewedAt: '2000-01-01T00:00:00.000Z', validUntil: '2099-12-31T23:59:59.999Z' };
  for (const field of review.fields) Object.assign(field, { decision: 'approved', termsUrl: 'https://www.microsoft.com/synthetic-terms',
    termsSha256: 'f'.repeat(64), rightsHolder: 'Synthetic fixture holder', contentsTerms: 'Synthetic assessment only',
    noticesSha256: digest(documents.get('NOTICE.txt')!) });
  documents.set('rights-review.json', Buffer.from(JSON.stringify(review) + '\n'));
  const approval = () => digest(documents.get('rights-review.json')!);
  const prepare = () => preparePublication(bundle, documents, proposed, join(root, 'check'), approval(), now);
  return { root, bundle, documents, review, approval, prepare };
}

function publisher(candidate: PreparedPublication) {
  // All API policy/draft/tag and certificate assertions below are synthetic. No real policy was enabled.
  const manifestBytes = candidate.assets.get('catalog.json')!, manifest = decodePublicationManifest(manifestBytes);
  const repository = { id: 1480954989, full_name: 'rcreecy/winbin-mcp', private: false, visibility: 'public',
    archived: false, disabled: false, default_branch: 'main' };
  const policy = { enabled: true, enforced_by_owner: false };
  const wire = new Map([...candidate.assets].map(([file, bytes]) => [file, Buffer.from(bytes)]));
  const assets = [...wire].map(([file, bytes]) => ({ id: file === 'catalog.json' ? 203 : file.endsWith('.sqlite.gz') ? 202 :
    301 + manifest.documents.findIndex(document => document.file === file), name: file, state: 'uploaded',
    content_type: file.endsWith('.sqlite.gz') ? 'application/gzip' : file.endsWith('.json') ? 'application/json' : 'text/plain',
    size: bytes.length, digest: `sha256:${digest(bytes)}` }));
  const draft = { id: 101, url: 'https://api.github.com/repos/rcreecy/winbin-mcp/releases/101', html_url: 'unconsumed-draft-display-url',
    tag_name: 'data-1', target_commitish: revision, draft: true, prerelease: false, immutable: false, assets };
  const tag = { ref: 'refs/tags/data-1', object: { type: 'commit', sha: revision } };
  const calls: string[] = [];
  const source: PublicationPreflightSource = {
    readRepository: async () => { calls.push('repository'); return repository; },
    readImmutablePolicy: async () => { calls.push('policy'); return policy; },
    readDraft: async id => { assert.equal(id, '101'); calls.push('draft'); return draft; },
    readTag: async () => { calls.push('tag'); return tag; },
    readAsset: async (id, maximum) => {
      calls.push(`asset:${id}`); const asset = draft.assets.find(value => String(value.id) === id)!;
      const bytes = wire.get(asset.name)!; assert.equal(maximum, bytes.length); return Buffer.from(bytes);
    },
  };
  const identity = 'https://github.com/rcreecy/winbin-mcp/.github/workflows/publish-data.yml@refs/heads/main';
  const execute: ProvenanceExecutor = async (_command, args) => {
    if (args[0] === '--version') return { stdout: Buffer.from('gh version 2.101.0 (2026-09-15)\nhttps://github.com/cli/cli/releases/tag/v2.101.0\n') };
    calls.push('verify'); assert.deepEqual(await readFile(args[2]!), manifestBytes);
    return { stdout: Buffer.from(JSON.stringify([{ attestation: {}, verificationResult: {
      signature: { certificate: { sourceRepositoryIdentifier: '1480954989', sourceRepositoryURI: 'https://github.com/rcreecy/winbin-mcp',
        subjectAlternativeName: identity, issuer: 'https://token.actions.githubusercontent.com', sourceRepositoryRef: 'refs/heads/main',
        sourceRepositoryDigest: revision, buildSignerURI: identity, buildSignerDigest: revision, runnerEnvironment: 'github-hosted' } },
      statement: { _type: 'https://in-toto.io/Statement/v1', predicateType: 'https://slsa.dev/provenance/v1',
        subject: [{ name: 'catalog.json', digest: { sha256: digest(manifestBytes) } }] },
    } }])) };
  };
  return { source, repository, policy, draft, tag, wire, calls, execute, manifest, manifestBytes };
}
function preflightOptions(root: string, approval: string): PublicationPreflightOptions {
  return { rootBytes: roots, bundleBytes: Buffer.from('{}\n'), scratchRoot: join(root, 'preflight'), approvedReviewSha256: approval };
}

// In-memory exact-CAS fixtures only. Actual remote staging storage and HTTP writes are not exercised.
class BoundaryStore extends MemoryPublicationStore {
  beforeAppend?: (bytes: Buffer) => Promise<void>;
  beforeRead?: () => void;
  dropPhase?: string;
  override async read(): Promise<PublicationControlHead | null> { this.beforeRead?.(); return super.read(); }
  override async append(expected: { commit: string; digest: string } | null, bytes: Buffer): Promise<PublicationControlHead> {
    await this.beforeAppend?.(bytes);
    if ((this.value?.commit ?? null) !== (expected?.commit ?? null) || (this.value && digest(this.value.bytes) !== expected?.digest)) {
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Synthetic exact-CAS predecessor changed.');
    }
    const result = await super.append(expected, bytes);
    if (JSON.parse(bytes.toString()).phase === this.dropPhase) { delete this.dropPhase; throw new WinbinError('NETWORK_FAILURE', 'Synthetic acknowledgement lost after write.'); }
    return result;
  }
}
async function stagingFixture(t: TestContext) {
  const f = await fixture(t), approval = f.approval();
  const plan = await prepareStagingPlan(f.bundle, f.documents, join(f.root, 'stage'), approval);
  const store = new BoundaryStore(), staging = new StagingJournal(store); await staging.initialize();
  const reservation = await staging.reserve(plan, owner), attempt = await staging.arm(reservation);
  const candidate = await sealStagingCandidate(plan, proposed, join(f.root, 'seal')), p = publisher(candidate);
  Object.assign(p.draft, { body: stagingOwnerMarker(reservation.claimId) });
  const finalStore = new BoundaryStore(), final = new PublicationJournal(finalStore); await final.initialize();
  const fresh = () => verifyStagingHandoff(plan, candidate, reservation.claimId, p.source, preflightOptions(f.root, approval), p.execute);
  return { ...f, plan, store, staging, reservation, attempt, candidate, p, finalStore, final, fresh };
}

test('native Git persists separate staging control and rejects sibling reservation writes', { timeout: 30000 }, async t => {
  const f = await fixture(t), plan = await prepareStagingPlan(f.bundle, f.documents, join(f.root, 'stage'), f.approval());
  const store = await LocalPublicationGit.createStaging(f.root), first = new StagingJournal(store), second = new StagingJournal(store);
  await first.initialize(); const barrier = twoWriters();
  store.beforePush = async record => { if (record.phase === 'reserved') await barrier(); };
  const values = await Promise.allSettled([first.reserve(plan, owner), second.reserve(plan, { ...owner, attempt: 2 })]);
  assert.equal(values.filter(value => value.status === 'fulfilled').length, 1);
  assert.ok(code('SNAPSHOT_UNAVAILABLE')((values.find(value => value.status === 'rejected') as PromiseRejectedResult).reason));
  assert.equal((await new StagingJournal(store).status())!.record.phase, 'reserved'); assert.equal(store.writes, 2);
});

test('unknown staging release identity produces no discovery or invented asset absence', async t => {
  const f = await stagingFixture(t), wire = nativePublisher(t, f.p), head = (await f.store.read())!;
  const report = await inspectStagingAttempt(head, null, '');
  assert.equal(report.kind, 'unresolved-identity'); assert.equal(report.logicalReads, 0); assert.deepEqual(report.assets, []);
  assert.equal(report.retryAllowed, false); assert.equal(report.mutationAllowed, false); assert.equal(wire.seen.length, 0);
});

test('partial staging inspection compares known bytes but never certifies catalog, rights or handoff', async t => {
  const f = await stagingFixture(t), wire = nativePublisher(t, f.p), before = await f.store.read();
  const report = await inspectStagingAttempt(before!, '101', 'synthetic-publisher-token');
  assert.equal(report.kind, 'observed'); assert.equal(report.assets.filter(asset => asset.state === 'verified-bytes').length, 6);
  assert.equal(report.assets.find(asset => asset.file === 'catalog.json')!.state, 'unverified'); assert.equal(report.logicalReads, 14); assert.equal(wire.seen.length, 14);
  assert.equal(report.catalogVerified, false); assert.equal(report.handoffVerified, false); assert.equal(report.rightsEligibility, 'not-assessed');
  assert.equal(report.retryAllowed, false); assert.equal(report.mutationAllowed, false);
  assert.deepEqual(await f.store.read(), before);
  assert.throws(() => snapshotStagingHandoff(report as unknown as Parameters<typeof snapshotStagingHandoff>[0], 0), code('UNSUPPORTED'));
});

test('inspection distinguishes partial starter and missing assets without retrying uploads', async t => {
  const f = await stagingFixture(t); nativePublisher(t, f.p);
  const starter = f.p.draft.assets.find(asset => asset.id === 202)!;
  Object.assign(starter, { state: 'starter', size: 0, digest: null }); f.p.draft.assets.splice(2, 1);
  const report = await inspectStagingAttempt((await f.store.read())!, '101', 'synthetic-publisher-token');
  assert.equal(report.assets.filter(asset => asset.state === 'starter').length, 1); assert.equal(report.assets.filter(asset => asset.state === 'missing').length, 1);
  assert.ok(!f.p.calls.includes('asset:202')); assert.equal(report.retryAllowed, false); assert.equal((await f.staging.status())!.record.phase, 'armed');
});

test('ambiguous or unexpected staging inventories refuse all byte downloads', async t => {
  for (const problem of ['duplicate-name', 'duplicate-id', 'unexpected', 'too-many']) await t.test(problem, async child => {
    const f = await stagingFixture(child); nativePublisher(child, f.p);
    if (problem === 'duplicate-name') f.p.draft.assets[1]!.name = f.p.draft.assets[0]!.name;
    if (problem === 'duplicate-id') f.p.draft.assets[1]!.id = f.p.draft.assets[0]!.id;
    if (problem === 'unexpected') f.p.draft.assets[1]!.name = 'unexpected.dll';
    if (problem === 'too-many') f.p.draft.assets.push({ ...f.p.draft.assets[0]! });
    await assert.rejects(inspectStagingAttempt((await f.store.read())!, '101', 'synthetic-publisher-token'), code(problem === 'too-many' ? 'RESOURCE_LIMIT' : 'INTEGRITY_FAILURE'));
    assert.equal(f.p.calls.filter(value => value.startsWith('asset:')).length, 0);
  });
});

test('ownership, source and tag conflicts remain facts without reading foreign-owned bytes', async t => {
  for (const problem of ['marker', 'source', 'tag']) await t.test(problem, async child => {
    const f = await stagingFixture(child); nativePublisher(child, f.p);
    if (problem === 'marker') Object.assign(f.p.draft, { body: 'foreign-owner' });
    if (problem === 'source') f.p.draft.target_commitish = 'b'.repeat(40);
    if (problem === 'tag') f.p.tag.object.type = 'tag';
    const report = await inspectStagingAttempt((await f.store.read())!, '101', 'synthetic-publisher-token');
    assert.equal(report.kind, 'conflict'); assert.equal(f.p.calls.filter(value => value.startsWith('asset:')).length, 0);
    assert.equal(report.mutationAllowed, false);
  });
});

test('asset metadata and byte conflicts cannot become retry permission', async t => {
  for (const metadata of [false, true]) await t.test(String(metadata), async child => {
    const f = await stagingFixture(child), wire = nativePublisher(child, f.p);
    if (metadata) f.p.draft.assets.find(asset => asset.id === 202)!.digest = 'sha256:' + '0'.repeat(64);
    else wire.replies.override = path => path.endsWith('/assets/202') ? { bytes: [Buffer.alloc(f.plan.intent.shard.compressed.size)] } : undefined;
    const report = await inspectStagingAttempt((await f.store.read())!, '101', 'synthetic-publisher-token');
    assert.equal(report.kind, 'conflict'); assert.equal(report.assets.find(asset => asset.assetId === '202')!.state, 'conflict');
    assert.equal(report.retryAllowed, false);
  });
});

test('inspection rejects drift and enforces asset transfer bounds', async t => {
  for (const oversized of [false, true]) await t.test(String(oversized), async child => {
    const f = await stagingFixture(child), wire = nativePublisher(child, f.p);
    wire.replies.override = path => {
      if (oversized && path.endsWith('/assets/202')) return { bytes: [Buffer.alloc(f.plan.intent.shard.compressed.size + 1)] };
      if (!oversized && path.endsWith('/assets/305')) f.p.draft.assets[0]!.id = 999;
      return undefined;
    };
    await assert.rejects(inspectStagingAttempt((await f.store.read())!, '101', 'synthetic-publisher-token'), code(oversized ? 'RESOURCE_LIMIT' : 'INTEGRITY_FAILURE'));
    assert.equal((await f.staging.status())!.record.phase, 'armed');
  });
});

test('expired staging attempts remain inspectable without weakening current eligibility', async t => {
  const f = await stagingFixture(t); nativePublisher(t, f.p);
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2100-01-01T00:00:00.000Z').getTime() });
  assert.throws(() => snapshotStagingPlan(f.plan), code('INTEGRITY_FAILURE'));
  const report = await inspectStagingAttempt((await f.store.read())!, '101', 'synthetic-publisher-token');
  assert.equal(report.rightsEligibility, 'not-assessed'); assert.equal(report.handoffVerified, false); assert.equal(report.retryAllowed, false);
  await assert.rejects(f.fresh(), code('INTEGRITY_FAILURE')); assert.equal((await f.staging.status())!.record.phase, 'armed');
});

test('inspection API unavailable is not absence, retry or recreation authority', async t => {
  const f = await stagingFixture(t), wire = nativePublisher(t, f.p);
  wire.replies.override = path => path.endsWith('/releases/101') ? { status: 404 } : undefined;
  await assert.rejects(inspectStagingAttempt((await f.store.read())!, '101', 'synthetic-publisher-token'), code('UPSTREAM_UNAVAILABLE'));
  assert.equal(f.p.calls.filter(value => value.startsWith('asset:')).length, 0); assert.equal((await f.staging.status())!.record.phase, 'armed');
});

test('pre-ID staging plan captures a reviewed local origin without inventing release or asset IDs', async t => {
  const f = await fixture(t), approval = f.approval();
  const plan = await prepareStagingPlan(f.bundle, f.documents, join(f.root, 'stage'), approval), intent = snapshotStagingPlan(plan);
  assert.equal(intent.reviewSha256, approval); assert.equal(intent.dataGeneration, 1); assert.equal(plan.publicationAuthorized, false);
  assert.equal(intent.localCatalogSha256, digest(f.bundle.catalogBytes)); assert.equal(intent.shard.uncompressed.sha256, digest(f.bundle.sqliteBytes));
  assert.ok(!JSON.stringify(intent).includes('releaseId')); assert.ok(!JSON.stringify(intent).includes('assetId'));
  assert.deepEqual(decodeStagingIntent(encodeStagingIntent(intent)), intent);
  // Caller changes cannot modify the privately captured local bytes, review or legal documents.
  f.bundle.catalogBytes.fill(0); f.bundle.sqliteBytes.fill(0); f.bundle.shardBytes.fill(0); f.documents.get('NOTICE.txt')!.fill(0);
  assert.deepEqual(snapshotStagingPlan(plan), intent);
  const sealed = await sealStagingCandidate(plan, proposed, join(f.root, 'seal'));
  assert.equal(sealed.publicationAuthorized, false); assert.equal(sealed.attested, false); assert.equal(sealed.assets.size, 7);
  await assert.rejects(sealStagingCandidate({ ...plan }, proposed, join(f.root, 'copy')), code('UNSUPPORTED'));
  Object.assign(plan.intent, { sourceRevision: 'b'.repeat(40) }); assert.throws(() => snapshotStagingPlan(plan), code('INTEGRITY_FAILURE'));
});

test('pre-ID staging denies missing approval, unresolved rights, forged origin and unbounded bytes', async t => {
  const f = await fixture(t);
  await assert.rejects(prepareStagingPlan(f.bundle, f.documents, join(f.root, 'stage')), code('UNSUPPORTED'));
  await assert.rejects(prepareStagingPlan({ ...f.bundle }, f.documents, join(f.root, 'stage'), f.approval()), code('UNSUPPORTED'));
  const original = f.documents.get('NOTICE.txt')!; f.documents.set('NOTICE.txt', Buffer.alloc(65537));
  await assert.rejects(prepareStagingPlan(f.bundle, f.documents, join(f.root, 'stage'), f.approval()), code('RESOURCE_LIMIT'));
  f.documents.set('NOTICE.txt', original);
  f.review.fields[0].decision = 'unresolved'; f.documents.set('rights-review.json', Buffer.from(JSON.stringify(f.review)));
  await assert.rejects(prepareStagingPlan(f.bundle, f.documents, join(f.root, 'stage'), f.approval()), code('INTEGRITY_FAILURE'));
});

test('pre-ID review stays bound to canonical legal bytes and the actual indexed source record', async t => {
  const f = await fixture(t), legal = f.documents.get('LICENSE-DATABASE.txt')!;
  f.documents.set('LICENSE-DATABASE.txt', Buffer.from('Changed license'));
  await assert.rejects(prepareStagingPlan(f.bundle, f.documents, join(f.root, 'legal'), f.approval()), code('INTEGRITY_FAILURE'));
  f.documents.set('LICENSE-DATABASE.txt', legal);
  for (const field of f.review.fields) field.sourceId = 'https://www.catalog.update.microsoft.com/foreign';
  f.documents.set('rights-review.json', Buffer.from(JSON.stringify(f.review)));
  await assert.rejects(prepareStagingPlan(f.bundle, f.documents, join(f.root, 'source'), f.approval()), code('INTEGRITY_FAILURE'));
});

test('pre-ID reservations serialize competing owners without changing final control state', async t => {
  const f = await fixture(t), plan = await prepareStagingPlan(f.bundle, f.documents, join(f.root, 'stage'), f.approval());
  const store = new BoundaryStore(), first = new StagingJournal(store), second = new StagingJournal(store); await first.initialize();
  const wait = twoWriters(), operations: string[] = [];
  store.beforeAppend = async bytes => { const value = decodeStagingControl(bytes); if (value.phase === 'reserved') { operations.push(value.operationId); await wait(); } };
  const outcomes = await Promise.allSettled([first.reserve(plan, owner), second.reserve(plan, { ...owner, attempt: 2 })]);
  assert.equal(new Set(operations).size, 2); assert.equal(outcomes.filter(value => value.status === 'fulfilled').length, 1);
  assert.ok(code('SNAPSHOT_UNAVAILABLE')((outcomes.find(value => value.status === 'rejected') as PromiseRejectedResult).reason));
  const index = outcomes.findIndex(value => value.status === 'fulfilled');
  const handle = (outcomes[index] as PromiseFulfilledResult<Awaited<ReturnType<StagingJournal['reserve']>>>).value;
  const winning = index === 0 ? first : second, losing = index === 0 ? second : first;
  await assert.rejects(losing.cancel(handle), code('UNSUPPORTED')); delete store.beforeAppend;
  assert.equal((await winning.cancel(handle)).record.phase, 'idle'); assert.equal(store.writes, 3);
});

test('reserved staging cancellation and duplicate arming race on the exact predecessor', async t => {
  for (const cancellation of [false, true]) await t.test(String(cancellation), async child => {
    const f = await fixture(child), plan = await prepareStagingPlan(f.bundle, f.documents, join(f.root, 'stage'), f.approval());
    const store = new BoundaryStore(), journal = new StagingJournal(store); await journal.initialize(); const handle = await journal.reserve(plan, owner);
    const wait = twoWriters(), operations: string[] = [];
    store.beforeAppend = async bytes => { const record = decodeStagingControl(bytes); if (record.controlRevision === 2) { operations.push(record.operationId); await wait(); } };
    const results = await Promise.allSettled([journal.arm(handle), cancellation ? journal.cancel(handle) : journal.arm(handle)]);
    assert.equal(new Set(operations).size, 2); assert.equal(results.filter(value => value.status === 'fulfilled').length, 1);
    assert.ok(code('SNAPSHOT_UNAVAILABLE')((results.find(value => value.status === 'rejected') as PromiseRejectedResult).reason));
    assert.equal(store.writes, 3);
  });
});

test('owned staged preflight hands off exact local inputs to the unchanged final journal', async t => {
  const f = await stagingFixture(t); nativePublisher(t, f.p);
  const native = createPublicationPreflightSource(f.candidate, 'synthetic-publisher-token');
  const fresh = () => verifyStagingHandoff(f.plan, f.candidate, f.reservation.claimId, native, preflightOptions(f.root, f.approval()), f.p.execute);
  const finalHandle = await f.staging.handoff(f.attempt, f.final, fresh);
  const staged = await f.staging.status(), published = await f.final.status();
  assert.equal(staged!.record.phase, 'handed-off'); assert.equal(staged!.record.finalClaim!.commit, published!.commit);
  assert.equal(staged!.record.finalClaim!.claimId, finalHandle.claimId); assert.equal(published!.record.phase, 'claimed');
  assert.equal(published!.record.publishedGeneration, 0);
  const armed = await f.final.arm(finalHandle, () => preflightPublication(f.candidate, native, preflightOptions(f.root, f.approval()), f.p.execute));
  assert.equal(armed.publicationAuthorized, false); assert.equal((await f.final.status())!.record.phase, 'armed');
  await assert.rejects(f.staging.reserve(f.plan, owner), code('RESOURCE_LIMIT'));
});

test('staging handoff rejects copied/stale proofs, foreign candidates and unowned draft markers before cross-store writes', async t => {
  const f = await stagingFixture(t), proof = await f.fresh();
  await assert.rejects(f.staging.handoff(f.attempt, f.final, async () => ({ ...proof })), code('UNSUPPORTED'));
  await assert.rejects(f.staging.handoff(f.attempt, f.final, async () => proof), code('SNAPSHOT_UNAVAILABLE'));
  Object.assign(f.p.draft, { body: 'unowned-draft' }); f.p.calls.length = 0;
  await assert.rejects(f.staging.handoff(f.attempt, f.final, f.fresh), code('INTEGRITY_FAILURE'));
  assert.equal(f.p.calls.filter(value => value.startsWith('asset:')).length, 0);
  const otherClaim = '00000000-0000-4000-8000-000000000001';
  Object.assign(f.p.draft, { body: stagingOwnerMarker(otherClaim) });
  await assert.rejects(f.staging.handoff(f.attempt, f.final, () => verifyStagingHandoff(f.plan, f.candidate, otherClaim,
    f.p.source, preflightOptions(f.root, f.approval()), f.p.execute)), code('INTEGRITY_FAILURE'));
  const foreign = await f.prepare();
  await assert.rejects(verifyStagingHandoff(f.plan, foreign, f.reservation.claimId, f.p.source, preflightOptions(f.root, f.approval()), f.p.execute), code('UNSUPPORTED'));
  await assert.rejects(f.staging.handoff({ ...f.attempt }, f.final, f.fresh), code('UNSUPPORTED'));
  assert.equal((await f.staging.status())!.record.phase, 'armed'); assert.equal((await f.final.status())!.record.phase, 'idle');
});

test('staging handoff refuses ownership-marker loss at the final draft recheck', async t => {
  const f = await stagingFixture(t), read = f.p.source.readDraft; let reads = 0;
  f.p.source.readDraft = async id => { if (++reads === 2) Object.assign(f.p.draft, { body: 'changed-owner' }); return read(id); };
  await assert.rejects(f.staging.handoff(f.attempt, f.final, f.fresh), code('INTEGRITY_FAILURE'));
  assert.equal(reads, 2); assert.equal(f.p.calls.filter(value => value.startsWith('asset:')).length, 7);
  assert.equal((await f.staging.status())!.record.phase, 'armed'); assert.equal((await f.final.status())!.record.phase, 'idle');
});

test('armed and cross-store uncertain acknowledgements never reissue a mutation or resurrect a handle', async t => {
  for (const boundary of ['arm', 'handoff-armed', 'final-claim', 'handed-off']) await t.test(boundary, async child => {
    const f = await stagingFixture(child);
    if (boundary === 'arm') {
      // Use a fresh control history to lose the acknowledgement before an attempt token can escape.
      const store = new BoundaryStore(), journal = new StagingJournal(store); await journal.initialize();
      const handle = await journal.reserve(f.plan, owner); store.dropPhase = 'armed';
      await assert.rejects(journal.arm(handle), code('NETWORK_FAILURE'));
      await assert.rejects(journal.arm(handle), code('SNAPSHOT_UNAVAILABLE'));
      await assert.rejects(journal.cancel(handle), code('SNAPSHOT_UNAVAILABLE'));
      const restarted = new StagingJournal(store);
      await assert.rejects(restarted.reserve(f.plan, owner), code('RESOURCE_LIMIT'));
      assert.equal((await restarted.initialize()).record.phase, 'armed'); assert.equal(store.writes, 3); return;
    }
    if (boundary === 'final-claim') f.finalStore.dropPhase = 'claimed'; else f.store.dropPhase = boundary;
    await assert.rejects(f.staging.handoff(f.attempt, f.final, f.fresh), code('NETWORK_FAILURE'));
    assert.equal((await f.staging.status())!.record.phase, boundary === 'handed-off' ? 'handed-off' : 'handoff-armed');
    assert.equal((await f.final.status())!.record.phase, boundary === 'handoff-armed' ? 'idle' : 'claimed');
    const writes = f.finalStore.writes;
    await assert.rejects(f.staging.handoff(f.attempt, f.final, () => { assert.fail('a consumed attempt must not verify or claim again'); }), code('SNAPSHOT_UNAVAILABLE'));
    assert.equal(f.finalStore.writes, writes);
  });
});

test('a conflicting final owner leaves the staging handoff marker intact', async t => {
  const f = await stagingFixture(t), proof = snapshotStagingHandoff(await f.fresh(), 0);
  await f.final.claim(proof.finalIntent, { ...owner, attempt: 2 });
  await assert.rejects(f.staging.handoff(f.attempt, f.final, f.fresh), code('RESOURCE_LIMIT'));
  assert.equal((await f.staging.status())!.record.phase, 'handoff-armed'); assert.equal((await f.final.status())!.record.claim!.owner.attempt, 2);
});

test('staging cannot reinterpret or reset an existing final-control root', async () => {
  const store = new BoundaryStore(), final = new PublicationJournal(store), original = await final.initialize();
  await assert.rejects(new StagingJournal(store).initialize(), code('INTEGRITY_FAILURE'));
  assert.deepEqual(await final.status(), original); assert.equal(store.writes, 1);
});

test('reservation rechecks review after backend reads and after its CAS acknowledgement', async t => {
  for (const boundary of ['read', 'cas']) await t.test(boundary, async child => {
    child.mock.timers.enable({ apis: ['Date'], now: new Date(now).getTime() });
    const f = await fixture(child); f.review.ownership.validUntil = '2026-12-03T12:00:01.000Z'; f.documents.set('rights-review.json', Buffer.from(JSON.stringify(f.review)));
    const plan = await prepareStagingPlan(f.bundle, f.documents, join(f.root, 'stage'), f.approval());
    const store = new BoundaryStore(), journal = new StagingJournal(store); await journal.initialize();
    if (boundary === 'read') store.beforeRead = () => { delete store.beforeRead; child.mock.timers.tick(2000); };
    else store.beforeAppend = async bytes => { if (decodeStagingControl(bytes).phase === 'reserved') child.mock.timers.tick(2000); };
    await assert.rejects(journal.reserve(plan, owner), code('INTEGRITY_FAILURE'));
    assert.equal((await journal.status())!.record.phase, boundary === 'read' ? 'idle' : 'reserved');
  });
});

test('review expiry at arm and cross-store boundaries returns no usable final handle', async t => {
  for (const boundary of ['arm', 'handoff-armed', 'final-claim', 'final-read']) await t.test(boundary, async child => {
    child.mock.timers.enable({ apis: ['Date'], now: new Date(now).getTime() });
    const f = await fixture(child); f.review.ownership.validUntil = '2026-12-03T12:00:01.000Z'; f.documents.set('rights-review.json', Buffer.from(JSON.stringify(f.review)));
    const plan = await prepareStagingPlan(f.bundle, f.documents, join(f.root, 'stage'), f.approval());
    const store = new BoundaryStore(), journal = new StagingJournal(store); await journal.initialize(); const handle = await journal.reserve(plan, owner);
    if (boundary === 'arm') store.beforeAppend = async bytes => { if (decodeStagingControl(bytes).phase === 'armed') child.mock.timers.tick(2000); };
    if (boundary === 'arm') { await assert.rejects(journal.arm(handle), code('INTEGRITY_FAILURE')); assert.equal((await journal.status())!.record.phase, 'armed'); return; }
    const attempt = await journal.arm(handle), candidate = await sealStagingCandidate(plan, proposed, join(f.root, 'seal')), p = publisher(candidate);
    Object.assign(p.draft, { body: stagingOwnerMarker(handle.claimId) });
    const finalStore = new BoundaryStore(), final = new PublicationJournal(finalStore); await final.initialize();
    if (boundary === 'handoff-armed') store.beforeAppend = async bytes => { if (decodeStagingControl(bytes).phase === 'handoff-armed') child.mock.timers.tick(2000); };
    if (boundary === 'final-claim') finalStore.beforeAppend = async bytes => { if (JSON.parse(bytes.toString()).phase === 'claimed') child.mock.timers.tick(2000); };
    if (boundary === 'final-read') {
      let count = 0; finalStore.beforeRead = () => { if (finalStore.value && JSON.parse(finalStore.value.bytes.toString()).phase === 'claimed' && ++count === 2) child.mock.timers.tick(2000); };
    }
    await assert.rejects(journal.handoff(attempt, final, () => verifyStagingHandoff(plan, candidate, handle.claimId, p.source, preflightOptions(f.root, f.approval()), p.execute)), code('INTEGRITY_FAILURE'));
    assert.equal((await final.status())!.record.phase, boundary === 'handoff-armed' ? 'idle' : 'claimed');
    assert.equal((await journal.status())!.record.phase, boundary === 'final-read' ? 'handed-off' : 'handoff-armed');
  });
});

interface NativeReply { status?: number; headers?: Record<string, string>; bytes?: Buffer[] }
function nativePublisher(t: TestContext, p: ReturnType<typeof publisher>) {
  const base = '/repos/rcreecy/winbin-mcp';
  const seen: Array<{ url: URL; options: RequestOptions }> = [];
  const replies = { override: undefined as ((path: string) => NativeReply | undefined) | undefined };
  t.mock.method(dns, 'lookup', async (_host: string, options: { all?: boolean }) => {
    const answer = { address: '140.82.113.6', family: 4 };
    return options.all ? [answer] : answer;
  });
  t.mock.method(https, 'request', (...args: unknown[]) => {
    const binary = args[0] instanceof URL;
    const options = args[binary ? 1 : 0] as RequestOptions;
    const url = binary ? args[0] as URL : new URL('https://api.github.com' + options.path);
    const callback = args[binary ? 2 : 1] as (response: PassThrough) => void;
    seen.push({ url, options }); assert.ok(options.method === undefined || options.method === 'GET');
    assert.equal(url.hostname, 'api.github.com'); assert.equal(options.agent, false);
    assert.equal((options.headers as Record<string, string>).Authorization, 'Bearer synthetic-publisher-token');
    const request = new EventEmitter() as EventEmitter & { end(body?: unknown): void };
    request.end = body => { assert.equal(body, undefined); queueMicrotask(() => {
      const path = url.pathname; let value: unknown;
      if (path === base) { p.calls.push('repository'); value = p.repository; }
      else if (path === base + '/immutable-releases') { p.calls.push('policy'); value = p.policy; }
      else if (path === base + '/releases/101') { p.calls.push('draft'); value = p.draft; }
      else if (path === base + '/git/ref/tags/data-1') { p.calls.push('tag'); value = p.tag; }
      else {
        const id = path.split('/').at(-1)!; p.calls.push(`asset:${id}`);
        const asset = p.draft.assets.find(asset => String(asset.id) === id); assert.ok(asset, 'only selected fixture assets may be requested');
        value = p.wire.get(asset.name)!;
      }
      const reply = replies.override?.(path) ?? {};
      const response = new PassThrough(); Object.assign(response, { statusCode: reply.status ?? 200, headers: reply.headers ?? {} });
      callback(response); if (response.destroyed) return;
      for (const bytes of reply.bytes ?? [Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value))]) response.write(bytes);
      response.end();
    }); };
    return request;
  });
  syncBuiltinESMExports(); t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  return { seen, replies };
}

test('native publisher source completes preflight with fixed authenticated reads and signature-before-assets ordering', async t => {
  const f = await fixture(t), prepared = await f.prepare(), p = publisher(prepared), wire = nativePublisher(t, p);
  const source = createPublicationPreflightSource(prepared, 'synthetic-publisher-token');
  const report = await preflightPublication(prepared, source, preflightOptions(f.root, f.approval()), p.execute);
  assert.equal(report.publicationAuthorized, false); assert.equal(report.atomicPublishGuaranteed, false);
  assert.equal(wire.seen.length, 15); assert.equal(p.calls.filter(value => value.startsWith('asset:')).length, 7);
  assert.ok(p.calls.indexOf('verify') < p.calls.findIndex(value => value.startsWith('asset:')));
  assert.equal(wire.seen.filter(hop => hop.url.pathname.endsWith('/git/ref/tags/data-1')).length, 2);
});

test('native publisher binds local origin, release ID, selected asset identities and exact byte bounds before requests', async t => {
  const f = await fixture(t), prepared = await f.prepare(), p = publisher(prepared), wire = nativePublisher(t, p);
  assert.throws(() => createPublicationPreflightSource({ ...prepared }, 'synthetic-publisher-token'), code('UNSUPPORTED'));
  for (const token of ['', 'bad header', 'bad\nheader', 'x'.repeat(4097)]) assert.throws(() => createPublicationPreflightSource(prepared, token), code('UNSUPPORTED'));
  const source = createPublicationPreflightSource(prepared, 'synthetic-publisher-token');
  await assert.rejects(source.readAsset('202', 927), code('INVALID_INPUT'));
  await assert.rejects(source.readDraft('../101'), code('INVALID_INPUT')); assert.equal(wire.seen.length, 0);
  await source.readDraft('101');
  const asset = p.draft.assets[0]!;
  await assert.rejects(source.readAsset(String(asset.id), asset.size + 1), code('INVALID_INPUT'));
  assert.equal(wire.seen.length, 1);
  await source.readDraft('101');
  await assert.rejects(source.readAsset('999', 1), code('INVALID_INPUT')); assert.equal(wire.seen.length, 2);
});

test('native preflight refuses changed policy, tag or draft selection before asset transfer', async t => {
  for (const problem of ['policy', 'tag', 'draft']) await t.test(problem, async child => {
    const f = await fixture(child), prepared = await f.prepare(), p = publisher(prepared); nativePublisher(child, p);
    if (problem === 'policy') p.policy.enabled = false;
    if (problem === 'tag') p.tag.object.sha = 'b'.repeat(40);
    if (problem === 'draft') p.draft.assets[0]!.id = p.draft.assets[1]!.id;
    await assert.rejects(preflightPublication(prepared, createPublicationPreflightSource(prepared, 'synthetic-publisher-token'),
      preflightOptions(f.root, f.approval()), p.execute), code(problem === 'policy' ? 'UNSUPPORTED' : 'INTEGRITY_FAILURE'));
    assert.equal(p.calls.filter(value => value.startsWith('asset:')).length, 0);
  });
});

test('failed native draft recheck invalidates previous asset selection', async t => {
  const f = await fixture(t), prepared = await f.prepare(), p = publisher(prepared), wire = nativePublisher(t, p);
  const source = createPublicationPreflightSource(prepared, 'synthetic-publisher-token'); await source.readDraft('101');
  p.draft.tag_name = 'data-2';
  await assert.rejects(source.readDraft('101'), code('INTEGRITY_FAILURE'));
  await assert.rejects(source.readAsset('202', p.draft.assets.find(asset => asset.id === 202)!.size), code('INVALID_INPUT'));
  assert.equal(wire.seen.length, 2);
});

test('native preflight rejects altered or oversized asset bytes without importing downloaded SQLite', async t => {
  for (const oversized of [false, true]) await t.test(String(oversized), async child => {
    const f = await fixture(child), prepared = await f.prepare(), p = publisher(prepared), wire = nativePublisher(child, p);
    const bytes = p.wire.get('catalog.json')!;
    wire.replies.override = path => path.endsWith('/assets/203') ? { bytes: [oversized ? Buffer.alloc(bytes.length + 1) : Buffer.alloc(bytes.length)] } : undefined;
    await assert.rejects(preflightPublication(prepared, createPublicationPreflightSource(prepared, 'synthetic-publisher-token'),
      preflightOptions(f.root, f.approval()), p.execute), code(oversized ? 'RESOURCE_LIMIT' : 'INTEGRITY_FAILURE'));
  });
});

test('native preflight retains provenance and current rights gates', async t => {
  const f = await fixture(t), prepared = await f.prepare(), p = publisher(prepared), wire = nativePublisher(t, p);
  const source = createPublicationPreflightSource(prepared, 'synthetic-publisher-token');
  await assert.rejects(preflightPublication(prepared, source, preflightOptions(f.root, f.approval()), async () => { throw new Error('synthetic signature detail'); }), code('INTEGRITY_FAILURE'));
  assert.equal(p.calls.filter(value => value.startsWith('asset:')).length, 0);
  wire.seen.length = 0;
  await assert.rejects(preflightPublication(prepared, source, preflightOptions(f.root, '0'.repeat(64)), p.execute), code('INTEGRITY_FAILURE'));
  assert.equal(wire.seen.length, 0);
});

test('native preflight expires review after the last asset response', async t => {
  const f = await fixture(t); f.review.ownership.validUntil = '2026-12-03T12:00:01.000Z';
  f.documents.set('rights-review.json', Buffer.from(JSON.stringify(f.review)));
  const prepared = await f.prepare(), p = publisher(prepared), wire = nativePublisher(t, p);
  t.mock.timers.enable({ apis: ['Date'], now: new Date(now).getTime() });
  wire.replies.override = path => { if (path.endsWith('/assets/305')) t.mock.timers.tick(2000); return undefined; };
  await assert.rejects(preflightPublication(prepared, createPublicationPreflightSource(prepared, 'synthetic-publisher-token'),
    preflightOptions(f.root, f.approval()), p.execute), code('INTEGRITY_FAILURE'));
});

test('native publisher metadata is bounded, sanitized and never follows redirects', async t => {
  const f = await fixture(t), prepared = await f.prepare(), p = publisher(prepared), wire = nativePublisher(t, p);
  const source = createPublicationPreflightSource(prepared, 'synthetic-publisher-token');
  wire.replies.override = () => ({ bytes: [Buffer.alloc(65537)] }); await assert.rejects(source.readRepository(), code('RESOURCE_LIMIT'));
  wire.replies.override = () => ({ status: 302, headers: { location: 'https://foreign.invalid/synthetic-publisher-token' } });
  await assert.rejects(source.readRepository(), error => code('UPSTREAM_UNAVAILABLE')(error) && !(error as Error).message.includes('synthetic-publisher-token'));
  wire.replies.override = () => ({ bytes: [Buffer.from('synthetic-publisher-token')] });
  await assert.rejects(source.readRepository(), code('INTEGRITY_FAILURE')); assert.equal(wire.seen.length, 3);
});

test('native publisher read admission is global and prevents concurrent selection changes', async t => {
  const f = await fixture(t), prepared = await f.prepare(), p = publisher(prepared), wire = nativePublisher(t, p);
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); t.after(() => release());
  t.mock.method(dns, 'lookup', async () => { await gate; return [{ address: '140.82.113.6', family: 4 }]; }); syncBuiltinESMExports();
  const first = createPublicationPreflightSource(prepared, 'synthetic-publisher-token');
  const pending = [first.readRepository(), ...Array.from({ length: 3 }, () => createPublicationPreflightSource(prepared, 'synthetic-publisher-token').readRepository())];
  await assert.rejects(first.readDraft('101'), code('RESOURCE_LIMIT'));
  await assert.rejects(createPublicationPreflightSource(prepared, 'synthetic-publisher-token').readRepository(), code('RESOURCE_LIMIT'));
  release(); await Promise.all(pending); await first.readDraft('101'); assert.equal(wire.seen.length, 5);
});

test('v2 draft policy distinguishes mutable candidate checks from immutable published acceptance', async t => {
  const f = await fixture(t), prepared = await f.prepare(), p = publisher(prepared);
  assert.equal(validatePublicationReleaseCandidate(p.draft, p.manifest, p.manifestBytes).shardAssetId, '202');
  assert.throws(() => validatePublicationRelease(p.draft, p.manifest, p.manifestBytes), code('INTEGRITY_FAILURE'));
  p.draft.draft = false; p.draft.immutable = true; p.draft.html_url = 'https://github.com/rcreecy/winbin-mcp/releases/tag/data-1';
  assert.equal(validatePublicationRelease(p.draft, p.manifest, p.manifestBytes).catalogAssetId, '203');
  assert.throws(() => validatePublicationReleaseCandidate(p.draft, p.manifest, p.manifestBytes), code('INTEGRITY_FAILURE'));
});

test('preflight verifies exact seven draft assets after attestation and returns no publication or atomic authority', async t => {
  const f = await fixture(t), prepared = await f.prepare(), p = publisher(prepared);
  const result = await preflightPublication(prepared, p.source, preflightOptions(f.root, f.approval()), p.execute);
  assert.equal(result.phase, 'preflight-only'); assert.equal(result.publicationAuthorized, false);
  assert.equal(result.atomicPublishGuaranteed, false); assert.equal(result.requiresFreshPublishChecks, true);
  assert.equal(result.manifestSha256, digest(p.manifestBytes)); assert.equal(result.draftReleaseId, '101');
  assert.equal(p.calls.filter(value => value.startsWith('asset:')).length, 7);
  assert.ok(p.calls.indexOf('verify') < p.calls.findIndex(value => value.startsWith('asset:')));
  for (const field of ['repository', 'policy', 'draft', 'tag']) assert.equal(p.calls.filter(value => value === field).length, 2);
  assert.equal(p.draft.draft, true); assert.equal(p.policy.enabled, true);
});

test('preflight rejects fabricated/mutated origins, missing approval, wrong root and oversized trust input before source calls', async t => {
  const f = await fixture(t), prepared = await f.prepare(), p = publisher(prepared), options = preflightOptions(f.root, f.approval());
  await assert.rejects(preflightPublication({ ...prepared }, p.source, options, p.execute), code('UNSUPPORTED'));
  await assert.rejects(preflightPublication(prepared, p.source, { ...options, approvedReviewSha256: null }, p.execute), code('UNSUPPORTED'));
  await assert.rejects(preflightPublication(prepared, p.source, { ...options, rootBytes: Buffer.from('wrong-root') }, p.execute), code('INTEGRITY_FAILURE'));
  await assert.rejects(preflightPublication(prepared, p.source, { ...options, bundleBytes: Buffer.alloc(1024 * 1024 + 1) }, p.execute), code('RESOURCE_LIMIT'));
  const notice = prepared.assets.get('NOTICE.txt')!; notice[0] = notice[0]! ^ 1;
  await assert.rejects(preflightPublication(prepared, p.source, options, p.execute), code('INTEGRITY_FAILURE'));
  assert.deepEqual(p.calls, []);
});

test('repository policy rejects disabled, unknown and mismatched readiness assertions', async t => {
  const f = await fixture(t), p = publisher(await f.prepare());
  assert.throws(() => checkPublicationRepository(p.repository, { enabled: false, enforced_by_owner: false }), code('UNSUPPORTED'));
  for (const policy of [{ enforced_by_owner: true }, { enabled: 'true', enforced_by_owner: false }, null]) {
    assert.throws(() => checkPublicationRepository(p.repository, policy), code('INTEGRITY_FAILURE'));
  }
  for (const change of [{ private: true }, { id: 1 }, { full_name: 'other/repository' }, { archived: true }]) {
    assert.throws(() => checkPublicationRepository({ ...p.repository, ...change }, p.policy), code('INTEGRITY_FAILURE'));
  }
});

test('preflight refuses disabled policy, missing/annotated/wrong tag and bad signatures before asset reads', async t => {
  const f = await fixture(t), prepared = await f.prepare(), options = preflightOptions(f.root, f.approval());
  const disabled = publisher(prepared); disabled.policy.enabled = false;
  await assert.rejects(preflightPublication(prepared, disabled.source, options, disabled.execute), code('UNSUPPORTED'));
  assert.equal(disabled.calls.includes('verify'), false);
  for (const tag of [null, { ref: 'refs/tags/data-1', object: { type: 'tag', sha: revision } },
    { ref: 'refs/tags/data-1', object: { type: 'commit', sha: 'b'.repeat(40) } }]) {
    const p = publisher(prepared); p.source.readTag = async () => tag;
    await assert.rejects(preflightPublication(prepared, p.source, options, p.execute), code('INTEGRITY_FAILURE'));
    assert.equal(p.calls.some(value => value.startsWith('asset:')), false);
  }
  const unsigned = publisher(prepared);
  await assert.rejects(preflightPublication(prepared, unsigned.source, options, async (...args) => {
    if (args[1][0] === '--version') return unsigned.execute(...args);
    throw new Error('private-path-and-token');
  }), code('INTEGRITY_FAILURE'));
  assert.equal(unsigned.calls.some(value => value.startsWith('asset:')), false);
});

test('preflight rejects byte corruption and oversized asset responses without inspecting remote SQLite', async t => {
  const f = await fixture(t), prepared = await f.prepare(), options = preflightOptions(f.root, f.approval());
  const corrupt = publisher(prepared); corrupt.wire.get('NOTICE.txt')![0] = 0;
  await assert.rejects(preflightPublication(prepared, corrupt.source, options, corrupt.execute), code('INTEGRITY_FAILURE'));
  const large = publisher(prepared); large.source.readAsset = async (_id, maximum) => Buffer.alloc(maximum + 1);
  await assert.rejects(preflightPublication(prepared, large.source, options, large.execute), code('RESOURCE_LIMIT'));
});

test('preflight notices draft asset ID, policy and tag changes on final recheck', async t => {
  const f = await fixture(t), prepared = await f.prepare(), options = preflightOptions(f.root, f.approval());
  for (const change of ['asset', 'policy', 'tag']) {
    const p = publisher(prepared); const read = p.source.readAsset;
    p.source.readAsset = async (...args) => {
      const bytes = await read(...args);
      if (args[0] === '305') {
        if (change === 'asset') p.draft.assets[0]!.id = 999;
        if (change === 'policy') p.policy.enabled = false;
        if (change === 'tag') p.tag.object.sha = 'b'.repeat(40);
      }
      return bytes;
    };
    await assert.rejects(preflightPublication(prepared, p.source, options, p.execute), code(change === 'policy' ? 'UNSUPPORTED' : 'INTEGRITY_FAILURE'));
  }
});

test('preflight uses private candidate copies and sanitized transport failures release admission', async t => {
  const f = await fixture(t), prepared = await f.prepare(), p = publisher(prepared), options = preflightOptions(f.root, f.approval());
  p.source.readRepository = async () => { prepared.assets.get('NOTICE.txt')!.fill(0); return p.repository; };
  assert.equal((await preflightPublication(prepared, p.source, options, p.execute)).publicationAuthorized, false);
  const second = await f.prepare(), failed = publisher(second);
  failed.source.readRepository = async () => { throw new Error('private sensitive path'); };
  await assert.rejects(preflightPublication(second, failed.source, options, failed.execute), error =>
    error instanceof WinbinError && error.code === 'INTERNAL' && !error.message.includes('private sensitive path'));
  const valid = publisher(second);
  assert.equal((await preflightPublication(second, valid.source, options, valid.execute)).phase, 'preflight-only');
});

test('preflight admission is bounded while a source read is pending', { timeout: 10000 }, async t => {
  const f = await fixture(t), prepared = await f.prepare(), p = publisher(prepared), options = preflightOptions(f.root, f.approval());
  let release!: () => void;
  let initial = true;
  p.source.readRepository = async () => {
    if (initial) { initial = false; await new Promise<void>(resolve => { release = resolve; }); }
    return p.repository;
  };
  const pending = preflightPublication(prepared, p.source, options, p.execute);
  try { await assert.rejects(preflightPublication(prepared, publisher(prepared).source, options, p.execute), code('RESOURCE_LIMIT')); }
  finally { release(); }
  assert.equal((await pending).phase, 'preflight-only');
});

test('preflight rechecks current review expiry after source work', async t => {
  const f = await fixture(t); f.review.ownership.validUntil = '2026-12-03T12:00:01.000Z';
  f.documents.set('rights-review.json', Buffer.from(JSON.stringify(f.review)));
  const prepared = await f.prepare(), p = publisher(prepared), read = p.source.readAsset;
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) });
  p.source.readAsset = async (...args) => { const bytes = await read(...args); if (args[0] === '305') t.mock.timers.tick(2000); return bytes; };
  try { await assert.rejects(preflightPublication(prepared, p.source, preflightOptions(f.root, f.approval()), p.execute), code('INTEGRITY_FAILURE')); }
  finally { t.mock.timers.reset(); }
});

test('offline preparation produces exactly seven deterministic candidate assets without rewriting v1 bytes', async t => {
  const f = await fixture(t); const original = Buffer.from(f.bundle.catalogBytes);
  const first = await f.prepare(); const second = await f.prepare();
  assert.equal(first.phase, 'candidate-only'); assert.equal(first.attested, false);
  assert.equal(first.publicationAuthorized, false); assert.equal(first.releaseVerified, false);
  assert.equal(first.assets.size, 7); assert.deepEqual(first, second);
  assert.deepEqual(f.bundle.catalogBytes, original); assert.equal(decodeCatalog(original).publication.state, 'unpublished');
  const bytes = first.assets.get('catalog.json')!; const manifest = decodePublicationManifest(bytes);
  assert.equal(manifest.dataset.generation, 1); assert.equal(manifest.citation.dataReleaseId, proposed.releaseId);
  assert.equal(first.signingSubject.sha256, digest(bytes)); assert.notEqual(first.signingSubject.sha256, manifest.datasetSha256);
  assert.deepEqual(first.assets.get(manifest.dataset.shards[0].file), f.bundle.shardBytes);
  assert.equal([...first.assets.keys()].some(name => /\.(dll|pdb|cab|exe|msu)$/i.test(name)), false);
});

test('preparation defaults to denial and rejects unresolved or expired review even with its supplied digest', async t => {
  const f = await fixture(t);
  await assert.rejects(preparePublication(f.bundle, f.documents, proposed, join(f.root, 'check')), code('UNSUPPORTED'));
  const actualDraft = await readFile(new URL('../../docs/development/evidence/m4-rights-review.draft.json', import.meta.url));
  f.documents.set('rights-review.json', actualDraft);
  await assert.rejects(f.prepare(), code('INTEGRITY_FAILURE'));
  f.review.ownership.validUntil = '2001-01-01T00:00:00.000Z';
  f.documents.set('rights-review.json', Buffer.from(JSON.stringify(f.review)));
  await assert.rejects(f.prepare(), code('INTEGRITY_FAILURE'));
});

test('preparation refuses fabricated or mutated local origins before importing SQLite', async t => {
  const f = await fixture(t);
  await assert.rejects(preparePublication({ ...f.bundle }, f.documents, proposed, join(f.root, 'check'), f.approval(), now), code('UNSUPPORTED'));
  f.bundle.shardBytes[0] = 0;
  await assert.rejects(f.prepare(), code('INTEGRITY_FAILURE'));
});

test('preparation validates document inventory, bounds and canonical legal bytes', async t => {
  const f = await fixture(t); const original = f.documents.get('NOTICE.txt')!;
  f.documents.set('NOTICE.txt', Buffer.alloc(65537));
  await assert.rejects(f.prepare(), code('RESOURCE_LIMIT'));
  f.documents.set('NOTICE.txt', original); f.documents.set('unexpected.dll', Buffer.alloc(1));
  await assert.rejects(f.prepare(), code('INVALID_INPUT'));
  f.documents.delete('unexpected.dll'); const legal = f.documents.get('LICENSE-DATABASE.txt')!; legal[0] = legal[0]! ^ 1;
  await assert.rejects(f.prepare(), code('INTEGRITY_FAILURE'));
});

test('preparation binds review to the actual indexed source, revision and shard', async t => {
  const f = await fixture(t);
  f.review.fields[0].sourceId = 'https://www.microsoft.com/wrong-source';
  f.documents.set('rights-review.json', Buffer.from(JSON.stringify(f.review)));
  await assert.rejects(f.prepare(), code('INTEGRITY_FAILURE'));
  const second = await fixture(t); second.review.indexerRevision = 'b'.repeat(40);
  second.documents.set('rights-review.json', Buffer.from(JSON.stringify(second.review)));
  await assert.rejects(second.prepare(), code('INTEGRITY_FAILURE'));
  second.review.indexerRevision = revision; second.review.shardSha256 = '0'.repeat(64);
  second.documents.set('rights-review.json', Buffer.from(JSON.stringify(second.review)));
  await assert.rejects(second.prepare(), code('INTEGRITY_FAILURE'));
});

test('preparation captures bounded document bytes once before asynchronous local validation', async t => {
  const f = await fixture(t); const original = Buffer.from(f.documents.get('NOTICE.txt')!);
  const promise = f.prepare(); f.documents.get('NOTICE.txt')!.fill(0);
  const prepared = await promise;
  assert.deepEqual(prepared.assets.get('NOTICE.txt'), original);
});

test('preparation rejects malformed release identities without claiming a real reservation', async t => {
  const f = await fixture(t);
  for (const binding of [{ ...proposed, releaseId: '../1' }, { ...proposed, shardAssetId: '0' }, { ...proposed, extra: true }]) {
    await assert.rejects(preparePublication(f.bundle, f.documents, binding, join(f.root, 'check'), f.approval(), now), code('INVALID_INPUT'));
  }
});

for (const primaryFailure of [true, false]) {
  test(`preparation safely reports denied cleanup ${primaryFailure ? 'while preserving the primary integrity code' : 'after otherwise successful validation'}`, async t => {
    const f = await fixture(t);
    if (primaryFailure) {
      f.review.fields[0].sourceId = 'https://www.microsoft.com/wrong-source';
      f.documents.set('rights-review.json', Buffer.from(JSON.stringify(f.review)));
    }
    const nativeRm = filesystem.rm;
    let denied = false;
    t.mock.method(filesystem, 'rm', async (...args: Parameters<typeof filesystem.rm>) => {
      const target = String(args[0]);
      if (target.startsWith(join(f.root, 'check')) && basename(target).startsWith('winbin-shard-')) {
        denied = true;
        throw Object.assign(new Error(`Synthetic private cleanup detail: ${target}`), { code: 'EACCES' });
      }
      return nativeRm(...args);
    });
    syncBuiltinESMExports();
    try {
      await assert.rejects(f.prepare(), error => {
        assert.ok(error instanceof WinbinError, 'Cleanup errors must remain safely typed.');
        if (primaryFailure) assert.equal(error.code, 'INTEGRITY_FAILURE');
        assert.match(error.message, /manual inspection/i);
        assert.equal(error.message.includes('Synthetic private cleanup detail'), false);
        assert.equal(error.message.includes(f.root), false);
        return true;
      });
      assert.equal(denied, true);
    } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  });
}
