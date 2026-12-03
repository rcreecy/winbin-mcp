import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { WinbinError } from './errors.js';
import { trustedRootSha256, verifyPublicationManifestOffline } from './provenance.js';
import type { ProvenanceExecutor, PublicationAttestationReceipt } from './provenance.js';
import { decodePublicationManifest, validatePublicationCandidate } from './publication-manifest.js';
import { snapshotPreparedPublication } from './publication-preparation.js';
import type { PreparedPublication } from './publication-preparation.js';
import { validatePublicationReleaseCandidate } from './release-policy.js';
import type { PublicationReleaseSelection } from './release-policy.js';

let activePreflights = 0;
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
function integrity(message: string): never { throw new WinbinError('INTEGRITY_FAILURE', message); }
function record(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }

/** Trusted publisher-side read transport seam, not a credential-free runtime provider or a mutation interface. */
export interface PublicationPreflightSource {
  readRepository(): Promise<unknown>;
  readImmutablePolicy(): Promise<unknown>;
  readDraft(releaseId: string): Promise<unknown>;
  readTag(): Promise<unknown>;
  readAsset(assetId: string, maximum: number): Promise<Buffer>;
}
export interface PublicationPreflightOptions {
  approvedReviewSha256: string | null;
  bundleBytes: Buffer;
  rootBytes: Buffer;
  scratchRoot: string;
}
export interface PublicationPreflight {
  phase: 'preflight-only';
  publicationAuthorized: false;
  atomicPublishGuaranteed: false;
  requiresFreshPublishChecks: true;
  draftReleaseId: string;
  manifestSha256: string;
  sourceRevision: string;
  reviewedAt: string;
  selected: PublicationReleaseSelection;
  receipt: PublicationAttestationReceipt;
}

/** Structural read-only repository readiness; status codes alone and owner enforcement alone prove nothing. */
export function checkPublicationRepository(repository: unknown, policy: unknown): { enforcedByOwner: boolean } {
  if (!record(repository) || repository.id !== 1480954989 || repository.full_name !== 'rcreecy/winbin-mcp' ||
      repository.private !== false || repository.visibility !== 'public' || repository.archived !== false ||
      repository.disabled !== false || repository.default_branch !== 'main') return integrity('Publication repository differs from fixed policy.');
  if (!record(policy) || typeof policy.enabled !== 'boolean' || typeof policy.enforced_by_owner !== 'boolean') {
    return integrity('Immutable-release policy response is incomplete or invalid.');
  }
  if (!policy.enabled) throw new WinbinError('UNSUPPORTED', 'Immutable releases are disabled; publication preflight is not ready.');
  return { enforcedByOwner: policy.enforced_by_owner };
}
function tagMatches(value: unknown, revision: string): void {
  if (!record(value) || value.ref !== 'refs/tags/data-1' || !record(value.object) || value.object.type !== 'commit' ||
      value.object.sha !== revision) return integrity('Preflight requires an existing direct data-1 tag at the exact source commit.');
}
function selectionKey(value: PublicationReleaseSelection): string {
  return JSON.stringify([value.catalogAssetId, value.shardAssetId, value.tag, [...value.documentAssetIds]]);
}

