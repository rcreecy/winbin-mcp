import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { decodeCatalog, encodeCatalog, requirePublishedCatalog } from './catalog.js';
import type { Catalog } from './catalog.js';
import { WinbinError } from './errors.js';

const MAX_MANIFEST = 64 * 1024;
const MAX_DOCUMENT = 64 * 1024;
const MAX_DOCUMENTS = 128 * 1024;
const HASH = /^[a-f0-9]{64}$/;
const REPOSITORY = 'https://github.com/rcreecy/winbin-mcp';
const LEGAL_PINS = {
  'database-license': '11a6d83734845ad09d809667aa219857a5b985b28c258a2eebf5677668a6bd3b',
  'documentation-license': '9ba9550ad48438d0836ddab3da480b3b69ffa0aac7b7878b5a0039e7ab429411',
} as const;
const EXCLUSIONS = ['software-copyright', 'documentation-copyright', 'third-party-content-rights', 'ownership-of-individual-facts',
  'proprietary-payload-redistribution', 'raw-upstream-content-redistribution'] as const;
const CFF_FIELDS = new Set(['cff-version', 'type', 'repository-code', 'license', 'title',
  'authors', 'url', 'version', 'message', 'abstract', 'keywords']);
const DOCUMENTS = [
  ['database-license', 'LICENSE-DATABASE.txt'], ['documentation-license', 'LICENSE-DOCUMENTATION.txt'],
  ['notices', 'NOTICE.txt'], ['citation', 'CITATION.cff'], ['rights-review', 'rights-review.json'],
] as const;
export const publicationReviewFields = ['classification', 'content.format', 'content.machine', 'content.sha256',
  'content.sizeOfImage', 'content.timestamp', 'filename', 'kb', 'packageSha256', 'recordId', 'sourceId', 'updateId'] as const;
type ReviewField = typeof publicationReviewFields[number];
export interface PublicationDocument {
  role: typeof DOCUMENTS[number][0]; file: typeof DOCUMENTS[number][1]; sha256: string; size: number;
}
export interface PublicationManifest {
  schemaVersion: 2;
  dataset: Catalog;
  datasetSha256: string;
  policyVersion: 1;
  databaseLicense: 'ODC-By-1.0';
  scope: 'database-rights-only';
  exclusions: typeof EXCLUSIONS;
  contentsTerms: 'source-specific';
  persistentIdentifier: null;
  documents: PublicationDocument[];
  citation: { repository: typeof REPOSITORY; indexerRevision: string; softwareVersion: '0.0.0'; softwareRelease: null;
    dataGeneration: number; dataReleaseId: string; persistentIdentifier: null };
}
export interface RightsReview {
  policyVersion: 1;
  indexerRevision: string;
  shardSha256: string;
  ownership: { decision: 'approved'; reviewer: string; evidenceReference: string; reviewedAt: string; validUntil: string };
  fields: Array<{ field: ReviewField; decision: 'approved'; sourceId: string; recordId: 'compatctrl.dll';
    method: 'declared' | 'observed' | 'computed' | 'inferred'; termsUrl: string; termsSha256: string;
    rightsHolder: string; contentsTerms: string; noticesSha256: string }>;
}

function digest(bytes: Buffer): string { return createHash('sha256').update(bytes).digest('hex'); }
function invalid(message: string): never { throw new WinbinError('INVALID_INPUT', message); }
function integrity(message: string): never { throw new WinbinError('INTEGRITY_FAILURE', message); }
function record(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function keys(value: unknown, expected: readonly string[]): value is Record<string, unknown> {
  return record(value) && Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));
}
function hash(value: unknown): value is string { return typeof value === 'string' && HASH.test(value); }
function text(value: unknown, maximum = 256): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maximum || value.trim() !== value) return false;
  return [...value].every(character => {
    const code = character.codePointAt(0)!;
    return code >= 32 && !(code >= 127 && code <= 159) && !(code >= 0xd800 && code <= 0xdfff);
  });
}
function utc(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 24) return false;
  try { return new Date(value).toISOString() === value; } catch { return false; }
}
function httpsUrl(value: unknown, microsoft: boolean): value is string {
  if (!text(value, 2048)) return false;
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  // Published review references must be stable public locators, not signed/query credentials or private endpoints.
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search ||
      !url.hostname.includes('.') || /(?:^|\.)(?:localhost|local|internal)$/.test(url.hostname) ||
      /^[0-9.]+$/.test(url.hostname) || url.hostname.includes(':')) return false;
  return !microsoft || url.hostname === 'microsoft.com' || url.hostname.endsWith('.microsoft.com');
}

