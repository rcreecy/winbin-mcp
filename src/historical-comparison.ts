import { createHash } from 'node:crypto';
import { z } from 'zod';
import { historicalCatalogAssociation, historicalCatalogAssociationId } from './historical-catalog-association.js';
import { historicalReconstructionPairId, historicalReconstructionPairSchema, maxComparisonDebugIdentities } from './historical-ledger.js';
import type { HistoricalComparisonDebugIdentity, HistoricalComparisonPair, HistoricalComparisonQuery, HistoricalReconstructionPair } from './historical-ledger.js';
import { researchContext, researchContextUri } from './research.js';

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const sourceRevision = z.string().regex(/^[a-f0-9]{40}$/);
const catalogHost = 'www.catalog.update.microsoft.com';
const catalogSearchValue = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,255}$/;
const catalogUpdateId = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const hasApprovedPublicQuery = (url: URL): boolean => {
  if (!url.search) return true;
  if (url.hostname !== catalogHost) return false;
  const parameters = [...url.searchParams.entries()];
  if (url.pathname === '/Search.aspx' && parameters.length === 1 && parameters[0]?.[0] === 'q') {
    return catalogSearchValue.test(parameters[0][1]);
  }
  if (url.pathname === '/ScopedViewInline.aspx' && parameters.length === 1 && parameters[0]?.[0] === 'updateid') {
    return catalogUpdateId.test(parameters[0][1]);
  }
  return (url.pathname === '/Script/CommonTypes.js' || url.pathname === '/Script/DownloadDialog.js') && url.search === '?7';
};
const sourceUrl = z.url().max(2048).refine(value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash && url.href === value && hasApprovedPublicQuery(url);
  } catch { return false; }
}, 'Comparison provenance must use an approved credential-free HTTPS source URL.');
export const historicalComparisonQuerySchema = z.object({ filename: z.string().min(1).max(512), product: z.string().min(1).max(512), architecture: z.string().min(1).max(512), branch: z.string().min(1).max(512).nullable(), limit: z.number().int().min(1).max(16).optional() }).strict();
const historicalObservationSnapshot = z.string().regex(/^historical-scope:[a-f0-9]{64}$/);
export const historicalObservationQuerySchema = historicalComparisonQuerySchema.extend({
  cursor: z.string().min(1).max(2048).regex(/^[A-Za-z0-9_-]+$/).optional(),
  snapshot: historicalObservationSnapshot.optional(),
});
export const historicalObservationCursorSchema = z.object({ snapshot: historicalObservationSnapshot, query: sha256, last: sha256 }).strict();
export const historicalComparisonObservationSchema = z.object({
  observationId: z.string().min(1).max(128), packageId: z.string().regex(/^[a-f0-9]{64}$/), packageSha256: sha256, packageSize: z.number().int().positive().max(64 * 1024 * 1024),
  upstreamPackageId: z.string().min(1).max(512).nullable(), updateId: z.string().uuid().nullable(), upstreamRevision: z.string().min(1).max(512).nullable(),
  sourceUrl, sourceEvidenceSha256: sha256, artifactSha256: sha256, artifactSize: z.number().int().positive().max(32 * 1024 * 1024),
  product: z.string().min(1).max(512), branch: z.string().min(1).max(512), architecture: z.string().min(1).max(512),
  build: z.string().min(1).max(512).nullable(), kb: z.string().min(1).max(512).nullable(),
}).strict();
const pairSchema = z.object({ left: historicalComparisonObservationSchema, right: historicalComparisonObservationSchema, content: z.enum(['same', 'different']), relationship: z.literal('unresolved') }).strict();
const manifestFields = { snapshotSha256: sha256, query: historicalComparisonQuerySchema, pairCount: z.number().int().min(0).max(16), pairs: z.array(pairSchema).max(16) };
const legacyManifest = z.object({ schemaVersion: z.literal(2), sourceRevision, ...manifestFields }).strict();
export const historicalComparisonImplementation = 'historical-compare-v1';
export const debugComparisonImplementation = 'historical-compare-v2';
const citationText = z.string().min(1).max(256);
const projectRepository = 'https://github.com/rcreecy/winbin-mcp';
const portableCitation = z.object({
  project: z.object({ title: citationText, authors: z.array(z.object({ 'family-names': citationText, 'given-names': citationText }).strict()).min(1).max(8),
    repository: z.literal(projectRepository) }).strict(),
  software: z.object({ name: citationText, version: citationText, license: citationText }).strict(),
  contextResource: z.literal(researchContextUri),
  attributionPolicy: z.literal(projectRepository + '/blob/main/docs/RESEARCH-ATTRIBUTION.md'),
}).strict();
const portableManifest = z.object({ schemaVersion: z.literal(3), sourceRevision: z.null(),
  implementation: z.literal(historicalComparisonImplementation), ...manifestFields, citation: portableCitation }).strict();
