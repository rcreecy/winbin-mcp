import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { encodeCatalog } from '../src/catalog.js';
import type { Catalog } from '../src/catalog.js';
import { WinbinError } from '../src/errors.js';
import { decodePublicationManifest, encodePublicationManifest, publicationManifestDigest, validatePublicationCandidate, validateStagingInputs } from '../src/publication-manifest.js';
import type { PublicationManifest, RightsReview } from '../src/publication-manifest.js';

const NOW = '2026-12-03T12:00:00.000Z';
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const code = (expected: string, message = '') => (error: unknown) =>
  error instanceof WinbinError && error.code === expected && error.message.includes(message);

function dataset(): Catalog {
  // These IDs and metadata are synthetic assertions, not actual release or rights evidence.
  return { schemaVersion: 1, generation: 7, minimumClientVersion: '0.0.0', sourceCompletedAt: '2026-12-02T12:00:00.000Z',
    generator: { revision: 'a'.repeat(40), sourceRevision: 'b'.repeat(40), nodeVersion: 'v24.15.0', sqliteVersion: '3.51.3', zlibVersion: '1.3.1-e00f703' },
    coverage: { scope: 'windows-11-24h2-x64', state: 'processed_partial', packages: 1, observations: 1, globalDenominator: null, sourceFreshness: 'unknown' },
    shards: [{ id: 'windows-11-24h2-x64', snapshotId: `local:${'c'.repeat(64)}`, compression: 'gzip', file: `${'d'.repeat(64)}.sqlite.gz`,
      compressed: { sha256: 'd'.repeat(64), size: 1024 }, uncompressed: { sha256: 'e'.repeat(64), size: 8192 } }],
    publication: { state: 'published', repository: 'rcreecy/winbin-mcp', repositoryId: '1480954989',
      release: { id: '101', tag: 'data-7', immutable: true },
      workflow: { path: '.github/workflows/publish-data.yml', ref: 'refs/heads/main', sha: 'a'.repeat(40) }, assetId: '202' } };
}
function fixture() {
  const catalog = dataset();
  const fields = ['classification', 'content.format', 'content.machine', 'content.sha256', 'content.sizeOfImage',
    'content.timestamp', 'filename', 'kb', 'packageSha256', 'recordId', 'sourceId', 'updateId'] as const;
  const notices = Buffer.from('Synthetic test notices, not a legal review.\n');
  const review: RightsReview = { policyVersion: 1, indexerRevision: catalog.generator.revision,
    shardSha256: catalog.shards[0].uncompressed.sha256,
    ownership: { decision: 'approved', reviewer: 'Synthetic reviewer', evidenceReference: 'synthetic-review-001',
      reviewedAt: '2026-12-03T00:00:00.000Z', validUntil: '2026-12-31T00:00:00.000Z' },
    fields: fields.map(field => ({ field, decision: 'approved', sourceId: 'https://support.microsoft.com/synthetic-source',
      recordId: 'compatctrl.dll', method: 'observed', termsUrl: 'https://www.microsoft.com/synthetic-terms',
      termsSha256: 'f'.repeat(64), rightsHolder: 'Synthetic rights holder', contentsTerms: 'Synthetic source-specific assessment',
      noticesSha256: digest(notices) })) };
  const reviewBytes = Buffer.from(JSON.stringify(review) + '\n');
  // No third-party legal text is copied or loaded. Fake license bytes must never pass the real pins.
  const documents = new Map<string, Buffer>([
    ['LICENSE-DATABASE.txt', Buffer.from('Fake ODC text for rejection tests.\n')],
    ['LICENSE-DOCUMENTATION.txt', Buffer.from('Fake CC text for rejection tests.\n')],
    ['NOTICE.txt', notices], ['CITATION.cff', Buffer.from(JSON.stringify({ 'cff-version': '1.2.0', type: 'software',
      'repository-code': 'https://github.com/rcreecy/winbin-mcp', license: 'Apache-2.0', title: 'Synthetic citation fixture',
      authors: [{ 'family-names': 'Reviewer', 'given-names': 'Synthetic' }] }) + '\n')], ['rights-review.json', reviewBytes],
  ]);
  const manifest: PublicationManifest = { schemaVersion: 2, dataset: catalog, datasetSha256: digest(encodeCatalog(catalog)), policyVersion: 1,
    databaseLicense: 'ODC-By-1.0', scope: 'database-rights-only',
    exclusions: ['software-copyright', 'documentation-copyright', 'third-party-content-rights', 'ownership-of-individual-facts',
      'proprietary-payload-redistribution', 'raw-upstream-content-redistribution'],
    contentsTerms: 'source-specific', persistentIdentifier: null,
    documents: [
      { role: 'database-license', file: 'LICENSE-DATABASE.txt', sha256: '11a6d83734845ad09d809667aa219857a5b985b28c258a2eebf5677668a6bd3b', size: documents.get('LICENSE-DATABASE.txt')!.length },
      { role: 'documentation-license', file: 'LICENSE-DOCUMENTATION.txt', sha256: '9ba9550ad48438d0836ddab3da480b3b69ffa0aac7b7878b5a0039e7ab429411', size: documents.get('LICENSE-DOCUMENTATION.txt')!.length },
      { role: 'notices', file: 'NOTICE.txt', sha256: digest(notices), size: notices.length },
      { role: 'citation', file: 'CITATION.cff', sha256: digest(documents.get('CITATION.cff')!), size: documents.get('CITATION.cff')!.length },
      { role: 'rights-review', file: 'rights-review.json', sha256: digest(reviewBytes), size: reviewBytes.length },
    ], citation: { repository: 'https://github.com/rcreecy/winbin-mcp', indexerRevision: catalog.generator.revision,
      softwareVersion: '0.0.0', softwareRelease: null, dataGeneration: 7, dataReleaseId: '101', persistentIdentifier: null } };
  return { manifest, documents, review, approvalDigest: digest(reviewBytes) };
}
type Fixture = ReturnType<typeof fixture>;
function withReview(f: Fixture, review: unknown): Fixture {
  const bytes = Buffer.from(JSON.stringify(review) + '\n');
  f.documents.set('rights-review.json', bytes);
  f.manifest.documents[4] = { role: 'rights-review', file: 'rights-review.json', sha256: digest(bytes), size: bytes.length };
  f.approvalDigest = digest(bytes); // Simulated out-of-band operator input, never derived by the production validator.
  return f;
}
function candidate(f: Fixture, approval: string | null = f.approvalDigest) {
  return validatePublicationCandidate(encodePublicationManifest(f.manifest), f.documents, approval, NOW);
}
async function canonicalFixture(): Promise<Fixture> {
  const f = fixture();
  // These legal/citation files are committed source inputs. The approval and rights assertions remain entirely synthetic.
  for (const [index, path] of [[0, '../../LICENSES/ODC-By-1.0.txt'], [1, '../../LICENSES/CC-BY-4.0.txt'], [3, '../../CITATION.cff']] as const) {
    const bytes = await readFile(new URL(path, import.meta.url));
    const descriptor = f.manifest.documents[index]!;
    descriptor.size = bytes.length;
    descriptor.sha256 = digest(bytes);
    f.documents.set(descriptor.file, bytes);
  }
  return f;
}

