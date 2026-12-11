import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { HistoricalComparisonPair } from './historical-ledger.js';

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const text = z.string().min(1).max(512);
const sourceRevision = z.string().regex(/^[a-f0-9]{40}$/);
const componentIdentity = z.object({
  filename: text, product: text, branch: text, architecture: text,
}).strict();
const packageRef = z.object({
  packageSha256: sha256, updateId: z.string().uuid().nullable(), kb: text.nullable(),
}).strict();
const supersedence = z.object({
  source: z.literal('vendor'), status: z.enum(['declared', 'unresolved', 'conflicting']),
  predecessor: packageRef.nullable(), successor: packageRef.nullable(), evidenceSha256: sha256.nullable(),
}).strict();
const applicability = z.object({
  packageSha256: sha256, status: z.enum(['observed', 'unresolved', 'conflicting']),
  product: text, branch: text, architecture: text, build: text.nullable(), kb: text.nullable(), evidenceSha256: sha256.nullable(),
}).strict();
const versionObservation = z.object({
  packageSha256: sha256, artifactSha256: sha256, status: z.enum(['observed', 'declared', 'unresolved', 'conflicting']),
  declaredFileVersion: text.nullable(), observedFileVersion: text.nullable(), productVersion: text.nullable(), machine: z.number().int().min(0).max(65535).nullable(), evidenceSha256: sha256.nullable(),
}).strict();
const comparisonObservation = z.object({
  observationId: text, packageId: sha256, packageSha256: sha256, packageSize: z.number().int().positive().max(64 * 1024 * 1024),
  upstreamPackageId: text.nullable(), updateId: z.string().uuid().nullable(), upstreamRevision: text.nullable(),
  sourceUrl: z.url().max(2048), sourceEvidenceSha256: sha256, artifactSha256: sha256,
  artifactSize: z.number().int().positive().max(32 * 1024 * 1024), product: text, branch: text, architecture: text, build: text.nullable(), kb: text.nullable(),
}).strict();
const comparisonPair = z.object({
  left: comparisonObservation, right: comparisonObservation, content: z.enum(['same', 'different']), relationship: z.literal('unresolved'),
}).strict();
const packageCoverage = z.object({
  packageSha256: sha256, profile: z.enum(['cab-selected-pe-v1', 'cab-structural-v8']), files: z.number().int().positive().max(512),
  observedArtifacts: z.number().int().positive().max(128), eligibleMembers: z.number().int().positive().max(128).nullable(),
  unsupportedMembers: z.number().int().nonnegative().max(512).nullable(), malformedMembers: z.number().int().nonnegative().max(512).nullable(),
  uniqueContent: z.number().int().positive().max(128).nullable(), extractionReuse: z.number().int().nonnegative().max(128),
  coverage: z.literal('partial'), evidenceSha256: sha256,
}).strict();
const artifactSize = z.object({
  packageSha256: sha256, artifactSha256: sha256, status: z.enum(['matching', 'conflicting', 'unresolved']),
  vendorDeclaredBytes: z.number().int().positive().max(32 * 1024 * 1024).nullable(), observedBytes: z.number().int().positive().max(32 * 1024 * 1024).nullable(),
  vendorEvidenceSha256: sha256.nullable(), observedEvidenceSha256: sha256.nullable(),
}).strict();
const continuity = z.object({
  status: z.enum(['qualified', 'unresolved', 'conflicting']), basis: text.nullable(), evidenceSha256: sha256.nullable(),
}).strict();
const relationshipBase = z.object({
  schemaVersion: z.literal(1), sourceRevision, component: componentIdentity, pair: comparisonPair,
  coverage: z.object({ left: packageCoverage, right: packageCoverage }).strict(),
  artifactSizes: z.object({ left: artifactSize, right: artifactSize }).strict(),
  supersedence, applicability: z.object({ left: applicability, right: applicability }).strict(),
  versions: z.object({ left: versionObservation, right: versionObservation }).strict(), continuity,
}).strict();