function validate(value: unknown): PublicationManifest {
  if (!keys(value, ['schemaVersion', 'dataset', 'datasetSha256', 'policyVersion', 'databaseLicense', 'scope', 'exclusions',
    'contentsTerms', 'persistentIdentifier', 'documents', 'citation'])) return invalid('Publication manifest has unsupported fields.');
  if (value.schemaVersion !== 2) throw new WinbinError('INCOMPATIBLE_SCHEMA', 'Unsupported publication manifest schema.');
  if (value.policyVersion !== 1 || value.databaseLicense !== 'ODC-By-1.0' || value.scope !== 'database-rights-only' ||
      value.contentsTerms !== 'source-specific' || value.persistentIdentifier !== null) return invalid('Publication licensing policy or scope is unsupported.');
  if (!Array.isArray(value.exclusions) || value.exclusions.length !== EXCLUSIONS.length ||
      value.exclusions.some((item, index) => item !== EXCLUSIONS[index])) return invalid('Publication exclusions are missing, changed or out of order.');
  const dataset = requirePublishedCatalog(value.dataset);
  if (!hash(value.datasetSha256) || digest(encodeCatalog(dataset)) !== value.datasetSha256) return integrity('Publication manifest does not bind its exact schema-v1 dataset.');
  if (dataset.publication.state !== 'published') throw new WinbinError('UNSUPPORTED', 'Publication dataset requires a structural release identity.');
  if (!Array.isArray(value.documents) || value.documents.length !== DOCUMENTS.length) return invalid('Publication manifest requires exactly five ordered documents.');
  let total = 0;
  const documents = value.documents.map((item: unknown, index): PublicationDocument => {
    const [role, file] = DOCUMENTS[index]!;
    if (!keys(item, ['role', 'file', 'sha256', 'size']) || item.role !== role || item.file !== file || !hash(item.sha256) ||
        !Number.isSafeInteger(item.size) || (item.size as number) < 1 || (item.size as number) > MAX_DOCUMENT) {
      return invalid('Publication document descriptor is invalid or out of order.');
    }
    if ((role === 'database-license' || role === 'documentation-license') && item.sha256 !== LEGAL_PINS[role]) {
      return integrity('Publication legal text digest differs from the canonical license pin.');
    }
    total += item.size as number;
    return { role, file, sha256: item.sha256, size: item.size as number };
  });
  if (total > MAX_DOCUMENTS) throw new WinbinError('RESOURCE_LIMIT', 'Publication documents exceed 128 KiB in total.');
  const citation = value.citation;
  if (!keys(citation, ['repository', 'indexerRevision', 'softwareVersion', 'softwareRelease', 'dataGeneration', 'dataReleaseId', 'persistentIdentifier']) ||
      citation.repository !== REPOSITORY || citation.indexerRevision !== dataset.generator.revision || citation.softwareVersion !== '0.0.0' ||
      citation.softwareRelease !== null || citation.dataGeneration !== dataset.generation || citation.dataReleaseId !== dataset.publication.release.id ||
      citation.persistentIdentifier !== null) return integrity('Publication citation does not match its exact dataset and software identity.');
  return { schemaVersion: 2, dataset, datasetSha256: value.datasetSha256, policyVersion: 1, databaseLicense: 'ODC-By-1.0',
    scope: 'database-rights-only', exclusions: [...EXCLUSIONS], contentsTerms: 'source-specific', persistentIdentifier: null, documents,
    citation: { repository: REPOSITORY, indexerRevision: dataset.generator.revision, softwareVersion: '0.0.0', softwareRelease: null,
      dataGeneration: dataset.generation, dataReleaseId: dataset.publication.release.id, persistentIdentifier: null } };
}

export function encodePublicationManifest(value: unknown): Buffer {
  const bytes = Buffer.from(`${JSON.stringify(validate(value))}\n`);
  if (bytes.length > MAX_MANIFEST) throw new WinbinError('RESOURCE_LIMIT', 'Publication manifest exceeds 64 KiB.');
  return bytes;
}
export function decodePublicationManifest(bytes: Buffer): PublicationManifest {
  if (!Buffer.isBuffer(bytes)) return invalid('Publication manifest input must be a Buffer.');
  if (bytes.length > MAX_MANIFEST) throw new WinbinError('RESOURCE_LIMIT', 'Publication manifest exceeds 64 KiB.');
  let value: unknown;
  try { value = JSON.parse(bytes.toString('utf8')); } catch { return integrity('Publication manifest JSON is malformed.'); }
  const manifest = validate(value);
  if (!encodePublicationManifest(manifest).equals(bytes)) return integrity('Publication manifest bytes are not canonical.');
  return manifest;
}
export function publicationManifestDigest(value: unknown): string { return digest(encodePublicationManifest(value)); }