test('schema-v2 canonical wrapper roundtrips without changing schema-v1 dataset bytes', () => {
  const f = fixture();
  const originalV1 = encodeCatalog(f.manifest.dataset);
  const encoded = encodePublicationManifest(f.manifest);
  const roundtrip = decodePublicationManifest(encoded);
  assert.deepEqual(roundtrip, f.manifest);
  assert.deepEqual(encodeCatalog(roundtrip.dataset), originalV1);
  assert.deepEqual(encodePublicationManifest(Object.fromEntries(Object.entries(f.manifest).reverse())), encoded);
  assert.equal(publicationManifestDigest(f.manifest), digest(encoded));
  assert.equal(encoded.at(-1), 10);
});

test('canonical manifest rejects malformed, oversized, reformatted and duplicate-key bytes', () => {
  const bytes = encodePublicationManifest(fixture().manifest);
  for (const value of [Buffer.from('{'), bytes.subarray(0, -1), Buffer.from(` ${bytes.toString('utf8')}`),
    Buffer.from(bytes.toString('utf8').replace('"schemaVersion":2', '"schemaVersion":2,"schemaVersion":2'))]) {
    assert.throws(() => decodePublicationManifest(value), code('INTEGRITY_FAILURE'));
  }
  assert.throws(() => decodePublicationManifest(Buffer.alloc(65537)), code('RESOURCE_LIMIT'));
});