export type HistoricalComponentIdentity = z.infer<typeof componentIdentity>;
export type HistoricalSupersedence = z.infer<typeof supersedence>;
export type HistoricalApplicability = z.infer<typeof applicability>;
export type HistoricalVersionObservation = z.infer<typeof versionObservation>;
export type HistoricalPackageCoverage = z.infer<typeof packageCoverage>;
export type HistoricalArtifactSize = z.infer<typeof artifactSize>;
export type HistoricalContinuity = z.infer<typeof continuity>;
export interface HistoricalRelationshipManifest {
  schemaVersion: 1;
  sourceRevision: string;
  component: HistoricalComponentIdentity;
  pair: HistoricalComparisonPair;
  coverage: { left: HistoricalPackageCoverage; right: HistoricalPackageCoverage };
  artifactSizes: { left: HistoricalArtifactSize; right: HistoricalArtifactSize };
  supersedence: HistoricalSupersedence;
  applicability: { left: HistoricalApplicability; right: HistoricalApplicability };
  versions: { left: HistoricalVersionObservation; right: HistoricalVersionObservation };
  continuity: HistoricalContinuity;
  manifestSha256: string;
}

const canonicalBytes = (value: Omit<HistoricalRelationshipManifest, 'manifestSha256'>): Buffer => Buffer.from(JSON.stringify(value), 'utf8');

function validateBase(value: Omit<HistoricalRelationshipManifest, 'manifestSha256'>): Omit<HistoricalRelationshipManifest, 'manifestSha256'> {
  const parsed = relationshipBase.parse(value) as Omit<HistoricalRelationshipManifest, 'manifestSha256'>;
  const pair = parsed.pair as HistoricalComparisonPair;
  const left = pair.left, right = pair.right;
  if (parsed.applicability.left.packageSha256 !== left.packageSha256 || parsed.applicability.right.packageSha256 !== right.packageSha256 ||
      parsed.versions.left.packageSha256 !== left.packageSha256 || parsed.versions.right.packageSha256 !== right.packageSha256 ||
      parsed.versions.left.artifactSha256 !== left.artifactSha256 || parsed.versions.right.artifactSha256 !== right.artifactSha256) {
    throw new Error('Historical relationship context does not bind to its comparison pair.');
  }
  for (const side of ['left', 'right'] as const) {
    const observation = parsed.pair[side];
    const applicability = parsed.applicability[side];
    if (applicability.product !== observation.product || applicability.branch !== observation.branch ||
        applicability.architecture !== observation.architecture || applicability.build !== observation.build ||
        applicability.kb !== observation.kb) {
      throw new Error('Historical applicability metadata does not bind to its comparison observation.');
    }
  }
  if (parsed.supersedence.status === 'declared') {
    const { predecessor, successor, evidenceSha256 } = parsed.supersedence;
    for (const [endpoint, observation] of [[predecessor, left], [successor, right]] as const) {
      if (!endpoint || endpoint.packageSha256 !== observation.packageSha256 ||
          endpoint.updateId !== observation.updateId || endpoint.kb !== observation.kb) {
        throw new Error('Declared supersedence endpoints do not bind to the comparison pair.');
      }
    }
    if (evidenceSha256 === null) throw new Error('Declared supersedence requires source evidence.');
  }
  for (const side of ['left', 'right'] as const) {
    const observation = parsed.pair[side];
    const coverage = parsed.coverage[side];
    if (coverage.packageSha256 !== observation.packageSha256 || coverage.observedArtifacts < 1 || coverage.extractionReuse > coverage.observedArtifacts) {
      throw new Error('Historical relationship coverage does not bind to its comparison pair.');
    }
    if (coverage.profile === 'cab-selected-pe-v1') {
      if (coverage.observedArtifacts !== 1 || coverage.eligibleMembers !== null || coverage.unsupportedMembers !== null || coverage.malformedMembers !== null || coverage.uniqueContent !== null) {
        throw new Error('Selected-member coverage has incompatible structural counters.');
      }
    } else if (coverage.eligibleMembers === null || coverage.unsupportedMembers === null || coverage.malformedMembers === null || coverage.uniqueContent === null ||
      coverage.observedArtifacts > coverage.eligibleMembers || coverage.uniqueContent > coverage.observedArtifacts ||
      coverage.unsupportedMembers + coverage.malformedMembers > coverage.eligibleMembers) {
      throw new Error('Structural coverage counters are incomplete or inconsistent.');
    }
    const size = parsed.artifactSizes[side];
    if (size.packageSha256 !== observation.packageSha256 || size.artifactSha256 !== observation.artifactSha256) {
      throw new Error('Historical artifact-size evidence does not bind to its comparison pair.');
    }
    if (size.vendorDeclaredBytes === null ? size.vendorEvidenceSha256 !== null : size.vendorEvidenceSha256 === null) {
      throw new Error('Vendor size evidence must be explicitly bound or explicitly absent.');
    }
    if (size.observedBytes === null ? size.observedEvidenceSha256 !== null : size.observedEvidenceSha256 === null) {
      throw new Error('Observed artifact size evidence must be explicitly bound or explicitly absent.');
    }
    if (size.status === 'matching' && (size.vendorDeclaredBytes === null || size.observedBytes === null || size.vendorDeclaredBytes !== size.observedBytes)) {
      throw new Error('Matching artifact-size evidence must contain equal declarations.');
    }
    if (size.status === 'conflicting' && (size.vendorDeclaredBytes === null || size.observedBytes === null || size.vendorDeclaredBytes === size.observedBytes)) {
      throw new Error('Conflicting artifact-size evidence must contain differing declarations.');
    }
    if (size.status === 'unresolved' && size.vendorDeclaredBytes !== null && size.observedBytes !== null) {
      throw new Error('Complete artifact-size evidence cannot remain unresolved.');
    }
  }
  const claims = [parsed.applicability.left, parsed.applicability.right];
  if (claims.some(claim => claim.status !== 'unresolved' && claim.evidenceSha256 === null)) throw new Error('Applicability claims require source evidence.');
  const versions = [parsed.versions.left, parsed.versions.right];
  if (versions.some(version => version.status !== 'unresolved' && version.evidenceSha256 === null)) throw new Error('Version claims require source evidence.');
  if (parsed.continuity.status === 'qualified' && (parsed.continuity.basis === null || parsed.continuity.evidenceSha256 === null)) throw new Error('Qualified continuity requires source evidence.');
  if (parsed.continuity.status === 'conflicting' && parsed.continuity.evidenceSha256 === null) throw new Error('Conflicting continuity requires source evidence.');
  return parsed;
}