/** No remote mutation, store activation, signing invocation or release authority is provided by this snapshot. */
export async function preflightPublication(candidate: PreparedPublication, source: PublicationPreflightSource,
  options: PublicationPreflightOptions, executeTestSeam?: ProvenanceExecutor): Promise<PublicationPreflight> {
  if (!options) {
    throw new WinbinError('UNSUPPORTED', 'Preflight requires a separately approved rights-review digest.');
  }
  const { approvedReviewSha256: approval, scratchRoot: scratch, bundleBytes: bundleInput, rootBytes: rootInput } = options;
  if (approval === null || approval === undefined) throw new WinbinError('UNSUPPORTED', 'Preflight requires a separately approved rights-review digest.');
  if (Object.keys(options).length !== 4 || !['approvedReviewSha256', 'scratchRoot', 'bundleBytes', 'rootBytes'].every(key => Object.hasOwn(options, key)) ||
      typeof approval !== 'string' || !/^[a-f0-9]{64}$/.test(approval) ||
      typeof scratch !== 'string' || !scratch.length || scratch.length > 4096 || scratch.includes('\0') ||
      !Buffer.isBuffer(bundleInput) || !bundleInput.length || !Buffer.isBuffer(rootInput) || !rootInput.length ||
      (executeTestSeam !== undefined && typeof executeTestSeam !== 'function') || !source ||
      ['readRepository', 'readImmutablePolicy', 'readDraft', 'readTag', 'readAsset'].some(name => typeof source[name as keyof PublicationPreflightSource] !== 'function')) {
    throw new WinbinError('INVALID_INPUT', 'Invalid publication preflight configuration.');
  }
  if (bundleInput.length > 1024 * 1024 || rootInput.length > 256 * 1024) {
    throw new WinbinError('RESOURCE_LIMIT', 'Preflight trust input exceeds its byte limit.');
  }
  if (activePreflights >= 1) throw new WinbinError('RESOURCE_LIMIT', 'Another publication preflight is active.');
  activePreflights++;
  try {
    const assets = snapshotPreparedPublication(candidate);
    const manifestBytes = assets.get('catalog.json')!;
    const manifest = decodePublicationManifest(manifestBytes);
    const bundle = Buffer.from(bundleInput), roots = Buffer.from(rootInput);
    if (hash(roots) !== trustedRootSha256) return integrity('Preflight root differs from the software pin.');
    const documents = new Map(manifest.documents.map(document => [document.file, assets.get(document.file)!]));
    validatePublicationCandidate(manifestBytes, documents, approval, new Date().toISOString());
    const publication = manifest.dataset.publication;
    if (manifest.dataset.generation !== 1 || publication.state !== 'published') throw new WinbinError('UNSUPPORTED', 'Preflight supports the structural data-1 candidate only.');
    const readRepository = source.readRepository.bind(source), readPolicy = source.readImmutablePolicy.bind(source);
    const readDraft = source.readDraft.bind(source), readTag = source.readTag.bind(source), readAsset = source.readAsset.bind(source);
    const initialPolicy = checkPublicationRepository(await readRepository(), await readPolicy());
    const selected = validatePublicationReleaseCandidate(await readDraft(publication.release.id), manifest, manifestBytes);
    tagMatches(await readTag(), manifest.dataset.generator.revision);
    const receipt = await verifyPublicationManifestOffline(manifestBytes, bundle, roots, join(scratch, 'verification'), executeTestSeam);
    const assetIds = new Map([['catalog.json', selected.catalogAssetId], [manifest.dataset.shards[0].file, selected.shardAssetId], ...selected.documentAssetIds]);
    for (const [file, expected] of assets) {
      const id = assetIds.get(file);
      if (!id) return integrity('Preflight is missing an exact asset identity.');
      const bytes = await readAsset(id, expected.length);
      if (!Buffer.isBuffer(bytes)) return integrity('Preflight asset source returned invalid bytes.');
      if (bytes.length > expected.length) throw new WinbinError('RESOURCE_LIMIT', 'Preflight asset exceeds its bound.');
      const copy = Buffer.from(bytes);
      if (!copy.equals(expected) || hash(copy) !== hash(expected)) return integrity('Draft asset bytes differ from the validated local candidate.');
    }
    const finalPolicy = checkPublicationRepository(await readRepository(), await readPolicy());
    if (finalPolicy.enforcedByOwner !== initialPolicy.enforcedByOwner) return integrity('Publication policy changed during preflight.');
    const finalSelection = validatePublicationReleaseCandidate(await readDraft(publication.release.id), manifest, manifestBytes);
    if (selectionKey(selected) !== selectionKey(finalSelection)) return integrity('Draft asset identities changed during preflight.');
    tagMatches(await readTag(), manifest.dataset.generator.revision);
    const reviewedAt = new Date().toISOString();
    validatePublicationCandidate(manifestBytes, documents, approval, reviewedAt);
    return { phase: 'preflight-only', publicationAuthorized: false, atomicPublishGuaranteed: false, requiresFreshPublishChecks: true,
      draftReleaseId: publication.release.id, manifestSha256: hash(manifestBytes), sourceRevision: manifest.dataset.generator.revision,
      reviewedAt, selected, receipt };
  } catch (error) {
    throw error instanceof WinbinError ? error : new WinbinError('INTERNAL', 'Publication preflight failed safely.');
  } finally { activePreflights--; }
}
