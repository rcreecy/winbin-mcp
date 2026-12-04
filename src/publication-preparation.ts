import { createHash } from 'node:crypto';
import { decodeCatalog, encodeCatalog } from './catalog.js';
import { WinbinError } from './errors.js';
import { encodePublicationManifest, validatePublicationCandidate } from './publication-manifest.js';
import type { PublicationManifest, RightsReview } from './publication-manifest.js';
import { openLocalBundle } from './shard.js';
import type { LocalBundle } from './shard.js';

const FILES = [
  ['database-license', 'LICENSE-DATABASE.txt'], ['documentation-license', 'LICENSE-DOCUMENTATION.txt'],
  ['notices', 'NOTICE.txt'], ['citation', 'CITATION.cff'], ['rights-review', 'rights-review.json'],
] as const;
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
export interface ProposedReleaseBinding { releaseId: string; shardAssetId: string }
export interface PreparedPublication {
  phase: 'candidate-only';
  publicationAuthorized: false;
  attested: false;
  releaseVerified: false;
  assets: ReadonlyMap<string, Buffer>;
  signingSubject: { name: 'catalog.json'; sha256: string; size: number };
}
const preparedOrigins = new WeakMap<PreparedPublication, Map<string, { size: number; sha256: string }>>();

/** Internal same-runtime capability. Persisted objects and hashes alone never establish a prepared local origin. */
export function snapshotPreparedPublication(candidate: PreparedPublication): ReadonlyMap<string, Buffer> {
  const origin = candidate && preparedOrigins.get(candidate);
  if (!origin) throw new WinbinError('UNSUPPORTED', 'Preflight requires a same-runtime prepared local candidate.');
  if (candidate.phase !== 'candidate-only' || candidate.publicationAuthorized !== false || candidate.attested !== false ||
      candidate.releaseVerified !== false || !candidate.assets || candidate.assets.size !== origin.size || typeof candidate.assets.get !== 'function') {
    throw new WinbinError('INTEGRITY_FAILURE', 'Prepared publication metadata changed.');
  }
  const copies = new Map<string, Buffer>();
  for (const [file, expected] of origin) {
    const bytes = candidate.assets.get(file);
    if (!Buffer.isBuffer(bytes) || bytes.length !== expected.size) throw new WinbinError('INTEGRITY_FAILURE', 'Prepared asset size changed.');
    const copy = Buffer.from(bytes);
    if (digest(copy) !== expected.sha256) throw new WinbinError('INTEGRITY_FAILURE', 'Prepared asset bytes changed.');
    copies.set(file, copy);
  }
  const manifest = origin.get('catalog.json')!;
  if (!candidate.signingSubject || candidate.signingSubject.name !== 'catalog.json' ||
      candidate.signingSubject.sha256 !== manifest.sha256 || candidate.signingSubject.size !== manifest.size) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Prepared signing subject changed.');
  }
  return copies;
}

