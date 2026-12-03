import { createHash } from 'node:crypto';
import { encodeCatalog, requirePublishedCatalog } from './catalog.js';
import type { Catalog } from './catalog.js';
import { WinbinError } from './errors.js';

const REPOSITORY = 'rcreecy/winbin-mcp';
const MAX_CATALOG_BYTES = 64 * 1024;
const MAX_SHARD_BYTES = 2 * 1024 * 1024;

export interface PublishedReleaseSelection { catalogAssetId: string; shardAssetId: string; tag: string }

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
  if (!Array.isArray(value.assets)) return integrity('Release asset inventory is missing.');
  if (value.assets.length > 8) throw new WinbinError('RESOURCE_LIMIT', 'Release asset inventory exceeds eight entries.');
  if (value.assets.length !== 2) return integrity('Release must contain exactly the catalog and its single shard.');
  const shard = validated.shards[0];
  const expected = new Map([
    ['catalog.json', { contentType: 'application/json', size: catalogBytes.length,
      sha256: createHash('sha256').update(catalogBytes).digest('hex'), maximum: MAX_CATALOG_BYTES }],
    [shard.file, { contentType: 'application/gzip', size: shard.compressed.size,
      sha256: shard.compressed.sha256, maximum: MAX_SHARD_BYTES }],
  ]);
  const names = new Set<string>();
  const ids = new Set<string>();
  let catalogAssetId: string | undefined;
  let shardAssetId: string | undefined;
  for (const asset of value.assets as unknown[]) {
    if (!record(asset) || typeof asset.name !== 'string' || !expected.has(asset.name)) return integrity('Release contains an unexpected asset.');
    const id = githubId(asset.id);
    if (names.has(asset.name) || ids.has(id)) return integrity('Release contains duplicate asset identities.');
    names.add(asset.name); ids.add(id);
    const descriptor = expected.get(asset.name)!;
    if (asset.state !== 'uploaded' || asset.content_type !== descriptor.contentType || !Number.isSafeInteger(asset.size) ||
        (asset.size as number) < 1 || (asset.size as number) > descriptor.maximum || asset.size !== descriptor.size ||
        asset.digest !== `sha256:${descriptor.sha256}`) return integrity('Release asset state, media type, size or SHA-256 differs from expected metadata.');
    if (asset.name === 'catalog.json') catalogAssetId = id;
    else {
      if (id !== publication.assetId) return integrity('Release shard asset ID differs from the catalog publication binding.');
      shardAssetId = id;
    }
  }
  if (!catalogAssetId || !shardAssetId) return integrity('Release is missing the catalog or shard asset.');
  // Only IDs leave this boundary. A transport must construct its own fixed-provider asset routes.
  return { catalogAssetId, shardAssetId, tag };
}
