import { WinbinError } from './errors.js';
import type { CatalogDigest, CatalogShard } from './catalog.js';
import type { PublicationDocument } from './publication-manifest.js';

export interface StagingIntent {
  schemaVersion: 1; scope: 'pre-id-data-1-staging'; dataGeneration: 1; expectedPublishedGeneration: 0;
  sourceRevision: string; localCatalogSha256: string; reviewSha256: string; policyVersion: 1;
  shard: CatalogShard; documents: PublicationDocument[];
}
const HASH = /^[a-f0-9]{64}$/;
const FILES = [['database-license', 'LICENSE-DATABASE.txt'], ['documentation-license', 'LICENSE-DOCUMENTATION.txt'],
  ['notices', 'NOTICE.txt'], ['citation', 'CITATION.cff'], ['rights-review', 'rights-review.json']] as const;
function integrity(): never { throw new WinbinError('INTEGRITY_FAILURE', 'Invalid bounded pre-ID staging intent.'); }
function keys(value: unknown, expected: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));
}
function digest(value: unknown, maximum: number): CatalogDigest {
  if (!keys(value, ['sha256', 'size']) || typeof value.sha256 !== 'string' || !HASH.test(value.sha256) ||
      !Number.isSafeInteger(value.size) || (value.size as number) < 1 || (value.size as number) > maximum) return integrity();
  return { sha256: value.sha256, size: value.size as number };
}
function validate(value: unknown): StagingIntent {
  if (!keys(value, ['schemaVersion', 'scope', 'dataGeneration', 'expectedPublishedGeneration', 'sourceRevision', 'localCatalogSha256', 'reviewSha256', 'policyVersion', 'shard', 'documents'])) return integrity();
  if (value.schemaVersion !== 1) throw new WinbinError('INCOMPATIBLE_SCHEMA', 'Unsupported staging intent schema.');
  if (value.scope !== 'pre-id-data-1-staging' || value.dataGeneration !== 1 || value.expectedPublishedGeneration !== 0 || value.policyVersion !== 1 ||
      typeof value.sourceRevision !== 'string' || !/^[a-f0-9]{40}$/.test(value.sourceRevision) ||
      typeof value.localCatalogSha256 !== 'string' || !HASH.test(value.localCatalogSha256) || typeof value.reviewSha256 !== 'string' || !HASH.test(value.reviewSha256)) return integrity();
  const shard = value.shard;
  if (!keys(shard, ['id', 'snapshotId', 'compression', 'file', 'compressed', 'uncompressed']) || shard.id !== 'windows-11-24h2-x64' ||
      typeof shard.snapshotId !== 'string' || !/^local:[a-f0-9]{64}$/.test(shard.snapshotId) || shard.compression !== 'gzip') return integrity();
  const compressed = digest(shard.compressed, 2 * 1024 * 1024), uncompressed = digest(shard.uncompressed, 8 * 1024 * 1024);
  if (shard.file !== `${compressed.sha256}.sqlite.gz` || uncompressed.size > compressed.size * 128) return integrity();
  if (!Array.isArray(value.documents) || value.documents.length !== 5) return integrity();
  const entries = value.documents;
  let total = 0;
  const documents: PublicationDocument[] = FILES.map(([role, file], index) => {
    const document = entries[index];
    if (!keys(document, ['role', 'file', 'sha256', 'size']) || document.role !== role || document.file !== file) return integrity();
    const descriptor = digest({ sha256: document.sha256, size: document.size }, 65536); total += descriptor.size;
    return { role, file, ...descriptor };
  });
  if (total > 131072 || documents[4]!.sha256 !== value.reviewSha256) return integrity();
  return { schemaVersion: 1, scope: 'pre-id-data-1-staging', dataGeneration: 1, expectedPublishedGeneration: 0,
    sourceRevision: value.sourceRevision, localCatalogSha256: value.localCatalogSha256, reviewSha256: value.reviewSha256, policyVersion: 1,
    shard: { id: 'windows-11-24h2-x64', snapshotId: shard.snapshotId, compression: 'gzip', file: shard.file as string, compressed, uncompressed }, documents };
}
export function encodeStagingIntent(value: unknown): Buffer {
  const bytes = Buffer.from(JSON.stringify(validate(value)) + '\n');
  if (bytes.length > 4096) throw new WinbinError('RESOURCE_LIMIT', 'Staging intent exceeds 4 KiB.');
  return bytes;
}
export function decodeStagingIntent(bytes: Buffer): StagingIntent {
  if (!Buffer.isBuffer(bytes) || bytes.length < 1) return integrity();
  if (bytes.length > 4096) throw new WinbinError('RESOURCE_LIMIT', 'Staging intent exceeds 4 KiB.');
  let value: unknown; try { value = JSON.parse(bytes.toString('utf8')); } catch { return integrity(); }
  const checked = validate(value); if (!encodeStagingIntent(checked).equals(bytes)) return integrity(); return checked;
}
