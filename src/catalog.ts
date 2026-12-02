import { createHash } from 'node:crypto';
import { WinbinError } from './errors.js';

const MAX_BYTES = 64 * 1024;
const SCOPE = 'windows-11-24h2-x64';
const REPOSITORY = 'rcreecy/winbin-mcp';
const REPOSITORY_ID = '1480954989';
const HASH = /^[a-f0-9]{64}$/;
const REVISION = /^[a-f0-9]{40}$/;

export interface CatalogDigest { sha256: string; size: number }
export interface CatalogShard {
  id: 'windows-11-24h2-x64';
  snapshotId: string;
  compression: 'gzip';
  file: string;
  compressed: CatalogDigest;
  uncompressed: CatalogDigest;
}
interface PublicationIdentity { repository: 'rcreecy/winbin-mcp'; repositoryId: '1480954989' }
export type CatalogPublication = PublicationIdentity & (
  { state: 'unpublished'; release: null; workflow: null; assetId: null }
  | { state: 'published'; release: { id: string; tag: string; immutable: true };
      workflow: { path: '.github/workflows/publish-data.yml'; ref: 'refs/heads/main'; sha: string }; assetId: string }
);
export interface Catalog {
  schemaVersion: 1;
  generation: number;
  minimumClientVersion: '0.0.0';
  sourceCompletedAt: string;
  generator: { revision: string; sourceRevision: string; nodeVersion: string; sqliteVersion: string; zlibVersion: string };
  coverage: { scope: 'windows-11-24h2-x64'; state: 'processed_partial'; packages: 1; observations: 1;
    globalDenominator: null; sourceFreshness: 'unknown' };
  shards: [CatalogShard];
  publication: CatalogPublication;
}

function invalid(message: string): never { throw new WinbinError('INVALID_INPUT', message); }
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function keys(value: unknown, expected: readonly string[]): value is Record<string, unknown> {
  return record(value) && Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));
}
function match(value: unknown, pattern: RegExp): value is string { return typeof value === 'string' && pattern.test(value); }
function utc(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 24) return false;
  try { return new Date(value).toISOString() === value; } catch { return false; }
}
function digestDescriptor(value: unknown, maxBytes: number): CatalogDigest {
  if (!keys(value, ['sha256', 'size']) || !match(value.sha256, HASH) || !Number.isSafeInteger(value.size) ||
      (value.size as number) < 1 || (value.size as number) > maxBytes) return invalid('Invalid bounded catalog digest descriptor.');
  return { sha256: value.sha256, size: value.size as number };
}
function publication(value: unknown, generation: number, revision: string): CatalogPublication {
  if (!keys(value, ['state', 'repository', 'repositoryId', 'release', 'workflow', 'assetId']) ||
      value.repository !== REPOSITORY || value.repositoryId !== REPOSITORY_ID) return invalid('Invalid catalog publication identity.');
  const identity: PublicationIdentity = { repository: REPOSITORY, repositoryId: REPOSITORY_ID };
  if (value.state === 'unpublished') {
    if (value.release !== null || value.workflow !== null || value.assetId !== null) return invalid('Unpublished catalog cannot claim release provenance.');
    return { state: 'unpublished', ...identity, release: null, workflow: null, assetId: null };
  }
  if (value.state !== 'published' || !keys(value.release, ['id', 'tag', 'immutable']) ||
      !match(value.release.id, /^[1-9][0-9]{0,19}$/) || value.release.tag !== `data-${generation}` || value.release.immutable !== true ||
      !keys(value.workflow, ['path', 'ref', 'sha']) || value.workflow.path !== '.github/workflows/publish-data.yml' ||
      value.workflow.ref !== 'refs/heads/main' || value.workflow.sha !== revision || !match(value.assetId, /^[1-9][0-9]{0,19}$/)) {
    return invalid('Invalid structural catalog publication claim.');
  }
  return { state: 'published', ...identity,
    release: { id: value.release.id, tag: value.release.tag as string, immutable: true },
    workflow: { path: '.github/workflows/publish-data.yml', ref: 'refs/heads/main', sha: revision }, assetId: value.assetId };
}

