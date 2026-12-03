import { createHash } from 'node:crypto';
import { encodeCatalog, requirePublishedCatalog } from './catalog.js';
import type { Catalog } from './catalog.js';
import { WinbinError } from './errors.js';
import { decodePublicationManifest, encodePublicationManifest } from './publication-manifest.js';
import type { PublicationManifest } from './publication-manifest.js';

const REPOSITORY = 'rcreecy/winbin-mcp';
const MAX_CATALOG_BYTES = 64 * 1024;
const MAX_SHARD_BYTES = 2 * 1024 * 1024;

export interface PublishedReleaseSelection { catalogAssetId: string; shardAssetId: string; tag: string }
export interface PublicationReleaseSelection extends PublishedReleaseSelection { documentAssetIds: ReadonlyMap<string, string> }
interface ExpectedAsset { contentTypes: readonly string[]; size: number; sha256: string; maximum: number }

function integrity(message: string): never { throw new WinbinError('INTEGRITY_FAILURE', message); }
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function githubId(value: unknown): string {
  // Numeric API IDs must not have lost precision. Canonical decimal strings retain their full value.
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 1) return integrity('Release metadata contains an invalid GitHub ID.');
    return String(value);
  }
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,19}$/.test(value)) return integrity('Release metadata contains an invalid GitHub ID.');
  return value;
}

function checkAssets(assets: readonly unknown[], expected: ReadonlyMap<string, ExpectedAsset>): Map<string, string> {
  const selected = new Map<string, string>();
  const ids = new Set<string>();
  for (let index = 0; index < expected.size; index++) {
    const asset = assets[index];
    if (!record(asset)) return integrity('Release contains an invalid asset.');
    const { name, id: rawId, state, content_type: contentType, size, digest } = asset;
    if (typeof name !== 'string' || !expected.has(name)) return integrity('Release contains an unexpected asset.');
    const id = githubId(rawId);
    if (selected.has(name) || ids.has(id)) return integrity('Release contains duplicate asset identities.');
    const descriptor = expected.get(name)!;
    if (state !== 'uploaded' || typeof contentType !== 'string' || !descriptor.contentTypes.includes(contentType) || !Number.isSafeInteger(size) ||
        (size as number) < 1 || (size as number) > descriptor.maximum || size !== descriptor.size ||
        digest !== `sha256:${descriptor.sha256}`) return integrity('Release asset state, media type, size or SHA-256 differs from expected metadata.');
    selected.set(name, id); ids.add(id);
  }
  return selected;
}

/**
 * Legacy schema-v1 dataset-pair checks only: these do not implement LIC-001's v2 publication gate.
 * Validate fixed-repository API assertions against an already verified catalog's exact bytes.
 * This does not fetch data, verify signatures or establish API response authenticity by itself.
 * publication.assetId identifies the shard; the catalog asset ID is selected independently.
 */
export function validatePublishedRelease(value: unknown, catalog: Catalog, catalogBytes: Buffer): PublishedReleaseSelection {
  return validateRelease(value, catalog, catalogBytes, 'published');
}

/** Check the actual mutable draft before publication; this returns no trust or publication receipt. */
export function validateReleaseCandidate(value: unknown, catalog: Catalog, catalogBytes: Buffer): PublishedReleaseSelection {
  return validateRelease(value, catalog, catalogBytes, 'draft');
}

function validateRelease(value: unknown, catalog: Catalog, catalogBytes: Buffer,
  phase: 'draft' | 'published'): PublishedReleaseSelection {
  if (!Buffer.isBuffer(catalogBytes) || catalogBytes.length === 0) throw new WinbinError('INVALID_INPUT', 'Catalog bytes must be a nonempty Buffer.');
  if (catalogBytes.length > MAX_CATALOG_BYTES) throw new WinbinError('RESOURCE_LIMIT', 'Catalog exceeds its release-validation byte limit.');
  const validated = requirePublishedCatalog(catalog);
  if (!encodeCatalog(validated).equals(catalogBytes)) return integrity('Catalog object does not match the exact canonical catalog bytes.');
  const publication = validated.publication;
  if (publication.state !== 'published') throw new WinbinError('UNSUPPORTED', 'Published release validation requires a published catalog.');
  if (!record(value)) return integrity('Invalid release metadata.');
  const releaseId = githubId(value.id);
  const tag = `data-${validated.generation}`;
  if (releaseId !== publication.release.id || value.tag_name !== tag || value.draft !== (phase === 'draft') || value.prerelease !== false ||
      value.immutable !== (phase === 'published') || value.target_commitish !== validated.generator.revision ||
      value.url !== `https://api.github.com/repos/${REPOSITORY}/releases/${releaseId}` ||
      (phase === 'published' && value.html_url !== `https://github.com/${REPOSITORY}/releases/tag/${tag}`)) {
    return integrity('Release identity, source revision or publication phase differs from catalog policy.');
  }
  const assets = value.assets;
  if (!Array.isArray(assets)) return integrity('Release asset inventory is missing.');
  if (assets.length > 8) throw new WinbinError('RESOURCE_LIMIT', 'Release asset inventory exceeds eight entries.');
  if (assets.length !== 2) return integrity('Release must contain exactly the catalog and its single shard.');
  const shard = validated.shards[0];
  const expected = new Map([
    ['catalog.json', { contentTypes: ['application/json'], size: catalogBytes.length,
      sha256: createHash('sha256').update(catalogBytes).digest('hex'), maximum: MAX_CATALOG_BYTES }],
    [shard.file, { contentTypes: ['application/gzip'], size: shard.compressed.size,
      sha256: shard.compressed.sha256, maximum: MAX_SHARD_BYTES }],
  ]);
  const selected = checkAssets(assets, expected);
  const catalogAssetId = selected.get('catalog.json');
  const shardAssetId = selected.get(shard.file);
  if (shardAssetId !== publication.assetId) return integrity('Release shard asset ID differs from the catalog publication binding.');
  if (!catalogAssetId || !shardAssetId) return integrity('Release is missing the catalog or shard asset.');
  // Only IDs leave this boundary. A transport must construct its own fixed-provider asset routes.
  return { catalogAssetId, shardAssetId, tag };
}

