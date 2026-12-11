import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildHistoricalRelationshipManifest, verifyHistoricalRelationshipManifest } from '../src/historical-relationship.js';
import type { HistoricalComparisonPair } from '../src/historical-ledger.js';

const leftPackage = 'a34deafa4164f5560519bbc2b83a9ef63ebfd1b152140e37715016e06dfe1b03';
const rightPackage = 'e83488a7adc22b45e130ab230c878fd457118e2e05e995a5f8f6d7e38e8df613';
const leftArtifact = 'e6e4dfeb25cbd1e2cb0d3c4ec665536e97573902ee4ca066f95b2d740f17d583';
const rightArtifact = '53395103ac4eccd6174c371d8d397233a7fbf1f440cd206807271703bd1f4160';
const evidence = 'f'.repeat(64);
const pair: HistoricalComparisonPair = {
  left: { observationId: '1'.repeat(64), packageId: '2'.repeat(64), packageSha256: leftPackage, packageSize: 9333093,
    upstreamPackageId: null, updateId: null, upstreamRevision: null, sourceUrl: 'https://example.test/kb5045520.cab', sourceEvidenceSha256: evidence,
    artifactSha256: leftArtifact, artifactSize: 198088, product: 'Windows 11', branch: '24H2', architecture: 'x64', build: '26100.1', kb: 'KB5045520' },
  right: { observationId: '3'.repeat(64), packageId: '4'.repeat(64), packageSha256: rightPackage, packageSize: 9336913,
    upstreamPackageId: null, updateId: null, upstreamRevision: null, sourceUrl: 'https://example.test/kb5046339.cab', sourceEvidenceSha256: evidence,
    artifactSha256: rightArtifact, artifactSize: 198088, product: 'Windows 11', branch: '24H2', architecture: 'x64', build: '26100.1', kb: 'KB5046339' },
  content: 'different', relationship: 'unresolved',
};
const input = {
  component: { filename: 'compatctrl.dll', product: 'Windows 11', branch: '24H2', architecture: 'x64' }, pair,
  coverage: {
    left: { packageSha256: leftPackage, profile: 'cab-selected-pe-v1' as const, files: 57, observedArtifacts: 1, eligibleMembers: null, unsupportedMembers: null, malformedMembers: null, uniqueContent: null, extractionReuse: 0, coverage: 'partial' as const, evidenceSha256: evidence },
    right: { packageSha256: rightPackage, profile: 'cab-structural-v8' as const, files: 57, observedArtifacts: 11, eligibleMembers: 11, unsupportedMembers: 0, malformedMembers: 0, uniqueContent: 11, extractionReuse: 0, coverage: 'partial' as const, evidenceSha256: evidence },
  },
  artifactSizes: {
    left: { packageSha256: leftPackage, artifactSha256: leftArtifact, status: 'conflicting' as const, vendorDeclaredBytes: 198064, observedBytes: 198088, vendorEvidenceSha256: evidence, observedEvidenceSha256: evidence },
    right: { packageSha256: rightPackage, artifactSha256: rightArtifact, status: 'unresolved' as const, vendorDeclaredBytes: null, observedBytes: 198088, vendorEvidenceSha256: null, observedEvidenceSha256: evidence },
  },
  supersedence: { source: 'vendor' as const, status: 'declared' as const,
    predecessor: { packageSha256: leftPackage, updateId: null, kb: 'KB5045520' }, successor: { packageSha256: rightPackage, updateId: null, kb: 'KB5046339' }, evidenceSha256: evidence },
  applicability: {
    left: { packageSha256: leftPackage, status: 'observed' as const, product: 'Windows 11', branch: '24H2', architecture: 'x64', build: '26100.1', kb: 'KB5045520', evidenceSha256: evidence },
    right: { packageSha256: rightPackage, status: 'observed' as const, product: 'Windows 11', branch: '24H2', architecture: 'x64', build: '26100.1', kb: 'KB5046339', evidenceSha256: evidence },
  },
  versions: {
    left: { packageSha256: leftPackage, artifactSha256: leftArtifact, status: 'unresolved' as const, declaredFileVersion: '10.0.26100.2005', observedFileVersion: null, productVersion: null, machine: 34404, evidenceSha256: null },
    right: { packageSha256: rightPackage, artifactSha256: rightArtifact, status: 'observed' as const, declaredFileVersion: '10.0.26100.2154', observedFileVersion: '10.0.26100.2154', productVersion: null, machine: 34404, evidenceSha256: evidence },
  },
  continuity: { status: 'unresolved' as const, basis: 'supersedence and differing bytes do not establish component continuity', evidenceSha256: null },
};