/** Offline preparation only. Proposed IDs and an operator review digest are not actual release or signing authority. */
export async function preparePublication(bundle: LocalBundle, documents: ReadonlyMap<string, Buffer>,
  binding: ProposedReleaseBinding, scratchRoot: string, approvedReviewSha256: string | null = null,
  now?: string): Promise<PreparedPublication> {
  if (approvedReviewSha256 === null) throw new WinbinError('UNSUPPORTED', 'Preparation requires an operator-approved rights-review digest.');
  if (!/^[a-f0-9]{64}$/.test(approvedReviewSha256)) throw new WinbinError('INVALID_INPUT', 'Invalid review approval digest.');
  if (!binding || Object.keys(binding).length !== 2 || !Object.hasOwn(binding, 'releaseId') || !Object.hasOwn(binding, 'shardAssetId') ||
      typeof binding.releaseId !== 'string' || typeof binding.shardAssetId !== 'string' ||
      !/^[1-9][0-9]{0,19}$/.test(binding.releaseId) || !/^[1-9][0-9]{0,19}$/.test(binding.shardAssetId)) {
    throw new WinbinError('INVALID_INPUT', 'Invalid proposed release binding.');
  }
  if (!bundle || !Buffer.isBuffer(bundle.catalogBytes) || !Buffer.isBuffer(bundle.sqliteBytes) || !Buffer.isBuffer(bundle.shardBytes)) {
    throw new WinbinError('INVALID_INPUT', 'Invalid local publication bundle.');
  }
  if (bundle.catalogBytes.length > 64 * 1024 || bundle.sqliteBytes.length > 8 * 1024 * 1024 || bundle.shardBytes.length > 2 * 1024 * 1024) {
    throw new WinbinError('RESOURCE_LIMIT', 'Publication preparation bundle exceeds byte limits.');
  }
  if (!documents || typeof documents.get !== 'function' || documents.size !== 5) {
    throw new WinbinError('INVALID_INPUT', 'Preparation requires exactly five publication documents.');
  }
  let total = 0;
  const checked = FILES.map(([, file]) => {
    const bytes = documents.get(file);
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new WinbinError('INVALID_INPUT', 'Missing publication document.');
    total += bytes.length;
    if (bytes.length > 64 * 1024 || total > 128 * 1024) throw new WinbinError('RESOURCE_LIMIT', 'Publication documents exceed byte limits.');
    return [file, bytes] as const;
  });
  // Capture each bounded caller-owned value exactly once, before any await or local file opening.
  const inputs = new Map<string, Buffer>(checked.map(([file, bytes]) => [file, Buffer.from(bytes)]));
  const catalogBytes = Buffer.from(bundle.catalogBytes);
  const shardBytes = Buffer.from(bundle.shardBytes);
  const dataset = decodeCatalog(catalogBytes);
  if (dataset.generation !== 1 || dataset.publication.state !== 'unpublished') {
    throw new WinbinError('UNSUPPORTED', 'Preparation accepts only the unpublished local data-1 origin.');
  }
  // This is a target identity assertion only; final API/draft and immutable release checks remain mandatory.
  dataset.publication = { state: 'published', repository: 'rcreecy/winbin-mcp', repositoryId: '1480954989',
    release: { id: binding.releaseId, tag: 'data-1', immutable: true },
    workflow: { path: '.github/workflows/publish-data.yml', ref: 'refs/heads/main', sha: dataset.generator.revision },
    assetId: binding.shardAssetId };
  const manifest: PublicationManifest = {
    schemaVersion: 2, dataset, datasetSha256: digest(encodeCatalog(dataset)), policyVersion: 1,
    databaseLicense: 'ODC-By-1.0', scope: 'database-rights-only',
    exclusions: ['software-copyright', 'documentation-copyright', 'third-party-content-rights', 'ownership-of-individual-facts',
      'proprietary-payload-redistribution', 'raw-upstream-content-redistribution'],
    contentsTerms: 'source-specific', persistentIdentifier: null,
    documents: FILES.map(([role, file]) => ({ role, file, sha256: digest(inputs.get(file)!), size: inputs.get(file)!.length })),
    citation: { repository: 'https://github.com/rcreecy/winbin-mcp', indexerRevision: dataset.generator.revision,
      softwareVersion: '0.0.0', softwareRelease: null, dataGeneration: 1, dataReleaseId: binding.releaseId, persistentIdentifier: null },
  };
  const manifestBytes = encodePublicationManifest(manifest);
  validatePublicationCandidate(manifestBytes, inputs, approvedReviewSha256, now ?? new Date().toISOString());
  await verifyPublicationLocalSource(bundle, inputs, scratchRoot);
  validatePublicationCandidate(manifestBytes, inputs, approvedReviewSha256, now ?? new Date().toISOString());
  const prepared: PreparedPublication = { phase: 'candidate-only', publicationAuthorized: false, attested: false, releaseVerified: false,
    assets: new Map([['catalog.json', manifestBytes], [dataset.shards[0].file, shardBytes], ...inputs]),
    signingSubject: { name: 'catalog.json', sha256: digest(manifestBytes), size: manifestBytes.length } };
  preparedOrigins.set(prepared, new Map([...prepared.assets].map(([file, bytes]) => [file, { size: bytes.length, sha256: digest(bytes) }])));
  return prepared;
}

/** Shared local-origin/record proof; callers validate current document/review policy before opening. */
export async function verifyPublicationLocalSource(bundle: LocalBundle, inputs: ReadonlyMap<string, Buffer>, scratchRoot: string): Promise<void> {
  // Only a same-runtime locally generated bundle may reach SQLite; hashes are not an import capability.
  let reader: Awaited<ReturnType<typeof openLocalBundle>>;
  try { reader = await openLocalBundle(bundle, scratchRoot); }
  catch (error) {
    if (error instanceof WinbinError) throw error;
    throw new WinbinError('INTEGRITY_FAILURE', 'Local preparation opening failed; temporary state may require manual inspection.');
  }
  let primary: WinbinError | undefined;
  try {
    const observation = reader.index.search({ limit: 2 }).candidates[0]?.observations[0];
    const review = JSON.parse(inputs.get('rights-review.json')!.toString('utf8')) as RightsReview;
    if (!observation || review.fields.some(field => field.sourceId !== observation.sourceId || field.recordId !== observation.recordId)) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Preparation review does not cover the actual indexed source and record.');
    }
  } catch (error) {
    primary = error instanceof WinbinError ? error : new WinbinError('INTEGRITY_FAILURE', 'Preparation index validation failed safely.');
  }
  let cleanupFailed = false;
  try { await reader.close(); } catch { cleanupFailed = true; }
  if (primary) {
    if (cleanupFailed) throw new WinbinError(primary.code, `${primary.message} Temporary cleanup requires manual inspection.`);
    throw primary;
  }
  if (cleanupFailed) throw new WinbinError('INTEGRITY_FAILURE', 'Preparation temporary cleanup requires manual inspection.');
}