test('rejects unsupported license, scope, policy, schema and self-declared approval fields', () => {
  const f = fixture();
  for (const replacement of [{ databaseLicense: 'Apache-2.0' }, { policyVersion: 2 }, { scope: 'all-contents' },
    { contentsTerms: 'ODC-By-1.0' }, { persistentIdentifier: 'invented-doi' }, { approvedReviewSha256: f.approvalDigest }]) {
    assert.throws(() => encodePublicationManifest({ ...f.manifest, ...replacement }), code('INVALID_INPUT'));
  }
  assert.throws(() => encodePublicationManifest({ ...f.manifest, schemaVersion: 1 }), code('INCOMPATIBLE_SCHEMA'));
  assert.throws(() => encodePublicationManifest({ ...f.manifest, datasetSha256: '0'.repeat(64) }), code('INTEGRITY_FAILURE'));
  for (const key of ['databaseLicense', 'policyVersion', 'scope', 'contentsTerms']) {
    const missing = { ...f.manifest } as Record<string, unknown>; delete missing[key];
    assert.throws(() => encodePublicationManifest(missing), code('INVALID_INPUT'));
  }
});

test('fixed ordered exclusions must be explicit and cannot silently broaden the database grant', () => {
  const f = fixture();
  const missing = { ...f.manifest } as Record<string, unknown>; delete missing.exclusions;
  assert.throws(() => encodePublicationManifest(missing), code('INVALID_INPUT'));
  for (const exclusions of [[], [...f.manifest.exclusions].reverse(), [...f.manifest.exclusions.slice(1)],
    [...f.manifest.exclusions.slice(0, 5), 'payload-redistribution-allowed']]) {
    assert.throws(() => encodePublicationManifest({ ...f.manifest, exclusions }), code('INVALID_INPUT'));
  }
});

test('requires ordered exact document inventory, canonical legal pins and bounded declared bytes', () => {
  const f = fixture();
  for (const documents of [[], f.manifest.documents.slice(0, 4), [...f.manifest.documents].reverse(),
    f.manifest.documents.map((item, index) => index === 2 ? { ...item, file: '../NOTICE.txt' } : item),
    f.manifest.documents.map((item, index) => index === 2 ? { ...item, target: 'private-link' } : item)]) {
    assert.throws(() => encodePublicationManifest({ ...f.manifest, documents }), code('INVALID_INPUT'));
  }
  const altered = structuredClone(f.manifest);
  altered.documents[0]!.sha256 = '0'.repeat(64);
  assert.throws(() => encodePublicationManifest(altered), code('INTEGRITY_FAILURE', 'canonical license pin'));
  const large = structuredClone(f.manifest);
  large.documents[0]!.size = 65537;
  assert.throws(() => encodePublicationManifest(large), code('INVALID_INPUT'));
  large.documents[0]!.size = 65536;
  large.documents[1]!.size = 65536;
  assert.throws(() => encodePublicationManifest(large), code('RESOURCE_LIMIT'));
});

test('citation references must bind the exact software revision, generation and release ID', () => {
  const f = fixture();
  for (const replacement of [{ repository: 'https://github.com/other/repo' }, { indexerRevision: 'b'.repeat(40) },
    { softwareVersion: '1.0.0' }, { softwareRelease: 'v0.0.0' }, { dataGeneration: 8 }, { dataReleaseId: '102' },
    { persistentIdentifier: 'unverified-id' }]) {
    assert.throws(() => encodePublicationManifest({ ...f.manifest, citation: { ...f.manifest.citation, ...replacement } }), code('INTEGRITY_FAILURE'));
  }
});

test('operator approval is mandatory and cannot be supplied by the manifest or mismatched review bytes', () => {
  const f = fixture();
  assert.throws(() => candidate(f, null), code('UNSUPPORTED'));
  assert.throws(() => candidate(f, '0'.repeat(64)), code('INTEGRITY_FAILURE', 'operator-approved digest'));
  assert.throws(() => candidate(f, 'UPPERCASE'), code('INVALID_INPUT'));
  f.documents.set('rights-review.json', Buffer.from('{}\n'));
  assert.throws(() => candidate(f), code('INTEGRITY_FAILURE', 'operator-approved digest'));
});

