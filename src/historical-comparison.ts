import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { HistoricalComparisonPair, HistoricalComparisonQuery } from './historical-ledger.js';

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
const querySchema = z.object({ filename: z.string().min(1).max(512), product: z.string().min(1).max(512), architecture: z.string().min(1).max(512), branch: z.string().min(1).max(512).nullable(), limit: z.number().int().min(1).max(16).optional() }).strict();
const observationSchema = z.object({
  observationId: z.string().min(1).max(128), packageId: z.string().regex(/^[a-f0-9]{64}$/), packageSha256: sha256, packageSize: z.number().int().positive().max(64 * 1024 * 1024),
  upstreamPackageId: z.string().min(1).max(512).nullable(), updateId: z.string().uuid().nullable(), upstreamRevision: z.string().min(1).max(512).nullable(),
  sourceUrl, sourceEvidenceSha256: sha256, artifactSha256: sha256, artifactSize: z.number().int().positive().max(32 * 1024 * 1024),
  product: z.string().min(1).max(512), branch: z.string().min(1).max(512), architecture: z.string().min(1).max(512),
  build: z.string().min(1).max(512).nullable(), kb: z.string().min(1).max(512).nullable(),
}).strict();
const pairSchema = z.object({ left: observationSchema, right: observationSchema, content: z.enum(['same', 'different']), relationship: z.literal('unresolved') }).strict();
const manifestBaseSchema = z.object({ schemaVersion: z.literal(2), sourceRevision, snapshotSha256: sha256, query: querySchema, pairCount: z.number().int().min(0).max(16), pairs: z.array(pairSchema).max(16) }).strict();
export interface HistoricalComparisonManifest {
  schemaVersion: 2; sourceRevision: string; snapshotSha256: string; query: Omit<HistoricalComparisonQuery, 'limit'> & { limit: number }; pairCount: number;
  pairs: Array<HistoricalComparisonPair>; manifestSha256: string;
}
const canonicalBytes = (value: Omit<HistoricalComparisonManifest, 'manifestSha256'>): Buffer => Buffer.from(JSON.stringify(value), 'utf8');
const canonicalizePairs = (pairs: readonly HistoricalComparisonPair[]): Array<HistoricalComparisonPair> => {
  const normalized = pairs.map(pair => pairSchema.parse(pair) as HistoricalComparisonPair).sort((left, right) =>
    `${left.left.observationId}\u0000${left.right.observationId}`.localeCompare(`${right.left.observationId}\u0000${right.right.observationId}`));
  const keys = normalized.map(pair => `${pair.left.observationId}\u0000${pair.right.observationId}`);
  if (new Set(keys).size !== keys.length) throw new Error('Comparison manifest contains duplicate pairs.');
  return normalized;
};

/** Build a deterministic, portable comparison receipt without asserting continuity. */
export function buildHistoricalComparisonManifest(source: string, snapshot: string, query: HistoricalComparisonQuery, pairs: readonly HistoricalComparisonPair[]): HistoricalComparisonManifest {
  sourceRevision.parse(source); const snapshotSha256 = sha256.parse(snapshot); const parsedQuery = querySchema.parse(query); const normalizedQuery = { ...parsedQuery, limit: parsedQuery.limit ?? 16 }; if (pairs.length > 16) throw new Error('Comparison manifest pair limit exceeded.');
  const normalizedPairs = canonicalizePairs(pairs);
  const base = { schemaVersion: 2 as const, sourceRevision: source, snapshotSha256, query: normalizedQuery, pairCount: normalizedPairs.length, pairs: normalizedPairs };
  return { ...base, manifestSha256: createHash('sha256').update(canonicalBytes(base)).digest('hex') };
}

/** Validate the hash-bound manifest and return a defensive canonical copy. */
export function verifyHistoricalComparisonManifest(value: unknown): HistoricalComparisonManifest {
  if (!value || typeof value !== 'object' || !('manifestSha256' in value)) throw new Error('Comparison manifest digest is missing.');
  const candidate = value as Record<string, unknown>; const digest = sha256.parse(candidate.manifestSha256);
  const parsed = manifestBaseSchema.parse({ schemaVersion: candidate.schemaVersion, sourceRevision: candidate.sourceRevision, snapshotSha256: candidate.snapshotSha256, query: candidate.query, pairCount: candidate.pairCount, pairs: candidate.pairs });
  const base = { ...parsed, query: { ...parsed.query, limit: parsed.query.limit ?? 16 } };
  if (base.pairCount !== base.pairs.length) throw new Error('Comparison manifest pair count is inconsistent.');
  const canonicalPairs = canonicalizePairs(base.pairs);
  if (JSON.stringify(canonicalPairs) !== JSON.stringify(base.pairs)) throw new Error('Comparison manifest pairs are not canonical.');
  const actual = createHash('sha256').update(canonicalBytes(base as Omit<HistoricalComparisonManifest, 'manifestSha256'>)).digest('hex');
  if (actual !== digest) throw new Error('Comparison manifest digest mismatch.');
  return { ...base, pairs: structuredClone(base.pairs) as Array<HistoricalComparisonPair>, manifestSha256: digest };
}
