import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildCatalogReconstructionManifest, buildHistoricalComparisonManifest, buildHistoricalReconstructionManifest,
  buildPortableHistoricalComparisonManifest, verifyCatalogReconstructionManifest, verifyHistoricalComparisonManifest, verifyHistoricalReconstructionManifest } from '../src/historical-comparison.js';
import { historicalReconstructionPairId } from '../src/historical-ledger.js';
import { historicalCatalogAssociation, historicalCatalogAssociationId } from '../src/historical-catalog-association.js';
import type { HistoricalComparisonPair, HistoricalReconstructionPair } from '../src/historical-ledger.js';

const observation = (id: string, artifact: string) => ({ observationId: id, packageId: id.padStart(64, '0'), packageSha256: id.padStart(64, '0'), packageSize: 1000,
  upstreamPackageId: null, updateId: '12345678-1234-4234-8234-123456789abc', upstreamRevision: null, sourceUrl: `https://example.test/${id}.cab`, sourceEvidenceSha256: 'e'.repeat(64), artifactSha256: artifact.padStart(64, '0'), artifactSize: 100,
  product: 'Windows', branch: '24H2', architecture: 'x64', build: null, kb: null });
const pair = (left: string, right: string, content: 'same' | 'different'): HistoricalComparisonPair => ({ left: observation(left, content === 'same' ? 'a' : left), right: observation(right, content === 'same' ? 'a' : right), content, relationship: 'unresolved' });