test('complete synthetic rights assertions cannot approve fake legal document bytes', () => {
  assert.throws(() => candidate(fixture()), code('INTEGRITY_FAILURE', 'document bytes differ'));
});

test('review requires matching policy, dataset revision and raw uncompressed shard hash', () => {
  const original = fixture().review;
  for (const replacement of [{ policyVersion: 2 }, { indexerRevision: 'b'.repeat(40) }, { shardSha256: '0'.repeat(64) }, { arbitraryApproval: true }]) {
    const f = withReview(fixture(), { ...original, ...replacement });
    assert.throws(() => candidate(f), code('INTEGRITY_FAILURE', 'dataset or policy'));
  }
});

test('ownership decisions, opaque evidence references and expiry fail closed', () => {
  const original = fixture().review;
  for (const replacement of [{ decision: 'pending' }, { reviewer: '' }, { evidenceReference: 'C:\\private\\review' },
    { evidenceReference: 'https://internal.example/review' }, { evidenceReference: '../review' },
    { validUntil: '2026-12-03T11:59:59.999Z' }, { reviewedAt: '2026-12-04T00:00:00.000Z' }, { reviewedAt: 'yesterday' }]) {
    const f = withReview(fixture(), { ...original, ownership: { ...original.ownership, ...replacement } });
    assert.throws(() => candidate(f), code('INTEGRITY_FAILURE', 'ownership review'));
  }
  const boundary = withReview(fixture(), { ...original, ownership: { ...original.ownership, validUntil: NOW } });
  assert.throws(() => candidate(boundary), code('INTEGRITY_FAILURE', 'document bytes differ'));
});

test('review must cover all twelve ordered fields with resolved holder, terms and notice bindings', () => {
  const original = fixture().review;
  for (const fields of [original.fields.slice(1), [...original.fields, original.fields[0]]]) {
    assert.throws(() => candidate(withReview(fixture(), { ...original, fields })), code('INTEGRITY_FAILURE', 'all twelve fields'));
  }
  for (const replacement of [{ field: 'other' }, { decision: 'pending' }, { recordId: 'other.dll' }, { method: 'guessed' },
    { sourceId: 'https://microsoft.com.evil.example/file' }, { sourceId: 'http://support.microsoft.com/file' },
    { sourceId: 'https://user:password@support.microsoft.com/file' }, { termsUrl: 'https://localhost/private' },
    { termsUrl: 'https://example.com/terms?sig=private' }, { termsSha256: 'F'.repeat(64) },
    { rightsHolder: 'unknown' }, { contentsTerms: 'unresolved' }, { noticesSha256: '0'.repeat(64) }]) {
    const fields: unknown[] = [...original.fields]; fields[0] = { ...fields[0] as object, ...replacement };
    assert.throws(() => candidate(withReview(fixture(), { ...original, fields })), code('INTEGRITY_FAILURE', 'field rights review'));
  }
  assert.throws(() => candidate(withReview(fixture(), { ...original, fields: [...original.fields].reverse() })), code('INTEGRITY_FAILURE', 'field rights review'));
});

test('document byte map rejects missing/extra files, link-like values and actual byte quota violations', () => {
  const missing = fixture(); missing.documents.delete('NOTICE.txt');
  assert.throws(() => candidate(missing), code('INVALID_INPUT'));
  const extra = fixture(); extra.documents.set('../private-path', Buffer.from('data'));
  assert.throws(() => candidate(extra), code('INVALID_INPUT'));
  const linked = fixture(); linked.documents.set('NOTICE.txt', { target: 'private' } as unknown as Buffer);
  assert.throws(() => candidate(linked), code('INVALID_INPUT'));
  const oversized = fixture(); oversized.documents.set('NOTICE.txt', Buffer.alloc(65537));
  assert.throws(() => candidate(oversized), code('RESOURCE_LIMIT'));
  const aggregate = fixture();
  for (const file of ['LICENSE-DATABASE.txt', 'LICENSE-DOCUMENTATION.txt', 'NOTICE.txt']) aggregate.documents.set(file, Buffer.alloc(65536));
  assert.throws(() => candidate(aggregate), code('RESOURCE_LIMIT'));
});