const debugIdentity = z.object({
  observationId: sha256, guid: z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/),
  age: z.number().int().min(0).max(0xffffffff), evidenceSha256: sha256,
}).strict();
const debugManifest = z.object({ schemaVersion: z.literal(4), sourceRevision: z.null(),
  implementation: z.literal(debugComparisonImplementation), ...manifestFields, citation: portableCitation,
  debugIdentities: z.array(debugIdentity).min(1).max(maxComparisonDebugIdentities) }).strict();
const manifestEnvelope = z.discriminatedUnion('schemaVersion', [
  legacyManifest.extend({ manifestSha256: sha256 }),
  portableManifest.extend({ manifestSha256: sha256 }),
  debugManifest.extend({ manifestSha256: sha256 }),
]);

type LegacyManifest = z.infer<typeof legacyManifest> & { query: HistoricalComparisonManifestQuery };
type PortableManifest = z.infer<typeof portableManifest> & { query: HistoricalComparisonManifestQuery };
type DebugManifest = z.infer<typeof debugManifest> & { query: HistoricalComparisonManifestQuery };
type HistoricalComparisonManifestQuery = Omit<HistoricalComparisonQuery, 'limit'> & { limit: number };
export type HistoricalComparisonManifest = (LegacyManifest | PortableManifest | DebugManifest) & { manifestSha256: string };

function withDigest<T extends LegacyManifest | PortableManifest | DebugManifest>(base: T): T & { manifestSha256: string } {
  return { ...base, manifestSha256: createHash('sha256').update(JSON.stringify(base), 'utf8').digest('hex') };
}
const canonicalizePairs = (pairs: readonly HistoricalComparisonPair[]): Array<HistoricalComparisonPair> => {
  const normalized = pairs.map(pair => pairSchema.parse(pair) as HistoricalComparisonPair).sort((left, right) =>
    `${left.left.observationId}\u0000${left.right.observationId}`.localeCompare(`${right.left.observationId}\u0000${right.right.observationId}`));
  const keys = normalized.map(pair => `${pair.left.observationId}\u0000${pair.right.observationId}`);
  if (new Set(keys).size !== keys.length) throw new Error('Comparison manifest contains duplicate pairs.');
  return normalized;
};

function canonicalizeDebugIdentities(identities: readonly HistoricalComparisonDebugIdentity[], pairs: readonly HistoricalComparisonPair[]) {
  const observations = new Set(pairs.flatMap(({ left, right }) => [left.observationId, right.observationId]));
  const compared = (left: HistoricalComparisonDebugIdentity, right: HistoricalComparisonDebugIdentity) =>
    left.observationId.localeCompare(right.observationId) || left.guid.localeCompare(right.guid) ||
    left.age - right.age || left.evidenceSha256.localeCompare(right.evidenceSha256);
  const sorted = z.array(debugIdentity).min(1).max(maxComparisonDebugIdentities).parse(identities).sort(compared);
  if (sorted.some((identity, index) => !observations.has(identity.observationId) ||
      (index > 0 && compared(sorted[index - 1]!, identity) === 0))) {
    throw new Error('Comparison manifest contains a duplicate or unbound debug observation.');
  }
  return sorted;
}

