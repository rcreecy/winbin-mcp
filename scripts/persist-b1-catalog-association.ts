import { lstatSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { safeRoot } from '../src/acquisition.js';
import { isCanonicalCatalogSha256 } from '../src/catalog-dialog-post.js';
import { readHistoricalPackage } from '../src/historical-input.js';
import { HistoricalLedger } from '../src/historical-ledger.js';
import { historicalCatalogAssociation } from '../src/historical-catalog-association.js';
import { assertHistoricalDrivePath, parseReviewedEvidenceJson } from '../src/retained-evidence-file.js';

const [ledgerArg, evidenceArg, evidenceSha256, baselineManifest, descendantManifest] = process.argv.slice(2);
if (process.argv.length !== 7 || !ledgerArg || !evidenceArg || !evidenceSha256 || !baselineManifest || !descendantManifest) {
  throw new Error('Usage: persist-b1-catalog-association <ledger> <reviewed-association.json> <sha256> <baseline-manifest> <descendant-manifest>');
}
assertHistoricalDrivePath(ledgerArg);

async function readReviewedJson(path: string, sha256: string, maxBytes: number): Promise<unknown> {
  assertHistoricalDrivePath(path);
  const absolutePath = resolve(path);
  const root = await safeRoot(dirname(absolutePath), { createMissing: false });
  const file = join(root, basename(absolutePath));
  const size = lstatSync(file).size;
  if (size > maxBytes) throw new Error('Reviewed Catalog evidence exceeds its byte bound.');
  return parseReviewedEvidenceJson(readHistoricalPackage(file, size, sha256));
}

const value = historicalCatalogAssociation.parse(await readReviewedJson(evidenceArg, evidenceSha256, 4096));
const declaration = z.object({
  schemaVersion: z.literal(1), updateId: z.uuid().transform(id => id.toLowerCase()),
  files: z.array(z.object({ sha256: z.string().refine(isCanonicalCatalogSha256) })).min(1).max(16),
  classification: z.literal('declared'), payloadDownloaded: z.literal(false), upstreamCodeEvaluated: z.literal(false),
});
for (const [path, endpoint] of [[baselineManifest, value.baseline], [descendantManifest, value.descendant]] as const) {
  const reviewed = declaration.parse(await readReviewedJson(path, endpoint.manifestSha256, 128 * 1024));
  const matches = (sha256: string) => reviewed.files.filter(file => Buffer.from(file.sha256, 'base64').toString('hex') === sha256).length;
  if (reviewed.updateId !== endpoint.updateId || matches(endpoint.outerSha256) !== 1 ||
      (endpoint === value.descendant && matches(value.baseline.outerSha256) !== 1)) {
    throw new Error('Reviewed Catalog file identities do not bind the declared checkpoint pair.');
  }
}

const ledgerPath = resolve(ledgerArg);
const ledgerRoot = await safeRoot(dirname(ledgerPath), { createMissing: false });
const safeLedgerPath = join(ledgerRoot, basename(ledgerPath));
const reader = new HistoricalLedger(safeLedgerPath, { readOnly: true });
try {
  const pair = reader.reconstructionPair(value.pairId);
  if (!pair || pair.baseline.outerSha256 !== value.baseline.outerSha256 ||
      pair.descendant.outerSha256 !== value.descendant.outerSha256) {
    throw new Error('Catalog evidence does not match the admitted container pair.');
  }
} finally { reader.close(); }
const ledger = new HistoricalLedger(safeLedgerPath);
try {
  const catalogAssociationId = ledger.commitCatalogAssociation(value);
  process.stdout.write(`${JSON.stringify({ pairId: value.pairId, catalogAssociationId })}\n`);
} finally { ledger.close(); }