test('relationship manifest keeps supersedence, applicability, versions and continuity separate', () => {
  const manifest = buildHistoricalRelationshipManifest('a'.repeat(40), input);
  assert.equal(manifest.supersedence.status, 'declared');
  assert.equal(manifest.applicability.left.status, 'observed');
  assert.equal(manifest.versions.right.observedFileVersion, '10.0.26100.2154');
  assert.equal(manifest.coverage.right.observedArtifacts, 11);
  assert.equal(manifest.artifactSizes.left.status, 'conflicting');
  assert.equal(manifest.continuity.status, 'unresolved');
  assert.deepEqual(verifyHistoricalRelationshipManifest(manifest), manifest);
});

test('relationship manifest rejects context drift and preserves explicit conflicts', () => {
  const manifest = buildHistoricalRelationshipManifest('a'.repeat(40), { ...input, continuity: { status: 'conflicting', basis: 'sources disagree', evidenceSha256: evidence } });
  assert.equal(verifyHistoricalRelationshipManifest(manifest).continuity.status, 'conflicting');
  const drifted = structuredClone(manifest); drifted.versions.left.artifactSha256 = rightArtifact;
  assert.throws(() => verifyHistoricalRelationshipManifest(drifted), /does not bind|digest mismatch/);
  const tampered = structuredClone(manifest); tampered.continuity.basis = 'tampered';
  assert.throws(() => verifyHistoricalRelationshipManifest(tampered), /digest mismatch/);
});

test('relationship manifest rejects incomplete v8 coverage and unbound size disagreement', () => {
  assert.throws(() => buildHistoricalRelationshipManifest('a'.repeat(40), { ...input, coverage: { ...input.coverage, right: { ...input.coverage.right, eligibleMembers: null } } }), /Structural coverage/);
  assert.throws(() => buildHistoricalRelationshipManifest('a'.repeat(40), { ...input, artifactSizes: { ...input.artifactSizes, left: { ...input.artifactSizes.left, observedBytes: 198064 } } }), /Conflicting artifact-size/);
});

test('relationship manifest rejects version or supersedence provenance drift from distinct builds', () => {
  assert.throws(() => buildHistoricalRelationshipManifest('a'.repeat(40), {
    ...input,
    applicability: { ...input.applicability, right: { ...input.applicability.right, build: '26100.9999' } },
  }), /applicability metadata does not bind/);
  assert.throws(() => buildHistoricalRelationshipManifest('a'.repeat(40), {
    ...input,
    supersedence: { ...input.supersedence, successor: { ...input.supersedence.successor, packageSha256: leftPackage } },
  }), /supersedence endpoints do not bind/);
  assert.throws(() => buildHistoricalRelationshipManifest('a'.repeat(40), {
    ...input,
    supersedence: { ...input.supersedence, predecessor: { ...input.supersedence.predecessor, kb: 'KB5046339' } },
  }), /supersedence endpoints do not bind/);
  assert.throws(() => buildHistoricalRelationshipManifest('a'.repeat(40), {
    ...input,
    supersedence: { ...input.supersedence, successor: { ...input.supersedence.successor, updateId: '7e7e5118-da98-4337-bd58-690d91d98c12' } },
  }), /supersedence endpoints do not bind/);
  const verified = verifyHistoricalRelationshipManifest(buildHistoricalRelationshipManifest('a'.repeat(40), input));
  assert.equal(verified.applicability.left.build, pair.left.build);
  assert.equal(verified.applicability.right.build, pair.right.build);
  assert.equal(verified.continuity.status, 'unresolved');
});
