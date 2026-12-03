import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import filesystem, { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { decodeCatalog } from '../src/catalog.js';
import { decodeCheckpoint, encodeCheckpoint } from '../src/checkpoint.js';
import { WinbinError } from '../src/errors.js';
import { decodePublicationManifest } from '../src/publication-manifest.js';
import { preparePublication } from '../src/publication-preparation.js';
import { checkPublicationRepository, preflightPublication } from '../src/publication-preflight.js';
import type { PublicationPreflightOptions, PublicationPreflightSource } from '../src/publication-preflight.js';
import type { PreparedPublication } from '../src/publication-preparation.js';
import type { ProvenanceExecutor } from '../src/provenance.js';
import { validatePublicationRelease, validatePublicationReleaseCandidate } from '../src/release-policy.js';
import { buildLocalBundle } from '../src/shard.js';

const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const code = (expected: string) => (error: unknown) => error instanceof WinbinError && error.code === expected;
const revision = 'a'.repeat(40);
const proposed = { releaseId: '101', shardAssetId: '202' }; // Synthetic, not actual GitHub reservations.
const now = '2026-12-03T12:00:00.000Z';
const roots = await readFile(new URL('../../trust/github-2026-12-02.jsonl', import.meta.url));
async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(join(await realpath(tmpdir()), 'winbin-preparation-test-')));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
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