function validate(value: unknown): Catalog {
  if (!keys(value, ['schemaVersion', 'generation', 'minimumClientVersion', 'sourceCompletedAt', 'generator', 'coverage', 'shards', 'publication'])) {
    return invalid('Catalog has unsupported fields.');
  }
  if (value.schemaVersion !== 1) throw new WinbinError('INCOMPATIBLE_SCHEMA', 'Unsupported catalog schema.');
  if (!Number.isSafeInteger(value.generation) || (value.generation as number) < 1 || (value.generation as number) > 1000000 ||
      value.minimumClientVersion !== '0.0.0' || !utc(value.sourceCompletedAt)) return invalid('Invalid catalog version, generation or source time.');
  const generator = value.generator;
  const version = /^[0-9]{1,4}(?:\.[0-9]{1,4}){1,3}(?:-[A-Za-z0-9][A-Za-z0-9.-]{0,23})?$/;
  if (!keys(generator, ['revision', 'sourceRevision', 'nodeVersion', 'sqliteVersion', 'zlibVersion']) ||
      !match(generator.revision, REVISION) || !match(generator.sourceRevision, REVISION) ||
      !match(generator.nodeVersion, /^v24\.[0-9]{1,4}\.[0-9]{1,4}$/) ||
      !match(generator.sqliteVersion, version) || !match(generator.zlibVersion, version)) return invalid('Invalid bounded catalog generator.');
  const coverage = value.coverage;
  if (!keys(coverage, ['scope', 'state', 'packages', 'observations', 'globalDenominator', 'sourceFreshness']) ||
      coverage.scope !== SCOPE || coverage.state !== 'processed_partial' || coverage.packages !== 1 || coverage.observations !== 1 ||
      coverage.globalDenominator !== null || coverage.sourceFreshness !== 'unknown') return invalid('Unsupported catalog coverage claim.');
  if (!Array.isArray(value.shards) || value.shards.length !== 1) return invalid('Exactly one bounded catalog shard is supported.');
  const shard: unknown = value.shards[0];
  if (!keys(shard, ['id', 'snapshotId', 'compression', 'file', 'compressed', 'uncompressed']) || shard.id !== SCOPE ||
      !match(shard.snapshotId, /^local:[a-f0-9]{64}$/) || shard.compression !== 'gzip') return invalid('Invalid catalog shard identity.');
  const compressed = digestDescriptor(shard.compressed, 2 * 1024 * 1024);
  const uncompressed = digestDescriptor(shard.uncompressed, 8 * 1024 * 1024);
  if (shard.file !== `${compressed.sha256}.sqlite.gz` || uncompressed.size > compressed.size * 128) {
    return invalid('Catalog shard filename or expansion ratio is invalid.');
  }
  return { schemaVersion: 1, generation: value.generation as number, minimumClientVersion: '0.0.0', sourceCompletedAt: value.sourceCompletedAt,
    generator: { revision: generator.revision, sourceRevision: generator.sourceRevision, nodeVersion: generator.nodeVersion,
      sqliteVersion: generator.sqliteVersion, zlibVersion: generator.zlibVersion },
    coverage: { scope: SCOPE, state: 'processed_partial', packages: 1, observations: 1, globalDenominator: null, sourceFreshness: 'unknown' },
    shards: [{ id: SCOPE, snapshotId: shard.snapshotId, compression: 'gzip', file: shard.file as string, compressed, uncompressed }],
    publication: publication(value.publication, value.generation as number, generator.revision) };
}

/** Canonical metadata only. Publication fields are structural claims, not verified provenance. */
export function encodeCatalog(value: unknown): Buffer {
  const bytes = Buffer.from(`${JSON.stringify(validate(value))}\n`);
  if (bytes.length > MAX_BYTES) throw new WinbinError('RESOURCE_LIMIT', 'Catalog exceeds 64 KiB.');
  return bytes;
}
export function decodeCatalog(bytes: Buffer): Catalog {
  if (!Buffer.isBuffer(bytes)) return invalid('Catalog input must be a Buffer.');
  if (bytes.length > MAX_BYTES) throw new WinbinError('RESOURCE_LIMIT', 'Catalog exceeds 64 KiB.');
  let value: unknown;
  try { value = JSON.parse(bytes.toString('utf8')); }
  catch { throw new WinbinError('INTEGRITY_FAILURE', 'Catalog JSON is malformed.'); }
  const catalog = validate(value);
  if (!encodeCatalog(catalog).equals(bytes)) throw new WinbinError('INTEGRITY_FAILURE', 'Catalog bytes are not canonical.');
  return catalog;
}
export function catalogDigest(value: unknown): string {
  return createHash('sha256').update(encodeCatalog(value)).digest('hex');
}
/** Gate drafts only; callers must separately verify publisher identity, attestation and API evidence. */
export function requirePublishedCatalog(value: unknown): Catalog {
  const catalog = validate(value);
  if (catalog.publication.state !== 'published') throw new WinbinError('UNSUPPORTED', 'Unpublished catalog cannot be synchronized.');
  return catalog;
}