function checkReview(value: unknown, revision: string, shardSha256: string, noticesSha256: string, now: string): void {
  if (!keys(value, ['policyVersion', 'indexerRevision', 'shardSha256', 'ownership', 'fields']) || value.policyVersion !== 1 ||
      value.indexerRevision !== revision || value.shardSha256 !== shardSha256) {
    return integrity('Publication rights review does not match the dataset or policy.');
  }
  const ownership = value.ownership;
  if (!keys(ownership, ['decision', 'reviewer', 'evidenceReference', 'reviewedAt', 'validUntil']) || ownership.decision !== 'approved' ||
      !text(ownership.reviewer, 128) || !text(ownership.evidenceReference, 128) ||
      !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(ownership.evidenceReference) ||
      !utc(ownership.reviewedAt) || !utc(ownership.validUntil) || ownership.reviewedAt > now || ownership.validUntil < now ||
      ownership.validUntil < ownership.reviewedAt) return integrity('Publication ownership review is missing, expired or invalid.');
  if (!Array.isArray(value.fields) || value.fields.length !== publicationReviewFields.length) return integrity('Publication rights review must cover all twelve fields.');
  for (const [index, item] of value.fields.entries()) {
    if (!keys(item, ['field', 'decision', 'sourceId', 'recordId', 'method', 'termsUrl', 'termsSha256', 'rightsHolder', 'contentsTerms', 'noticesSha256']) ||
        item.field !== publicationReviewFields[index] || item.decision !== 'approved' || !httpsUrl(item.sourceId, true) ||
        item.recordId !== 'compatctrl.dll' || !['declared', 'observed', 'computed', 'inferred'].includes(item.method as string) ||
        !httpsUrl(item.termsUrl, false) || !hash(item.termsSha256) || !text(item.rightsHolder) || item.rightsHolder.toLowerCase() === 'unknown' ||
        !text(item.contentsTerms) || item.contentsTerms.toLowerCase() === 'unresolved' || item.noticesSha256 !== noticesSha256) {
      return integrity('Publication field rights review is incomplete, unresolved or inconsistent.');
    }
  }
}

function checkCitation(bytes: Buffer, softwareVersion: string): void {
  let citation: unknown;
  try { citation = JSON.parse(bytes.toString('utf8')); }
  catch { throw new WinbinError('UNSUPPORTED', 'Publication citation must use the supported JSON CFF subset.'); }
  if (!record(citation) || Object.keys(citation).some(key => !CFF_FIELDS.has(key)) ||
      (Object.hasOwn(citation, 'message') && !text(citation.message, 2048)) ||
      (Object.hasOwn(citation, 'abstract') && !text(citation.abstract, 2048)) ||
      (Object.hasOwn(citation, 'keywords') && (!Array.isArray(citation.keywords) ||
        citation.keywords.length > 32 || citation.keywords.some(keyword => !text(keyword, 128)))) ||
      citation['cff-version'] !== '1.2.0' || citation.type !== 'software' ||
      citation['repository-code'] !== REPOSITORY || citation.license !== 'Apache-2.0' || !text(citation.title, 512) ||
      (Object.hasOwn(citation, 'url') && citation.url !== REPOSITORY) ||
      (Object.hasOwn(citation, 'version') && citation.version !== softwareVersion) ||
      !Array.isArray(citation.authors) || citation.authors.length === 0 || citation.authors.length > 16 ||
      citation.authors.some(author => !keys(author, ['family-names', 'given-names']) || !text(author['family-names'], 128) || !text(author['given-names'], 128))) {
    return integrity('Publication CFF citation contradicts its software identity or unresolved release identifiers.');
  }
}