/** Build a bounded, typed relationship receipt without inferring installation or lineage. */
export function buildHistoricalRelationshipManifest(source: string, input: Omit<HistoricalRelationshipManifest, 'schemaVersion' | 'sourceRevision' | 'manifestSha256'>): HistoricalRelationshipManifest {
  sourceRevision.parse(source);
  const base = validateBase({ schemaVersion: 1, sourceRevision: source, ...input });
  return { ...base, manifestSha256: createHash('sha256').update(canonicalBytes(base)).digest('hex') };
}

/** Verify the digest and cross-field bindings, returning a defensive canonical copy. */
export function verifyHistoricalRelationshipManifest(value: unknown): HistoricalRelationshipManifest {
  if (!value || typeof value !== 'object' || !('manifestSha256' in value)) throw new Error('Historical relationship digest is missing.');
  const candidate = value as Record<string, unknown>;
  const digest = sha256.parse(candidate.manifestSha256);
  const base = validateBase({
    schemaVersion: candidate.schemaVersion as 1, sourceRevision: candidate.sourceRevision as string,
    component: candidate.component as HistoricalComponentIdentity, pair: candidate.pair as HistoricalComparisonPair,
    coverage: candidate.coverage as { left: HistoricalPackageCoverage; right: HistoricalPackageCoverage },
    artifactSizes: candidate.artifactSizes as { left: HistoricalArtifactSize; right: HistoricalArtifactSize },
    supersedence: candidate.supersedence as HistoricalSupersedence,
    applicability: candidate.applicability as { left: HistoricalApplicability; right: HistoricalApplicability },
    versions: candidate.versions as { left: HistoricalVersionObservation; right: HistoricalVersionObservation },
    continuity: candidate.continuity as HistoricalContinuity,
  });
  const actual = createHash('sha256').update(canonicalBytes(base)).digest('hex');
  if (actual !== digest) throw new Error('Historical relationship digest mismatch.');
  return { ...base, pair: structuredClone(base.pair) as HistoricalComparisonPair, manifestSha256: digest };
}
