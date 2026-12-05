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
    artifactSha256: leftArtifact, artifactSize: 198088, build: '26100.1', kb: 'KB5045520' },
  right: { observationId: '3'.repeat(64), packageId: '4'.repeat(64), packageSha256: rightPackage, packageSize: 9336913,
    upstreamPackageId: null, updateId: null, upstreamRevision: null, sourceUrl: 'https://example.test/kb5046339.cab', sourceEvidenceSha256: evidence,
    artifactSha256: rightArtifact, artifactSize: 198088, build: '26100.1', kb: 'KB5046339' },
  content: 'different', relationship: 'unresolved',
};
const input = {
  component: { filename: 'compatctrl.dll', product: 'Windows 11', branch: '24H2', architecture: 'x64' }, pair,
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