function assertComparisonConsistency(query: HistoricalComparisonManifestQuery, pairs: readonly HistoricalComparisonPair[]): void {
  if (pairs.length > query.limit) throw new Error('Comparison manifest exceeds the query limit.');
  const inScope = (side: HistoricalComparisonPair['left']) => side.product === query.product &&
    side.architecture === query.architecture && (query.branch === null || side.branch === query.branch);
  for (const { left, right, content } of pairs) {
    if (!inScope(left) || !inScope(right)) throw new Error('Comparison manifest observations fall outside the comparison scope.');
    if (left.packageId === right.packageId) throw new Error('Comparison manifest pairs require distinct packages.');
    const same = left.artifactSha256 === right.artifactSha256;
    if (content !== (same ? 'same' : 'different') || (same && left.artifactSize !== right.artifactSize)) {
      throw new Error('Comparison manifest byte identity is inconsistent.');
    }
  }
}
function comparisonFields(snapshot: string, query: HistoricalComparisonQuery, pairs: readonly HistoricalComparisonPair[]) {
  const snapshotSha256 = sha256.parse(snapshot);
  const parsedQuery = historicalComparisonQuerySchema.parse(query);
  if (pairs.length > 16) throw new Error('Comparison manifest pair limit exceeded.');
  const normalizedPairs = canonicalizePairs(pairs);
  const boundedQuery = { ...parsedQuery, limit: parsedQuery.limit ?? 16 };
  assertComparisonConsistency(boundedQuery, normalizedPairs);
  return { snapshotSha256, query: boundedQuery, pairCount: normalizedPairs.length, pairs: normalizedPairs };
}

/** Build the existing schema 2 receipt when an operator supplies a source revision. */
export function buildHistoricalComparisonManifest(source: string, snapshot: string, query: HistoricalComparisonQuery, pairs: readonly HistoricalComparisonPair[]) {
  return withDigest({ schemaVersion: 2, sourceRevision: sourceRevision.parse(source), ...comparisonFields(snapshot, query, pairs) });
}

function buildPortableCitation(snapshot: string) {
  const context = researchContext(snapshot);
  const { name, version, license } = context.software;
  return portableCitation.parse({ project: context.project, software: { name, version, license },
    contextResource: researchContextUri, attributionPolicy: context.references.policy });
}

/** Installed clients can identify the projection and citation without claiming a source revision. */
export function buildPortableHistoricalComparisonManifest(snapshot: string, query: HistoricalComparisonQuery, pairs: readonly HistoricalComparisonPair[], debugIdentities: readonly HistoricalComparisonDebugIdentity[] = []) {
  const fields = comparisonFields(snapshot, query, pairs);
  const citation = buildPortableCitation('historical:' + fields.snapshotSha256);
  if (debugIdentities.length > 0) {
    return withDigest({ schemaVersion: 4, sourceRevision: null, implementation: debugComparisonImplementation,
      ...fields, citation, debugIdentities: canonicalizeDebugIdentities(debugIdentities, fields.pairs) });
  }
  return withDigest({ schemaVersion: 3, sourceRevision: null, implementation: historicalComparisonImplementation, ...fields, citation });
}

/** Verify each supported schema without substituting citation or snapshot values from the reading client. */
export function verifyHistoricalComparisonManifest(value: unknown): HistoricalComparisonManifest {
  const { manifestSha256, ...parsed } = manifestEnvelope.parse(value);
  const base = { ...parsed, query: { ...parsed.query, limit: parsed.query.limit ?? 16 } };
  if (base.pairCount !== base.pairs.length) throw new Error('Comparison manifest pair count is inconsistent.');
  const canonicalPairs = canonicalizePairs(base.pairs);
  if (JSON.stringify(canonicalPairs) !== JSON.stringify(base.pairs)) throw new Error('Comparison manifest pairs are not canonical.');
  if (base.schemaVersion === 4) {
    const canonicalIdentities = canonicalizeDebugIdentities(base.debugIdentities, canonicalPairs);
    if (JSON.stringify(canonicalIdentities) !== JSON.stringify(base.debugIdentities)) throw new Error('Comparison debug identities are not canonical.');
  }
  const verified = withDigest(base);
  if (verified.manifestSha256 !== manifestSha256) throw new Error('Comparison manifest digest mismatch.');
  assertComparisonConsistency(base.query, canonicalPairs);
  return verified;
}

const reconstructedPairProjection = z.object({
  kind: z.literal('historical-reconstruction'),
  schemaVersion: z.literal(1),
  implementation: z.literal('historical-reconstruction-v1'),
  sourceRevision: z.null(),
  pairId: sha256,
  relationship: z.literal('reconstructed-from'),
  content: z.enum(['same', 'different']),
  pair: historicalReconstructionPairSchema,
}).strict();
const reconstructedPairManifest = reconstructedPairProjection.extend({
  snapshotId: z.string().regex(/^historical-reconstruction:[a-f0-9]{64}$/),
  citation: portableCitation,
  manifestSha256: sha256,
}).strict();