test('canonical legal bytes plus synthetic operator approval exercise consistency only, not real rights approval', async () => {
  const f = await canonicalFixture();
  assert.deepEqual(candidate(f), f.manifest);
  assert.equal(candidate(f).scope, 'database-rights-only');
});

test('document bytes are fetched once so post-limit map changes cannot bypass snapshot bounds', async () => {
  const f = await canonicalFixture();
  const original = f.documents.get.bind(f.documents);
  const reads = new Map<string, number>();
  Object.defineProperty(f.documents, 'get', { value: (file: string) => {
    const count = (reads.get(file) ?? 0) + 1; reads.set(file, count);
    if (count > 1) throw new Error('Document source re-read after its byte-limit check');
    return original(file);
  } });
  assert.deepEqual(candidate(f), f.manifest);
  assert.equal(reads.size, 5);
  assert.ok([...reads.values()].every(count => count === 1));
});

test('each document tamper is rejected against an otherwise passing canonical legal fixture', async () => {
  for (const file of ['LICENSE-DATABASE.txt', 'LICENSE-DOCUMENTATION.txt', 'NOTICE.txt', 'CITATION.cff', 'rights-review.json']) {
    const f = await canonicalFixture();
    assert.deepEqual(candidate(f), f.manifest);
    f.documents.set(file, Buffer.concat([f.documents.get(file)!, Buffer.from('tampered')]));
    assert.throws(() => candidate(f), code('INTEGRITY_FAILURE', file === 'rights-review.json' ? 'operator-approved digest' : 'document bytes differ'));
  }
});

test('bound CFF JSON must agree with software identity and cannot assert unverified release identifiers', async () => {
  const original = JSON.parse((await canonicalFixture()).documents.get('CITATION.cff')!.toString('utf8')) as Record<string, unknown>;
  for (const replacement of [{ 'repository-code': 'https://github.com/foreign/repo' }, { license: 'ODC-By-1.0' },
    { version: '1.0.0' }, { doi: '10.synthetic/unverified' }, { identifiers: [] }, { 'date-released': '2026-12-03' },
    { title: '' }, { payload: 'synthetic' }, { authors: [{ 'family-names': 'Synthetic', 'given-names': 'Fixture', payload: 'synthetic' }] }, { authors: [] }, { authors: [{ 'family-names': 'Missing given name' }] }, { 'cff-version': '1.1.0' }, { type: 'dataset' }]) {
    const f = await canonicalFixture();
    const bytes = Buffer.from(JSON.stringify({ ...original, ...replacement }) + '\n');
    f.documents.set('CITATION.cff', bytes);
    f.manifest.documents[3] = { role: 'citation', file: 'CITATION.cff', sha256: digest(bytes), size: bytes.length };
    assert.throws(() => candidate(f), code('INTEGRITY_FAILURE', 'CFF citation'));
  }
  const yaml = await canonicalFixture();
  const bytes = Buffer.from('cff-version: 1.2.0\ntype: software\n');
  yaml.documents.set('CITATION.cff', bytes);
  yaml.manifest.documents[3] = { role: 'citation', file: 'CITATION.cff', sha256: digest(bytes), size: bytes.length };
  assert.throws(() => candidate(yaml), code('UNSUPPORTED', 'JSON CFF subset'));
});


test('publication and staging reject a binary notice even when its identity and review agree', async () => {
  const fixture = await canonicalFixture();
  const notice = Buffer.from([0x4d, 0x5a, 0, 0x80]);
  fixture.documents.set('NOTICE.txt', notice);
  Object.assign(fixture.manifest.documents[2]!, { size: notice.length, sha256: digest(notice) });
  for (const field of fixture.review.fields) field.noticesSha256 = digest(notice);
  withReview(fixture, fixture.review);
  const draft: Catalog = { ...fixture.manifest.dataset, generation: 1, publication: {
    state: 'unpublished', repository: 'rcreecy/winbin-mcp', repositoryId: '1480954989',
    release: null, workflow: null, assetId: null,
  } };
  const expected = code('INTEGRITY_FAILURE', 'text document');
  assert.throws(() => candidate(fixture), expected);
  assert.throws(() => validateStagingInputs(encodeCatalog(draft), fixture.documents, fixture.approvalDigest, NOW), expected);
});