/** Capture the five bounded byte inputs once; this supplies no rights approval or path-loading authority. */
export function capturePublicationDocuments(documents: ReadonlyMap<string, Buffer>): Map<string, Buffer> {
  if (!(documents instanceof Map) || documents.size !== DOCUMENTS.length) return invalid('Publication document map has missing or unexpected files.');
  let total = 0;
  const checked = new Map<string, Buffer>();
  for (const [, file] of DOCUMENTS) {
    const document = documents.get(file);
    if (!Buffer.isBuffer(document) || document.length === 0) return invalid('Publication document must be nonempty bytes.');
    if (document.length > MAX_DOCUMENT) throw new WinbinError('RESOURCE_LIMIT', 'Publication document exceeds 64 KiB.');
    total += document.length;
    checked.set(file, document);
  }
  if (total > MAX_DOCUMENTS) throw new WinbinError('RESOURCE_LIMIT', 'Publication documents exceed 128 KiB in total.');
  // Keep the exact bounded values, rather than re-reading a caller-owned map after checking them.
  for (const [file, document] of checked) {
    const copy = Buffer.from(document);
    if (!isUtf8(copy) || [...copy.toString('utf8')].some(character => {
      const code = character.codePointAt(0)!;
      return (code < 32 && code !== 9 && code !== 10 && code !== 13) || (code >= 127 && code <= 159);
    })) return integrity('Publication text document contains non-text bytes.');
    checked.set(file, copy);
  }
  return checked;
}

/** Structural LIC-001 consistency only. The separately supplied digest is not a legal decision or publication permission. */
export function validatePublicationCandidate(bytes: Buffer, documents: ReadonlyMap<string, Buffer>,
  approvedReviewSha256: string | null = null, now: string): PublicationManifest {
  if (approvedReviewSha256 === null) throw new WinbinError('UNSUPPORTED', 'Publication requires an operator-approved rights-review digest.');
  if (!hash(approvedReviewSha256) || !utc(now)) return invalid('Invalid operator approval digest or review validation time.');
  const manifest = decodePublicationManifest(bytes);
  const inputs = capturePublicationDocuments(documents);
  const reviewBytes = inputs.get('rights-review.json')!;
  const reviewDescriptor = manifest.documents[4]!;
  if (reviewBytes.length !== reviewDescriptor.size || digest(reviewBytes) !== approvedReviewSha256 || reviewDescriptor.sha256 !== approvedReviewSha256) {
    return integrity('Publication rights-review bytes do not match the operator-approved digest.');
  }
  let review: unknown;
  try { review = JSON.parse(reviewBytes.toString('utf8')); } catch { return integrity('Publication rights-review JSON is malformed.'); }
  checkReview(review, manifest.dataset.generator.revision, manifest.dataset.shards[0].uncompressed.sha256, manifest.documents[2]!.sha256, now);
  const verifyDocument = (descriptor: PublicationDocument): void => {
    const document = inputs.get(descriptor.file)!;
    if (document.length !== descriptor.size || digest(document) !== descriptor.sha256) return integrity('Publication document bytes differ from their bound descriptor.');
  };
  for (const descriptor of manifest.documents.slice(2)) verifyDocument(descriptor);
  checkCitation(inputs.get('CITATION.cff')!, manifest.citation.softwareVersion);
  for (const descriptor of manifest.documents.slice(0, 2)) verifyDocument(descriptor);
  return manifest;
}

/** Identical LIC-001 decisions against a local unpublished dataset: no invented release/asset identity. */
export function validateStagingInputs(catalogBytes: Buffer, documents: ReadonlyMap<string, Buffer>, approvedReviewSha256: string | null,
  now: string): { dataset: Catalog; documents: PublicationDocument[]; review: RightsReview } {
  if (approvedReviewSha256 === null) throw new WinbinError('UNSUPPORTED', 'Staging requires an operator-approved rights-review digest.');
  if (!hash(approvedReviewSha256) || !utc(now)) return invalid('Invalid staging review digest or validation time.');
  const dataset = decodeCatalog(catalogBytes);
  if (dataset.generation !== 1 || dataset.publication.state !== 'unpublished') throw new WinbinError('UNSUPPORTED', 'Staging inputs require the unpublished local data-1 dataset.');
  const inputs = capturePublicationDocuments(documents), reviewBytes = inputs.get('rights-review.json')!;
  if (digest(reviewBytes) !== approvedReviewSha256) return integrity('Staging review does not match its approved digest.');
  let review: unknown; try { review = JSON.parse(reviewBytes.toString('utf8')); } catch { return integrity('Staging review JSON is malformed.'); }
  const descriptors: PublicationDocument[] = DOCUMENTS.map(([role, file]) => ({ role, file, sha256: digest(inputs.get(file)!), size: inputs.get(file)!.length }));
  if (descriptors[0]!.sha256 !== LEGAL_PINS['database-license'] || descriptors[1]!.sha256 !== LEGAL_PINS['documentation-license']) return integrity('Staging legal bytes differ from canonical pins.');
  checkReview(review, dataset.generator.revision, dataset.shards[0].uncompressed.sha256, descriptors[2]!.sha256, now);
  checkCitation(inputs.get('CITATION.cff')!, '0.0.0');
  return { dataset, documents: descriptors, review: review as RightsReview };
}