const portableDigest = (value: unknown) => createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');

function reconstructionSnapshot(projection: z.infer<typeof reconstructedPairProjection>) {
  const { pair, pairId, content } = projection;
  if (historicalReconstructionPairId(pair) !== pairId ||
      content !== (pair.baseline.digest === pair.descendant.digest ? 'same' : 'different')) {
    throw new Error('Reconstruction pair identity or content mismatch.');
  }
  return 'historical-reconstruction:' + portableDigest(projection);
}

export function buildHistoricalReconstructionManifest(pairId: string, value: HistoricalReconstructionPair) {
  const base = reconstructedPairProjection.parse({
    kind: 'historical-reconstruction', schemaVersion: 1, implementation: 'historical-reconstruction-v1',
    sourceRevision: null, pairId, relationship: 'reconstructed-from',
    content: value.baseline.digest === value.descendant.digest ? 'same' : 'different',
    pair: value,
  });
  const snapshotId = reconstructionSnapshot(base);
  const envelope = { ...base, snapshotId, citation: buildPortableCitation(snapshotId) };
  return { ...envelope, manifestSha256: portableDigest(envelope) };
}

export function verifyHistoricalReconstructionManifest(value: unknown) {
  const { snapshotId, citation, manifestSha256, ...projection } = reconstructedPairManifest.parse(value);
  if (reconstructionSnapshot(projection) !== snapshotId || portableDigest({ ...projection, snapshotId, citation }) !== manifestSha256) {
    throw new Error('Reconstruction snapshot or manifest digest mismatch.');
  }
  return { ...projection, snapshotId, citation, manifestSha256 };
}

const catalogReconstructionManifest = z.object({
  kind: z.literal('historical-catalog-reconstruction'),
  schemaVersion: z.literal(1),
  associationId: sha256,
  association: historicalCatalogAssociation,
  reconstruction: reconstructedPairManifest,
  snapshotId: z.string().regex(/^historical-catalog-reconstruction:[a-f0-9]{64}$/),
  citation: portableCitation,
  manifestSha256: sha256,
}).strict();

function catalogReconstructionProjection(associationId: string, associationInput: unknown, reconstructionInput: unknown) {
  const association = historicalCatalogAssociation.parse(associationInput);
  const reconstruction = verifyHistoricalReconstructionManifest(reconstructionInput);
  if (historicalCatalogAssociationId(association) !== associationId || association.pairId !== reconstruction.pairId ||
      association.baseline.outerSha256 !== reconstruction.pair.baseline.outerSha256 ||
      association.descendant.outerSha256 !== reconstruction.pair.descendant.outerSha256) {
    throw new Error('Catalog association and reconstruction identities do not match.');
  }
  return { kind: 'historical-catalog-reconstruction' as const, schemaVersion: 1 as const,
    associationId, association, reconstruction };
}

function catalogReconstructionEnvelope(
  projection: ReturnType<typeof catalogReconstructionProjection>, citation?: z.infer<typeof portableCitation>,
) {
  const snapshotId = 'historical-catalog-reconstruction:' + portableDigest(projection);
  const envelope = { ...projection, snapshotId, citation: citation ?? buildPortableCitation(snapshotId) };
  return { ...envelope, manifestSha256: portableDigest(envelope) };
}

export function buildCatalogReconstructionManifest(associationId: string, associationInput: unknown, reconstructionInput: unknown) {
  return catalogReconstructionEnvelope(catalogReconstructionProjection(associationId, associationInput, reconstructionInput));
}

export function verifyCatalogReconstructionManifest(value: unknown) {
  const parsed = catalogReconstructionManifest.parse(value);
  const projection = catalogReconstructionProjection(parsed.associationId, parsed.association, parsed.reconstruction);
  const verified = catalogReconstructionEnvelope(projection, parsed.citation);
  if (verified.snapshotId !== parsed.snapshotId || verified.manifestSha256 !== parsed.manifestSha256) {
    throw new Error('Catalog reconstruction snapshot or manifest digest mismatch.');
  }
  return verified;
}