test('comparison manifest sorts, binds source revision and verifies exact canonical bytes', () => {
  const query = { filename: 'test.dll', product: 'Windows', architecture: 'x64', branch: null, limit: 16 };
  const built = buildHistoricalComparisonManifest('a'.repeat(40), 'b'.repeat(64), query, [pair('2', '3', 'different'), pair('1', '2', 'same')]);
  assert.deepEqual(built.pairs.map(value => value.left.observationId), ['1', '2']);
  assert.equal(built.pairCount, 2); assert.match(built.manifestSha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(verifyHistoricalComparisonManifest(built), built);
  const changed = structuredClone(built); changed.pairs[0]!.left.build = 'changed'; assert.throws(() => verifyHistoricalComparisonManifest(changed), /digest mismatch/);
  const snapshotChanged = structuredClone(built); snapshotChanged.snapshotSha256 = 'c'.repeat(64); assert.throws(() => verifyHistoricalComparisonManifest(snapshotChanged), /digest mismatch/);
  const snapshotMissing = structuredClone(built); delete (snapshotMissing as Partial<typeof built>).snapshotSha256; assert.throws(() => verifyHistoricalComparisonManifest(snapshotMissing), /expected string|required/);
});

test('comparison manifest rejects duplicate pairs, unsupported continuity and excess output', () => {
  const query = { filename: 'test.dll', product: 'Windows', architecture: 'x64', branch: null };
  assert.throws(() => buildHistoricalComparisonManifest('a'.repeat(40), 'b'.repeat(64), query, [pair('1', '2', 'same'), pair('1', '2', 'same')]), /duplicate/);
  assert.throws(() => buildHistoricalComparisonManifest('a'.repeat(40), 'b'.repeat(64), query, Array.from({ length: 17 }, (_, index) => pair(String(index), String(index + 1), 'different'))), /limit/);
  assert.throws(() => verifyHistoricalComparisonManifest({ schemaVersion: 2, sourceRevision: 'a'.repeat(40), query, pairCount: 0, pairs: [], manifestSha256: '0'.repeat(64), continuity: 'verified' }), /expected string|required|unrecognized|digest mismatch/);
});

test('comparison verifier rejects duplicate and reversed pairs even with recomputed digests', () => {
  const query = { filename: 'test.dll', product: 'Windows', architecture: 'x64', branch: null };
  const built = buildHistoricalComparisonManifest('a'.repeat(40), 'b'.repeat(64), query, [pair('1', '2', 'same'), pair('2', '3', 'different')]);
  for (const pairs of [[built.pairs[0], built.pairs[0]], [built.pairs[1], built.pairs[0]]]) {
    const base = { schemaVersion: 2 as const, sourceRevision: built.sourceRevision, snapshotSha256: built.snapshotSha256, query: built.query, pairCount: pairs.length, pairs };
    const manifest = { ...base, manifestSha256: createHash('sha256').update(JSON.stringify(base)).digest('hex') };
    assert.throws(() => verifyHistoricalComparisonManifest(manifest), /duplicate|canonical/);
  }
});

test('comparison manifests enforce their query and byte-identity semantics even with a valid digest', () => {
  const query = { filename: 'test.dll', product: 'Windows', architecture: 'x64', branch: '24H2', limit: 2 };
  const observations = [pair('1', '2', 'same'), pair('3', '4', 'different')];
  const snapshot = 'b'.repeat(64);
  const compatible = [
    buildHistoricalComparisonManifest('a'.repeat(40), snapshot, query, observations),
    buildPortableHistoricalComparisonManifest(snapshot, query, observations),
  ];
  const edits = [
    { query: { ...query, limit: 1 } },
    { query: { ...query, product: 'Other product' } },
    { query: { ...query, architecture: 'x86' } },
    { query: { ...query, branch: '23H2' } },
    { pairs: [{ ...observations[0]!, content: 'different' }, observations[1]!] },
    { pairs: [{ ...observations[0]!, right: { ...observations[0]!.right, artifactSize: 101 } }, observations[1]!] },
    { pairs: [{ ...observations[0]!, right: { ...observations[0]!.right, packageId: observations[0]!.left.packageId } }, observations[1]!] },
  ];
  for (const { manifestSha256, ...valid } of compatible) {
    assert.deepEqual(verifyHistoricalComparisonManifest({ ...valid, manifestSha256 }), { ...valid, manifestSha256 });
    for (const edit of edits) {
      const inconsistent = { ...valid, ...edit };
      const digest = createHash('sha256').update(JSON.stringify(inconsistent)).digest('hex');
      assert.throws(() => verifyHistoricalComparisonManifest({ ...inconsistent, manifestSha256: digest }), /comparison scope|byte identity|query limit|distinct packages/i);
    }
  }
  assert.throws(() => buildPortableHistoricalComparisonManifest(snapshot, { ...query, limit: 1 }, observations), /query limit/);
  const crossBranch = { ...observations[0]!, right: { ...observations[0]!.right, branch: '23H2' } };
  const unscoped = buildPortableHistoricalComparisonManifest(snapshot, { ...query, branch: null }, [crossBranch]);
  assert.deepEqual(verifyHistoricalComparisonManifest(unscoped), unscoped);
});
test('portable provenance roundtrip retains evidence and rejects private or incomplete citations', () => {
  const query = { filename: 'test.dll', product: 'Windows', architecture: 'x64', branch: null };
  const built = buildHistoricalComparisonManifest('a'.repeat(40), 'b'.repeat(64), query, [pair('1', '2', 'different')]);
  const roundTrip = verifyHistoricalComparisonManifest(JSON.parse(JSON.stringify(built)));
  assert.deepEqual(roundTrip, built);
  assert.equal(roundTrip.pairs[0]!.left.sourceUrl, 'https://example.test/1.cab');
  assert.equal(roundTrip.pairs[0]!.left.sourceEvidenceSha256, 'e'.repeat(64));

  const missingEvidence = structuredClone(built);
  delete (missingEvidence.pairs[0]!.left as unknown as Record<string, unknown>).sourceEvidenceSha256;
  assert.throws(() => verifyHistoricalComparisonManifest(missingEvidence), /expected string|required|digest mismatch/);

  const privatePath = structuredClone(built);
  privatePath.pairs[0]!.left.sourceUrl = 'file:///private/research/source.cab';
  assert.throws(() => verifyHistoricalComparisonManifest(privatePath), /HTTPS|Invalid input/);
});

test('portable provenance permits only bounded public Catalog query citations', () => {
  const query = { filename: 'test.dll', product: 'Windows', architecture: 'x64', branch: null };
  const withSourceUrl = (sourceUrl: string) => {
    const candidate = structuredClone(pair('1', '2', 'different'));
    candidate.left.sourceUrl = sourceUrl;
    return candidate;
  };
  const accepted = 'https://www.catalog.update.microsoft.com/Search.aspx?q=2026-11%20Windows%2011%20Version%2025H2%20x64';
  const built = buildHistoricalComparisonManifest('a'.repeat(40), 'b'.repeat(64), query, [withSourceUrl(accepted)]);
  assert.equal(verifyHistoricalComparisonManifest(built).pairs[0]!.left.sourceUrl, accepted);

  for (const sourceUrl of [
    'https://example.test/1.cab?token=secret',
    'https://www.catalog.update.microsoft.com/Search.aspx?q=token%3Asecret',
    'https://www.catalog.update.microsoft.com/ScopedViewInline.aspx?updateid=12345678-1234-4234-8234-123456789abc&token=secret',
    'https://example.test/1.cab#token=secret',
  ]) {
    assert.throws(() => buildHistoricalComparisonManifest('a'.repeat(40), 'b'.repeat(64), query, [withSourceUrl(sourceUrl)]), /approved|HTTPS|Invalid input/);
  }
});

test('portable reconstruction binds exact versions, qualified continuity and citation', () => {
  const pair: HistoricalReconstructionPair = {
    profile: 'pa31-reverse-forward-v1', component: 'Microsoft-Windows-Test', filename: 'test.dll',
    architecture: 'amd64', language: 'neutral', publicKeyToken: '31bf3856ad364e35',
    baseline: { closureId: '1'.repeat(64), outerSha256: '2'.repeat(64), version: '10.0.26100.1',
      bytes: 100, digest: '3'.repeat(64), expectedDigest: '3'.repeat(64), manifestReceiptSha256: '4'.repeat(64) },
    descendant: { closureId: '5'.repeat(64), outerSha256: '6'.repeat(64), version: '10.0.26100.2',
      bytes: 200, digest: '7'.repeat(64), expectedDigest: '7'.repeat(64), manifestReceiptSha256: '8'.repeat(64) },
    reconstructionReceiptSha256: 'a'.repeat(64), configurationSha256: 'b'.repeat(64), implementationSha256: 'c'.repeat(64),
  };
  const id = historicalReconstructionPairId(pair);
  const manifest = buildHistoricalReconstructionManifest(id, pair);
  assert.equal(manifest.relationship, 'reconstructed-from');
  assert.equal(manifest.content, 'different');
  assert.deepEqual(verifyHistoricalReconstructionManifest(JSON.parse(JSON.stringify(manifest))), manifest);
  assert.throws(() => buildHistoricalReconstructionManifest('d'.repeat(64), pair), /identity or content mismatch/);
  assert.throws(() => verifyHistoricalReconstructionManifest({ ...manifest, snapshotId: 'historical-reconstruction:' + 'd'.repeat(64) }), /snapshot or manifest digest mismatch/);
  assert.throws(() => verifyHistoricalReconstructionManifest({ ...manifest, content: 'same' }), /identity or content mismatch/);
  const cite = { ...manifest.citation, software: { ...manifest.citation.software, version: 'different' } };
  assert.throws(() => verifyHistoricalReconstructionManifest({ ...manifest, citation: cite }), /manifest digest mismatch/);
  assert.throws(() => buildHistoricalReconstructionManifest(id, {
    ...pair, descendant: { ...pair.descendant, expectedDigest: 'f'.repeat(64) },
  }), /matching independent digests/);
  const association = historicalCatalogAssociation.parse({
    schemaVersion: 1, pairId: id, product: 'Windows Server', branch: '24H2', architecture: 'x64', sourceRevision: 'a'.repeat(40),
    baseline: { updateId: '11111111-1111-4111-8111-111111111111', outerSha256: pair.baseline.outerSha256,
      captureSha256: 'b'.repeat(64), manifestSha256: 'c'.repeat(64) },
    descendant: { updateId: '22222222-2222-4222-8222-222222222222', outerSha256: pair.descendant.outerSha256,
      captureSha256: 'd'.repeat(64), manifestSha256: 'e'.repeat(64) },
    detailSha256: 'f'.repeat(64), evidenceSha256: '9'.repeat(64),
  });
  const associationId = historicalCatalogAssociationId(association);
  const scoped = buildCatalogReconstructionManifest(associationId, association, manifest);
  assert.deepEqual(verifyCatalogReconstructionManifest(JSON.parse(JSON.stringify(scoped))), scoped);
  assert.deepEqual(scoped.reconstruction, manifest);
  assert.deepEqual(scoped.citation, manifest.citation);
  const { manifestSha256: _outerDigest, snapshotId: _outerSnapshot, ...original } = scoped;
  const { manifestSha256: _innerDigest, ...originalReconstruction } = original.reconstruction;
  const previousCitation = { ...scoped.citation, software: { ...scoped.citation.software, version: '0.0.0-prior' } };
  const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
  const previousReconstruction = { ...originalReconstruction, citation: previousCitation };
  const { citation: _outerCitation, ...base } = original;
  const projection = { ...base, reconstruction: { ...previousReconstruction, manifestSha256: digest(previousReconstruction) } };
  const previousEnvelope = { ...projection, snapshotId: 'historical-catalog-reconstruction:' + digest(projection), citation: previousCitation };
  const previous = { ...previousEnvelope, manifestSha256: digest(previousEnvelope) };
  assert.deepEqual(verifyCatalogReconstructionManifest(JSON.parse(JSON.stringify(previous))), previous);
  assert.throws(() => verifyCatalogReconstructionManifest({ ...previous, citation: scoped.citation }), /manifest digest mismatch/);
  assert.throws(() => verifyCatalogReconstructionManifest({ ...previous, reconstruction: manifest }), /manifest digest mismatch/);
  assert.throws(() => verifyCatalogReconstructionManifest({
    ...scoped, association: { ...association, evidenceSha256: '0'.repeat(64) },
  }), /manifest digest mismatch/);
  assert.throws(() => verifyCatalogReconstructionManifest({
    ...scoped, association: { ...association, baseline: { ...association.baseline, outerSha256: '0'.repeat(64) } },
  }), /identities do not match/);
});

test('retained Catalog reconstruction receipts verify the recorded portable snapshot', t => {
  const readEvidence = (name: string) =>
    readFileSync(new URL(`../../docs/development/evidence/${name}`, import.meta.url), 'utf8');
  const sha256 = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
  const prior = JSON.parse(readEvidence('historical-b1-reconstruction-portable-2026-12-11.json'));
  const recorded = JSON.parse(readEvidence('historical-h3-server-catalog-association-2026-12-11.json'));
  const declarations = readEvidence('historical-h3-server-lcu-declarations-2026-12-11.json');
  const proof = JSON.parse(declarations);
  // The original local evidence used CRLF. Git stores the same document with LF.
  const originalDeclarationSha256 = sha256(declarations.replace(/\r?\n/g, '\r\n'));
  assert.equal(originalDeclarationSha256, recorded.declarationEvidenceSha256);
  const reconstruction = verifyHistoricalReconstructionManifest(prior.manifest);
  assert.deepEqual(reconstruction, prior.manifest);
  assert.equal(reconstruction.manifestSha256, recorded.priorManifestSha256);
  assert.equal(reconstruction.pairId, proof.reconstructionReplay.pairId);
  assert.deepEqual([reconstruction.pair.baseline.outerSha256, reconstruction.pair.descendant.outerSha256],
    proof.reconstructionReplay.endpoints.map((endpoint: { outerSha256: string }) => endpoint.outerSha256));
  const file = (declaration: { catalogUpdateId: string; captureSha256: string; manifestSha256: string }, outerSha256: string) => ({
    updateId: declaration.catalogUpdateId, outerSha256,
    captureSha256: declaration.captureSha256, manifestSha256: declaration.manifestSha256,
  });
  const association = historicalCatalogAssociation.parse({
    schemaVersion: 1, pairId: reconstruction.pairId, product: 'Windows Server', branch: '24H2', architecture: 'x64',
    sourceRevision: proof.sourceRevision,
    baseline: file(proof.declarations[0], reconstruction.pair.baseline.outerSha256),
    descendant: file(proof.declarations[1], reconstruction.pair.descendant.outerSha256),
    detailSha256: proof.retainedCatalogRelationship.details[0].detailSha256,
    evidenceSha256: originalDeclarationSha256,
  });
  assert.equal(sha256(JSON.stringify(association)), recorded.reviewedAssociationSha256);
  const associationId = historicalCatalogAssociationId(association);
  assert.equal(associationId, recorded.pairedCatalogAssociation.catalogAssociationId);
  const scoped = buildCatalogReconstructionManifest(associationId, association, reconstruction);
  const serialized = JSON.stringify(scoped);
  assert.deepEqual(verifyCatalogReconstructionManifest(JSON.parse(serialized)), scoped);
  assert.equal(scoped.snapshotId, recorded.scopedSnapshotId);
  assert.equal(scoped.manifestSha256, recorded.scopedManifestSha256);
  assert.deepEqual(scoped.citation, reconstruction.citation);
  assert.throws(() => verifyCatalogReconstructionManifest({
    ...scoped, association: { ...association, evidenceSha256: sha256(declarations.replace(/\r\n/g, '\n')) },
  }), /manifest digest mismatch/);
  assert.throws(() => verifyCatalogReconstructionManifest({
    ...scoped, association: { ...association, baseline: association.descendant, descendant: association.baseline },
  }), /identities do not match/);
  t.diagnostic(JSON.stringify({ platform: process.platform, arch: process.arch, node: process.version,
    snapshotId: scoped.snapshotId, manifestSha256: scoped.manifestSha256 }));
});