/**
 * Structural API/asset agreement for the schema-v2 envelope only. No signatures, API authenticity,
 * legal rights or out-of-band review approval are established here; those remain separate mandatory gates.
 */
export function validatePublicationRelease(value: unknown, manifest: PublicationManifest, manifestBytes: Buffer): PublicationReleaseSelection {
  return validatePublicationReleaseMetadata(value, manifest, manifestBytes, 'published');
}

/** Draft API binding only. Never establishes immutable publication, legal rights or signing authority. */
export function validatePublicationReleaseCandidate(value: unknown, manifest: PublicationManifest, manifestBytes: Buffer): PublicationReleaseSelection {
  return validatePublicationReleaseMetadata(value, manifest, manifestBytes, 'draft');
}

function validatePublicationReleaseMetadata(value: unknown, manifest: PublicationManifest, manifestBytes: Buffer,
  phase: 'draft' | 'published'): PublicationReleaseSelection {
  if (!Buffer.isBuffer(manifestBytes) || manifestBytes.length === 0) throw new WinbinError('INVALID_INPUT', 'Publication manifest bytes must be a nonempty Buffer.');
  if (manifestBytes.length > MAX_CATALOG_BYTES) throw new WinbinError('RESOURCE_LIMIT', 'Publication manifest exceeds its release-validation byte limit.');
  const bytes = Buffer.from(manifestBytes);
  const validated = decodePublicationManifest(bytes);
  if (!encodePublicationManifest(manifest).equals(bytes)) return integrity('Publication manifest object does not match its exact canonical bytes.');
  const dataset = validated.dataset;
  const publication = dataset.publication;
  if (publication.state !== 'published') throw new WinbinError('UNSUPPORTED', 'Publication release requires a structural dataset release identity.');
  if (!record(value)) return integrity('Invalid publication release metadata.');
  const releaseId = githubId(value.id);
  const tag = `data-${dataset.generation}`;
  if (releaseId !== publication.release.id || value.tag_name !== tag || value.draft !== (phase === 'draft') || value.prerelease !== false ||
      value.immutable !== (phase === 'published') || value.target_commitish !== dataset.generator.revision ||
      value.url !== `https://api.github.com/repos/${REPOSITORY}/releases/${releaseId}` ||
      (phase === 'published' && value.html_url !== `https://github.com/${REPOSITORY}/releases/tag/${tag}`)) {
    return integrity('Publication release identity, source revision or phase differs from manifest policy.');
  }
  const assets = value.assets;
  if (!Array.isArray(assets)) return integrity('Publication release asset inventory is missing.');
  if (assets.length > 8) throw new WinbinError('RESOURCE_LIMIT', 'Release asset inventory exceeds eight entries.');
  if (assets.length !== 7) return integrity('Publication release must contain exactly its envelope, shard and five documents.');
  const shard = dataset.shards[0];
  const expected = new Map<string, ExpectedAsset>([
    ['catalog.json', { contentTypes: ['application/json'], size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'), maximum: MAX_CATALOG_BYTES }],
    [shard.file, { contentTypes: ['application/gzip'], size: shard.compressed.size,
      sha256: shard.compressed.sha256, maximum: MAX_SHARD_BYTES }],
  ]);
  for (const document of validated.documents) {
    const contentTypes = document.file === 'rights-review.json' ? ['application/json'] :
      document.file === 'CITATION.cff' ? ['text/plain', 'application/octet-stream'] : ['text/plain'];
    expected.set(document.file, { contentTypes, size: document.size, sha256: document.sha256, maximum: 64 * 1024 });
  }
  const selected = checkAssets(assets, expected);
  const catalogAssetId = selected.get('catalog.json');
  const shardAssetId = selected.get(shard.file);
  if (!catalogAssetId || shardAssetId !== publication.assetId) return integrity('Publication release does not bind the exact catalog and shard asset identities.');
  const documentAssetIds = new Map(validated.documents.map(document => [document.file, selected.get(document.file)!]));
  return { catalogAssetId, shardAssetId, documentAssetIds, tag };
}
