import { createHash } from 'node:crypto';
import { z } from 'zod';

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const catalogFile = z.object({
  updateId: z.uuid().transform(value => value.toLowerCase()),
  outerSha256: sha,
  captureSha256: sha,
  manifestSha256: sha,
}).strict();

/** A declaration-level association with an existing component reconstruction. */
export const historicalCatalogAssociation = z.object({
  schemaVersion: z.literal(1),
  pairId: sha,
  product: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 .()_-]{0,127}$/),
  branch: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/),
  architecture: z.literal('x64'),
  sourceRevision: z.string().regex(/^[a-f0-9]{40}$/),
  baseline: catalogFile,
  descendant: catalogFile,
  detailSha256: sha,
  evidenceSha256: sha,
}).strict().refine(({ baseline, descendant }) => baseline.updateId !== descendant.updateId &&
  baseline.outerSha256 !== descendant.outerSha256 && baseline.captureSha256 !== descendant.captureSha256 &&
  baseline.manifestSha256 !== descendant.manifestSha256, 'Distinct Catalog declarations and container identities are required.');

export type HistoricalCatalogAssociation = z.infer<typeof historicalCatalogAssociation>;

export function historicalCatalogAssociationId(value: HistoricalCatalogAssociation): string {
  return createHash('sha256').update(JSON.stringify([value.pairId, value.product, value.branch, value.architecture,
    value.baseline.updateId, value.descendant.updateId])).digest('hex');
}
