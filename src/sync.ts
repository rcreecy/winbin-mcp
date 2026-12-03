import { createHash, randomUUID } from 'node:crypto';
import type { BigIntStats } from 'node:fs';
import { link, lstat, open, opendir, realpath, rename, unlink } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { safeRoot } from './acquisition.js';
import { catalogDigest, decodeCatalog, encodeCatalog, requirePublishedCatalog } from './catalog.js';
import type { Catalog, CatalogShard } from './catalog.js';
import { WinbinError } from './errors.js';
import type { ErrorCode } from './errors.js';
import { LocalIndex } from './index.js';
import type { IndexCandidate, IndexCoverage, SearchQuery, SearchResult } from './index.js';
import { readRegularFile } from './preview-files.js';
import type { ProvenanceReceipt, PublicationAttestationReceipt } from './provenance.js';
import { trustedRootSha256 } from './provenance.js';
import { decodePublicationManifest, encodePublicationManifest, validatePublicationCandidate } from './publication-manifest.js';
import type { PublicationManifest, RightsReview } from './publication-manifest.js';

const MAX_STATE_BYTES = 16 * 1024;
const MAX_RECORD_BYTES = 128 * 1024;
const MAX_PUBLICATION_RECORD_BYTES = 384 * 1024;
const MAX_CATALOG_BYTES = 64 * 1024;
const MAX_BUNDLE_BYTES = 1024 * 1024;
const MAX_SHARD_BYTES = 2 * 1024 * 1024;
const MAX_SQLITE_BYTES = 8 * 1024 * 1024;
const MAX_GENERATIONS = 32;
const MAX_SHARDS = 32;
const MAX_LEASES = 64;
const GENERATION_NAME = /^gen-([1-9][0-9]{0,6})\.json$/;
const SHARD_NAME = /^[a-f0-9]{64}\.sqlite$/;
const LEASE_NAME = /^lease-([1-9][0-9]{0,6})-[a-f0-9-]{36}\.json$/;
const DEFAULT_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;
const HASH = /^[a-f0-9]{64}$/;
const REVISION = /^[a-f0-9]{40}$/;
const SEMVER = /^(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})$/;
const SHARD_ID = /^windows-11-24h2-x64$/;
const MODES = ['lazy', 'selective', 'full', 'pinned', 'offline'] as const;
const ERROR_CODES: readonly ErrorCode[] = ['INVALID_INPUT', 'UNSUPPORTED', 'NO_MATCH', 'AMBIGUOUS',
  'INCOMPLETE_IDENTITY', 'UPSTREAM_UNAVAILABLE', 'RATE_LIMITED', 'NETWORK_FAILURE', 'INTEGRITY_FAILURE',
  'RESOURCE_LIMIT', 'INCOMPATIBLE_SCHEMA', 'SNAPSHOT_UNAVAILABLE', 'OFFLINE', 'INTERNAL'];

export type SyncMode = typeof MODES[number];
export interface SyncState {
  schemaVersion: 1;
  mode: SyncMode;
  currentGeneration: number | null;
  lastKnownGoodGeneration: number | null;
  pinnedGeneration: number | null;
  selectedShards: string[];
  catalogEtag: string | null;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastCheckedAt: string | null;
  lastErrorCode: ErrorCode | null;
  stale: boolean;
}
export interface LegacyGenerationRecord {
  schemaVersion: 1;
  generation: number;
  catalogSha256: string;
  catalog: Catalog;
  receipt: ProvenanceReceipt;
  activatedAt: string;
}
export interface PublicationContext {
  manifest: PublicationManifest;
  receipt: PublicationAttestationReceipt;
  documents: ReadonlyMap<string, Buffer>;
  reviewEvidence: 'authenticated-publisher-assertion';
}
export interface PublicationGenerationRecord extends Omit<LegacyGenerationRecord, 'schemaVersion' | 'receipt'> {
  schemaVersion: 2;
  receipt: PublicationAttestationReceipt;
  manifest: PublicationManifest;
  documents: Array<{ file: string; base64: string }>;
}
export type GenerationRecord = LegacyGenerationRecord | PublicationGenerationRecord;
type CatalogFetch = Awaited<ReturnType<SyncSource['fetchCatalog']>>;
interface InternalSource extends Omit<SyncSource, 'fetchCatalog'> {
  fetchCatalog(etag: string | null): Promise<CatalogFetch & { documents?: ReadonlyMap<string, Buffer> }>;
}
/** Trusted developer source/verifier seams, as for v1. No production transport or API authority is implied. */
export interface PublicationSyncSource {
  fetchPublication(etag: string | null): Promise<{ notModified: true } | {
    notModified: false; manifestBytes: Buffer; bundleBytes: Buffer; documents: ReadonlyMap<string, Buffer>; etag?: string | null;
  }>;
  fetchShard(shard: CatalogShard): Promise<Buffer>;
}
export type PublicationVerifier = (manifestBytes: Buffer, bundleBytes: Buffer) => Promise<PublicationAttestationReceipt>;
export interface SyncSource {
  fetchCatalog(ifNoneMatch: string | null): Promise<
    | { notModified: true }
    | { notModified: false; catalogBytes: Buffer; bundleBytes: Buffer; etag?: string | null }
  >;
  fetchShard(shard: CatalogShard): Promise<Buffer>;
}
export type CatalogVerifier = (catalogBytes: Buffer, bundleBytes: Buffer) => Promise<ProvenanceReceipt>;
export interface SyncOptions {
  now?: string;
  force?: boolean;
  prefetchShards?: readonly string[];
  minCheckIntervalMs?: number;
}
export interface SyncOutcome {
  updated: boolean;
  skipped: boolean;
  notModified: boolean;
  generation: number | null;
  stagedShards: string[];
  missingShards: string[];
}
export interface StoreStatus {
  schemaVersion: 1;
  mode: SyncMode;
  currentGeneration: number | null;
  lastKnownGoodGeneration: number | null;
  pinnedGeneration: number | null;
  selectedShards: string[];
  installedShards: string[];
  missingShards: string[];
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastCheckedAt: string | null;
  lastErrorCode: ErrorCode | null;
  stale: boolean;
  activeLeases: number;
  softwareUpdate: { policy: 'notify_only'; updateAvailable: boolean; minimumClientVersion: string | null };
}
export interface GcOutcome {
  removedGenerations: number[];
  removedShards: string[];
  retainedGenerations: number[];
}
export interface GenerationReader {
  readonly generation: number;
  readonly catalog: Catalog;
  readonly snapshotId: string | null;
  readonly installedShards: readonly string[];
  readonly missingShards: readonly string[];
  readonly incomplete: boolean;
  search(query?: SearchQuery): SearchResult;
  resolve(query?: SearchQuery): { snapshotId: string; candidate: IndexCandidate; coverage: IndexCoverage };
  coverage(): IndexCoverage;
  publicationContext(): PublicationContext | null;
  close(): Promise<void>;
}

function sha256(bytes: Buffer): string { return createHash('sha256').update(bytes).digest('hex'); }
function invalid(message: string): never { throw new WinbinError('INVALID_INPUT', message); }
function integrity(message: string): never { throw new WinbinError('INTEGRITY_FAILURE', message); }
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function keys(value: unknown, expected: readonly string[]): value is Record<string, unknown> {
  return record(value) && Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));
}
function utc(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 24) return false;
  try { return new Date(value).toISOString() === value; } catch { return false; }
}
function validGeneration(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= 1_000_000;
}
function parseSemver(version: string): [number, number, number] {
  const match = SEMVER.exec(version);
  if (!match) return invalid('Invalid semantic version.');
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}
function compareSemver(left: string, right: string): number {
  const a = parseSemver(left);
  const b = parseSemver(right);
  for (let i = 0; i < 3; i++) {
    if (a[i]! !== b[i]!) return a[i]! - b[i]!;
  }
  return 0;
}
function regular(stat: BigIntStats): boolean {
  return stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1n && stat.ino > 0n;
}
function sameIdentity(left: BigIntStats, right: BigIntStats): boolean {
  return regular(right) && left.dev === right.dev && left.ino === right.ino && left.size === right.size;
}
async function ensureDirectory(path: string): Promise<string> {
  return safeRoot(path);
}
async function checkDirectory(path: string, expected: BigIntStats): Promise<void> {
  const current = await lstat(path, { bigint: true });
  if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== expected.dev || current.ino !== expected.ino ||
      await realpath(path) !== path) {
    return integrity('Store directory changed unexpectedly.');
  }
}
async function directoryNames(directory: string, pattern: RegExp, maximum: number): Promise<string[]> {
  const names: string[] = [];
  const entries = await opendir(directory);
  for await (const entry of entries) {
    if (names.length >= maximum) throw new WinbinError('RESOURCE_LIMIT', 'Generation store directory entry limit reached; inspect retained state.');
    if (!pattern.test(entry.name)) return integrity('Unexpected file in generation store directory.');
    names.push(entry.name);
  }
  return names;
}

function validateState(value: unknown): SyncState {
  const fields = ['schemaVersion', 'mode', 'currentGeneration', 'lastKnownGoodGeneration', 'pinnedGeneration',
    'selectedShards', 'catalogEtag', 'lastAttemptAt', 'lastSuccessAt', 'lastCheckedAt', 'lastErrorCode', 'stale'];
  if (!keys(value, fields)) return invalid('Synchronization state has unsupported fields.');
  if (value.schemaVersion !== 1) throw new WinbinError('INCOMPATIBLE_SCHEMA', 'Unsupported synchronization state schema.');
  if (typeof value.mode !== 'string' || !MODES.includes(value.mode as SyncMode)) return invalid('Unsupported synchronization mode.');
  for (const field of ['currentGeneration', 'lastKnownGoodGeneration', 'pinnedGeneration'] as const) {
    if (value[field] !== null && !validGeneration(value[field])) return invalid(`Invalid ${field}.`);
  }
  if (!Array.isArray(value.selectedShards) || value.selectedShards.length > 16 ||
      value.selectedShards.some(item => typeof item !== 'string' || !SHARD_ID.test(item)) ||
      new Set(value.selectedShards).size !== value.selectedShards.length) {
    return invalid('Invalid selected shard list.');
  }
  if (value.catalogEtag !== null && (typeof value.catalogEtag !== 'string' || value.catalogEtag.length === 0 || value.catalogEtag.length > 256)) {
    return invalid('Invalid catalog ETag.');
  }
  for (const field of ['lastAttemptAt', 'lastSuccessAt', 'lastCheckedAt'] as const) {
    if (value[field] !== null && !utc(value[field])) return invalid(`Invalid ${field} timestamp.`);
  }
  if (value.lastErrorCode !== null && (typeof value.lastErrorCode !== 'string' || !ERROR_CODES.includes(value.lastErrorCode as ErrorCode))) {
    return invalid('Invalid synchronization error code.');
  }
  if (typeof value.stale !== 'boolean') return invalid('Invalid stale state flag.');
  if (value.mode === 'pinned' && value.pinnedGeneration === null) return invalid('Pinned mode requires a pinned generation.');
  return {
    schemaVersion: 1, mode: value.mode as SyncMode,
    currentGeneration: value.currentGeneration as number | null,
    lastKnownGoodGeneration: value.lastKnownGoodGeneration as number | null,
    pinnedGeneration: value.pinnedGeneration as number | null,
    selectedShards: [...(value.selectedShards as string[])].sort((a, b) => a.localeCompare(b, 'en')),
    catalogEtag: value.catalogEtag as string | null,
    lastAttemptAt: value.lastAttemptAt as string | null,
    lastSuccessAt: value.lastSuccessAt as string | null,
    lastCheckedAt: value.lastCheckedAt as string | null,
    lastErrorCode: value.lastErrorCode as ErrorCode | null,
    stale: value.stale,
  };
}
function encodeState(state: SyncState): Buffer {
  const bytes = Buffer.from(`${JSON.stringify(validateState(state))}\n`);
  if (bytes.length > MAX_STATE_BYTES) throw new WinbinError('RESOURCE_LIMIT', 'Synchronization state exceeds 16 KiB.');
  return bytes;
}
function decodeState(bytes: Buffer): SyncState {
  if (bytes.length > MAX_STATE_BYTES) throw new WinbinError('RESOURCE_LIMIT', 'Synchronization state exceeds 16 KiB.');
  let parsed: unknown;
  try { parsed = JSON.parse(bytes.toString('utf8')); }
  catch { return integrity('Synchronization state JSON is malformed.'); }
  const state = validateState(parsed);
  if (!encodeState(state).equals(bytes)) return integrity('Synchronization state is not canonical.');
  return state;
}

function validateReceipt(value: unknown, catalogSha256: string, revision: string): ProvenanceReceipt {
  const fields = ['schemaVersion', 'profile', 'verifier', 'catalogSha256', 'trustedRootSha256', 'sourceRevision',
    'verifiedAttestations', 'checkedAt', 'checks', 'productionSyncAuthorized', 'limitations'];
  if (!keys(value, fields)) return integrity('Provenance receipt has unsupported fields.');
  if (value.schemaVersion !== 1 || value.profile !== 'experimental-developer-offline' ||
      !keys(value.verifier, ['name', 'version']) || value.verifier.name !== 'GitHub CLI' || value.verifier.version !== '2.101.0' ||
      value.catalogSha256 !== catalogSha256 || value.trustedRootSha256 !== trustedRootSha256 ||
      value.sourceRevision !== revision || !REVISION.test(value.sourceRevision) ||
      !Number.isSafeInteger(value.verifiedAttestations) || (value.verifiedAttestations as number) < 1 || (value.verifiedAttestations as number) > 4 ||
      !utc(value.checkedAt) || !keys(value.checks, ['softwareRootPin', 'sigstoreBundle', 'catalogDigest', 'publisherCertificate', 'sourceAndSignerRevisions']) ||
      value.checks.softwareRootPin !== 'matched' || value.checks.sigstoreBundle !== 'verified-by-gh' ||
      value.checks.catalogDigest !== 'matched' || value.checks.publisherCertificate !== 'matched' ||
      value.checks.sourceAndSignerRevisions !== 'matched' ||
      value.productionSyncAuthorized !== false ||
      !Array.isArray(value.limitations) || value.limitations.length > 16 || value.limitations.some(item => typeof item !== 'string' || item.length > 256)) {
    return integrity('Provenance receipt failed verification policy.');
  }
  return value as unknown as ProvenanceReceipt;
}
function publicationReceipt(value: unknown, manifest: PublicationManifest, bytes: Buffer): PublicationAttestationReceipt {
  if (!keys(value, ['schemaVersion', 'profile', 'manifestSha256', 'datasetSha256', 'sourceRevision', 'trustedRootSha256',
    'verifiedAttestations', 'checkedAt', 'productionSyncAuthorized']) || value.schemaVersion !== 2 ||
    value.profile !== 'experimental-publication-envelope-v2' || value.manifestSha256 !== sha256(bytes) ||
    value.datasetSha256 !== manifest.datasetSha256 || value.sourceRevision !== manifest.dataset.generator.revision ||
    value.trustedRootSha256 !== trustedRootSha256 || value.productionSyncAuthorized !== false || !utc(value.checkedAt) ||
    !Number.isSafeInteger(value.verifiedAttestations) || (value.verifiedAttestations as number) < 1 || (value.verifiedAttestations as number) > 4) {
    return integrity('Publication receipt failed verification policy.');
  }
  return structuredClone(value) as unknown as PublicationAttestationReceipt;
}
function recordIdentity(item: GenerationRecord): string {
  return item.schemaVersion === 2 ? item.receipt.manifestSha256 : item.catalogSha256;
}
function context(item: GenerationRecord): PublicationContext | null {
  return item.schemaVersion === 1 ? null : {
    manifest: structuredClone(item.manifest), receipt: structuredClone(item.receipt),
    documents: new Map(item.documents.map(document => [document.file, Buffer.from(document.base64, 'base64')])),
    reviewEvidence: 'authenticated-publisher-assertion',
  };
}
function copyDocuments(manifest: PublicationManifest, input: ReadonlyMap<string, Buffer> | undefined): Array<{ file: string; base64: string }> {
  if (!input || typeof input.get !== 'function' || input.size !== 5) return integrity('Publication source requires five documents.');
  return manifest.documents.map(descriptor => {
    const bytes = input.get(descriptor.file);
    if (!Buffer.isBuffer(bytes) || bytes.length !== descriptor.size) return integrity('Publication document size differs from manifest.');
    return { file: descriptor.file, base64: bytes.toString('base64') };
  });
}
function validateIndexedPublication(item: GenerationRecord, index: LocalIndex): void {
  if (item.schemaVersion === 1) return;
  const status = index.status();
  const observation = index.search({ limit: 2 }).candidates[0]?.observations[0];
  const review = JSON.parse(Buffer.from(item.documents[4]!.base64, 'base64').toString('utf8')) as RightsReview;
  if (status.observationCount !== 1 || status.artifactCount !== 1 || status.provisionalCount !== 0 || !observation ||
      review.fields.some(field => field.sourceId !== observation.sourceId || field.recordId !== observation.recordId)) {
    return integrity('Publication review does not cover the indexed source and record.');
  }
}
function checkPublicationEligibility(item: PublicationGenerationRecord, at: string): void {
  validatePublicationCandidate(encodePublicationManifest(item.manifest),
    new Map(item.documents.map(document => [document.file, Buffer.from(document.base64, 'base64')])),
    item.manifest.documents[4]!.sha256, at);
}
function validateRecord(value: unknown): GenerationRecord {
  const publication = record(value) && value.schemaVersion === 2;
  const fields = ['schemaVersion', 'generation', 'catalogSha256', 'catalog', 'receipt', 'activatedAt'];
  if (!keys(value, publication ? [...fields, 'manifest', 'documents'] : fields)) {
    return integrity('Generation record has unsupported fields.');
  }
  if (value.schemaVersion !== 1 && !publication) throw new WinbinError('INCOMPATIBLE_SCHEMA', 'Unsupported generation record schema.');
  if (!validGeneration(value.generation) || typeof value.catalogSha256 !== 'string' || !HASH.test(value.catalogSha256) || !utc(value.activatedAt)) {
    return integrity('Generation record metadata is invalid.');
  }
  const catalog = requirePublishedCatalog(decodeCatalog(encodeCatalog(value.catalog)));
  if (catalog.generation !== value.generation || catalogDigest(catalog) !== value.catalogSha256) {
    return integrity('Generation record does not bind its catalog.');
  }
  if (publication) {
    const manifestBytes = encodePublicationManifest(value.manifest as PublicationManifest);
    const manifest = decodePublicationManifest(manifestBytes);
    if (manifest.datasetSha256 !== value.catalogSha256) return integrity('Publication record does not bind its dataset.');
    const receipt = publicationReceipt(value.receipt, manifest, manifestBytes);
    if (!Array.isArray(value.documents) || value.documents.length !== 5) return integrity('Publication record requires five documents.');
    const documents = value.documents.map((item: unknown, position) => {
      const descriptor = manifest.documents[position]!;
      if (!keys(item, ['file', 'base64']) || item.file !== descriptor.file || typeof item.base64 !== 'string' ||
          item.base64.length !== 4 * Math.ceil(descriptor.size / 3)) return integrity('Invalid stored publication document.');
      const bytes = Buffer.from(item.base64, 'base64');
      if (bytes.toString('base64') !== item.base64) return integrity('Stored publication document is not canonical base64.');
      return { file: descriptor.file, base64: item.base64 };
    });
    const restored = new Map(documents.map(item => [item.file, Buffer.from(item.base64, 'base64')]));
    // Historical eligibility is rechecked at activation time; expiry does not erase offline citation history.
    validatePublicationCandidate(manifestBytes, restored, manifest.documents[4]!.sha256, value.activatedAt);
    return { schemaVersion: 2, generation: catalog.generation, catalogSha256: value.catalogSha256,
      catalog, receipt, activatedAt: value.activatedAt, manifest, documents };
  }
  const receipt = validateReceipt(value.receipt, value.catalogSha256, catalog.generator.revision);
  return { schemaVersion: 1, generation: value.generation, catalogSha256: value.catalogSha256, catalog, receipt, activatedAt: value.activatedAt };
}
function encodeRecord(item: GenerationRecord): Buffer {
  const bytes = Buffer.from(`${JSON.stringify(validateRecord(item))}\n`);
  const maximum = item.schemaVersion === 2 ? MAX_PUBLICATION_RECORD_BYTES : MAX_RECORD_BYTES;
  if (bytes.length > maximum) throw new WinbinError('RESOURCE_LIMIT', 'Generation record exceeds its byte limit.');
  return bytes;
}
function decodeRecord(bytes: Buffer): GenerationRecord {
  if (bytes.length > MAX_PUBLICATION_RECORD_BYTES) throw new WinbinError('RESOURCE_LIMIT', 'Generation record exceeds its byte limit.');
  let parsed: unknown;
  try { parsed = JSON.parse(bytes.toString('utf8')); }
  catch { return integrity('Generation record JSON is malformed.'); }
  const item = validateRecord(parsed);
  if (!encodeRecord(item).equals(bytes)) return integrity('Generation record is not canonical.');
  return item;
}

async function stageAndCommit(directory: string, filename: string, bytes: Buffer, replace: boolean,
  validateBeforeReplace?: () => void): Promise<void> {
  const root = await ensureDirectory(directory);
  const rootStat = await lstat(root, { bigint: true });
  const target = join(root, filename);
  const staging = join(root, `.stage-${randomUUID()}.part`);
  let handle: FileHandle | undefined;
  let stagedStat: BigIntStats | undefined;
  let failure: unknown;
  let cleanupError = false;
  try {
    await checkDirectory(root, rootStat);
    handle = await open(staging, 'wx', 0o600);
    stagedStat = await handle.stat({ bigint: true });
    if (!regular(stagedStat)) return integrity('Unsafe staging object.');
    await handle.writeFile(bytes);
    await handle.sync();
    await handle.close(); handle = undefined;
    if (!(await readRegularFile(staging, bytes.length)).equals(bytes)) return integrity('Staged generation bytes failed verification.');
    if (replace) {
      await checkDirectory(root, rootStat);
      validateBeforeReplace?.();
      await rename(staging, target);
      stagedStat = undefined;
    } else {
      await checkDirectory(root, rootStat);
      let linked = false;
      try { await link(staging, target); linked = true; }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        const existing = await readRegularFile(target, bytes.length);
        if (!existing.equals(bytes)) return integrity('Existing immutable generation file differs from expected bytes.');
      }
      await unlink(staging);
      stagedStat = undefined;
      if (linked) {
        const verified = await readRegularFile(target, bytes.length);
        if (!verified.equals(bytes)) return integrity('Committed generation file failed verification.');
      }
    }
  } catch (error) { failure = error; }
  finally {
    try { await handle?.close(); } catch { cleanupError = true; }
    if (stagedStat) {
      try {
        const current = await lstat(staging, { bigint: true });
        if (regular(current) && stagedStat.dev === current.dev && stagedStat.ino === current.ino) await unlink(staging);
        else cleanupError = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') cleanupError = true;
      }
    }
  }
  if (failure) {
    if (failure instanceof WinbinError && cleanupError) {
      throw new WinbinError(failure.code, `${failure.message} Staging cleanup requires manual inspection.`);
    }
    throw failure;
  }
  if (cleanupError) throw new WinbinError('INTERNAL', 'Staging cleanup requires manual inspection.');
}

async function verifySqliteFile(path: string, shard: CatalogShard): Promise<void> {
  const bytes = await readRegularFile(path, MAX_SQLITE_BYTES);
  if (bytes.length !== shard.uncompressed.size || sha256(bytes) !== shard.uncompressed.sha256) {
    return integrity('Stored SQLite shard failed digest verification.');
  }
  const index = new LocalIndex(path, { readOnly: true });
  try {
    if (index.status().snapshotId !== shard.snapshotId) return integrity('Stored SQLite shard snapshot differs from catalog.');
  } finally { index.close(); }
}

/** Local generation store and synchronizer (V-SYN-01/02). Production sync remains opt-in behind verified provenance. */
export class GenerationStore {
  private constructor(
    private readonly root: string,
    private readonly clientVersion: string,
  ) { parseSemver(clientVersion); }

  static async open(root: string, options: { clientVersion?: string } = {}): Promise<GenerationStore> {
    if (typeof root !== 'string' || root.length === 0 || root.length > 4096 || !record(options) ||
        Object.keys(options).some(key => key !== 'clientVersion') ||
        (Object.hasOwn(options, 'clientVersion') && typeof options.clientVersion !== 'string')) {
      return invalid('Invalid generation store options.');
    }
    const base = await ensureDirectory(root);
    await ensureDirectory(join(base, 'generations'));
    await ensureDirectory(join(base, 'shards'));
    await ensureDirectory(join(base, 'leases'));
    const store = new GenerationStore(base, options.clientVersion ?? '0.0.0');
    await store.ensureStateFile();
    return store;
  }

  private statePath(): string { return join(this.root, 'state.json'); }
  private generationsDir(): string { return join(this.root, 'generations'); }
  private shardsDir(): string { return join(this.root, 'shards'); }
  private leasesDir(): string { return join(this.root, 'leases'); }
  private generationFile(generation: number): string { return `gen-${generation}.json`; }
  private shardFile(shard: CatalogShard): string { return `${shard.uncompressed.sha256}.sqlite`; }

  private async ensureStateFile(): Promise<void> {
    try {
      await lstat(this.statePath());
      await this.readState();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      await this.withLock(async () => {
        try {
          await lstat(this.statePath());
          await this.readState();
        } catch (inner) {
          if ((inner as NodeJS.ErrnoException).code !== 'ENOENT') throw inner;
          const initial: SyncState = {
            schemaVersion: 1, mode: 'lazy', currentGeneration: null, lastKnownGoodGeneration: null,
            pinnedGeneration: null, selectedShards: [], catalogEtag: null, lastAttemptAt: null,
            lastSuccessAt: null, lastCheckedAt: null, lastErrorCode: null, stale: false,
          };
          await stageAndCommit(this.root, 'state.json', encodeState(initial), true);
        }
      });
    }
  }

  private async readState(): Promise<SyncState> {
    return decodeState(await readRegularFile(this.statePath(), MAX_STATE_BYTES));
  }
  private async readGeneration(generation: number): Promise<GenerationRecord> {
    const path = join(this.generationsDir(), this.generationFile(generation));
    try { await lstat(path, { bigint: true }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Requested metadata generation is unavailable.');
      }
      return integrity('Unable to inspect generation record.');
    }
    const bytes = await readRegularFile(path, MAX_PUBLICATION_RECORD_BYTES);
    const item = decodeRecord(bytes);
    if (item.generation !== generation) return integrity('Generation record mismatch.');
    return item;
  }
  private async missingShardIds(genRecord: GenerationRecord): Promise<string[]> {
    const missing: string[] = [];
    for (const shard of genRecord.catalog.shards) {
      if (!(await this.hasShard(shard))) missing.push(shard.id);
    }
    return missing;
  }
  private async checkPublicationShard(item: GenerationRecord): Promise<void> {
    if (item.schemaVersion === 1) return;
    const shard = item.catalog.shards[0];
    if (!(await this.hasShard(shard))) return;
    const index = new LocalIndex(join(this.shardsDir(), this.shardFile(shard)), { readOnly: true });
    try { validateIndexedPublication(item, index); } finally { index.close(); }
  }
  private async hasShard(shard: CatalogShard): Promise<boolean> {
    const path = join(this.shardsDir(), this.shardFile(shard));
    try {
      await lstat(path, { bigint: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      return integrity('Unable to inspect local shard file.');
    }
    await verifySqliteFile(path, shard);
    return true;
  }

  private async activeLeaseMap(): Promise<Map<number, number>> {
    const dir = await ensureDirectory(this.leasesDir());
    const counts = new Map<number, number>();
    const names = await directoryNames(dir, LEASE_NAME, MAX_LEASES);
    for (const name of names) {
      const match = LEASE_NAME.exec(name)!;
      let stat: BigIntStats;
      try { stat = await lstat(join(dir, name), { bigint: true }); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue; throw error; }
      if (!regular(stat)) return integrity('Unsafe lease entry.');
      const gen = Number(match[1]);
      if (!validGeneration(gen)) return integrity('Invalid leased generation.');
      counts.set(gen, (counts.get(gen) ?? 0) + 1);
    }
    return counts;
  }

  private async withLock<T>(work: () => Promise<T>): Promise<T> {
    const rootStat = await lstat(this.root, { bigint: true });
    const lockPath = join(this.root, '.sync.lock');
    let lock: FileHandle;
    try { lock = await open(lockPath, 'wx', 0o600); }
    catch { throw new WinbinError('RESOURCE_LIMIT', 'Synchronization writer is busy; inspect stale locks before retrying.'); }
    let lockIdentity: BigIntStats | undefined;
    let result: T | undefined;
    let failure: unknown;
    let cleanupFailure = false;
    try {
      lockIdentity = await lock.stat({ bigint: true });
      if (!regular(lockIdentity)) return integrity('Unsafe synchronization lock.');
      await checkDirectory(this.root, rootStat);
      result = await work();
    } catch (error) { failure = error; }
    finally {
      try { await lock.close(); } catch { cleanupFailure = true; }
      try {
        await checkDirectory(this.root, rootStat);
        const present = await lstat(lockPath, { bigint: true });
        if (!lockIdentity || !sameIdentity(lockIdentity, present)) cleanupFailure = true;
        else await unlink(lockPath);
      } catch { cleanupFailure = true; }
    }
    if (failure) {
      if (failure instanceof WinbinError) {
        if (cleanupFailure) throw new WinbinError(failure.code, `${failure.message} Lock cleanup requires manual inspection.`);
        throw failure;
      }
      throw cleanupFailure ? new WinbinError('INTERNAL', 'Synchronization failed and lock cleanup requires manual inspection.') : failure;
    }
    if (cleanupFailure) return integrity('Synchronization lock cleanup requires manual inspection.');
    return result!;
  }

  async configurePolicy(update: { mode?: SyncMode; pinnedGeneration?: number | null; selectedShards?: readonly string[] }): Promise<SyncState> {
    if (!record(update) || Object.keys(update).some(key => !['mode', 'pinnedGeneration', 'selectedShards'].includes(key))) {
      return invalid('Unsupported synchronization policy setting.');
    }
    return this.withLock(async () => {
      const state = await this.readState();
      const next: SyncState = { ...state };
      if (Object.hasOwn(update, 'mode')) {
        if (typeof update.mode !== 'string' || !MODES.includes(update.mode)) return invalid('Unsupported synchronization mode.');
        next.mode = update.mode;
      }
      if (Object.hasOwn(update, 'pinnedGeneration')) {
        if (update.pinnedGeneration !== null && !validGeneration(update.pinnedGeneration)) return invalid('Invalid pinned generation.');
        next.pinnedGeneration = update.pinnedGeneration ?? null;
      }
      if (Object.hasOwn(update, 'selectedShards')) {
        if (!Array.isArray(update.selectedShards)) return invalid('Selected shards must be an array.');
        next.selectedShards = [...update.selectedShards];
      }
      if (next.mode === 'pinned' && next.pinnedGeneration === null) {
        if (next.currentGeneration === null) return invalid('Cannot enter pinned mode without a pinned generation.');
        next.pinnedGeneration = next.currentGeneration;
      }
      if (next.pinnedGeneration !== null) {
        try { await this.readGeneration(next.pinnedGeneration); }
        catch { throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Pinned generation is not installed.'); }
      }
      await stageAndCommit(this.root, 'state.json', encodeState(next), true);
      return next;
    });
  }

  async status(): Promise<StoreStatus> {
    const state = await this.readState();
    const leases = await this.activeLeaseMap();
    let activeLeases = 0;
    for (const count of leases.values()) activeLeases += count;
    const installedShards: string[] = [];
    const missingShards: string[] = [];
    let minimumClientVersion: string | null = null;
    if (state.currentGeneration !== null) {
      const current = await this.readGeneration(state.currentGeneration);
      minimumClientVersion = current.catalog.minimumClientVersion;
      for (const shard of current.catalog.shards) {
        if (await this.hasShard(shard)) installedShards.push(shard.id);
        else missingShards.push(shard.id);
      }
    }
    return {
      schemaVersion: 1, mode: state.mode, currentGeneration: state.currentGeneration,
      lastKnownGoodGeneration: state.lastKnownGoodGeneration, pinnedGeneration: state.pinnedGeneration,
      selectedShards: state.selectedShards, installedShards, missingShards,
      lastAttemptAt: state.lastAttemptAt, lastSuccessAt: state.lastSuccessAt,
      lastCheckedAt: state.lastCheckedAt, lastErrorCode: state.lastErrorCode, stale: state.stale,
      activeLeases,
      softwareUpdate: {
        policy: 'notify_only',
        updateAvailable: minimumClientVersion !== null && compareSemver(this.clientVersion, minimumClientVersion) < 0,
        minimumClientVersion,
      },
    };
  }

  private async stageVerifiedShard(shard: CatalogShard, source: SyncSource): Promise<void> {
    if (await this.hasShard(shard)) return;
    if ((await directoryNames(this.shardsDir(), SHARD_NAME, MAX_SHARDS)).length >= MAX_SHARDS) {
      throw new WinbinError('RESOURCE_LIMIT', 'Shard count limit reached; collect unused generations before retrying.');
    }
    const compressed = await source.fetchShard(shard);
    if (!Buffer.isBuffer(compressed)) return integrity('Shard source returned non-buffer bytes.');
    if (compressed.length > MAX_SHARD_BYTES) throw new WinbinError('RESOURCE_LIMIT', 'Downloaded shard exceeds its byte limit.');
    const compressedInput = Buffer.from(compressed);
    if (compressedInput.length < 1 || compressedInput.length > MAX_SHARD_BYTES ||
        compressedInput.length !== shard.compressed.size || sha256(compressedInput) !== shard.compressed.sha256) {
      return integrity('Downloaded shard failed compressed size or SHA-256 check.');
    }
    let sqliteBytes: Buffer;
    try { sqliteBytes = gunzipSync(compressedInput, { maxOutputLength: MAX_SQLITE_BYTES }); }
    catch { return integrity('Downloaded shard failed bounded gzip decompression.'); }
    if (sqliteBytes.length < 1 || sqliteBytes.length > MAX_SQLITE_BYTES ||
        sqliteBytes.length !== shard.uncompressed.size ||
        sqliteBytes.length > compressedInput.length * 128 ||
        sha256(sqliteBytes) !== shard.uncompressed.sha256) {
      return integrity('Decompressed shard failed size, expansion ratio or SHA-256 check.');
    }
    const checkPath = join(this.shardsDir(), `.check-${randomUUID()}.sqlite`);
    const handle = await open(checkPath, 'wx', 0o600);
    let closed = false;
    let checkIdentity: BigIntStats | undefined;
    let validationFailure: WinbinError | undefined;
    let cleanupFailure = false;
    try {
      checkIdentity = await handle.stat({ bigint: true });
      if (!regular(checkIdentity)) return integrity('Unsafe SQLite validation file.');
      await handle.writeFile(sqliteBytes);
      await handle.sync();
      await handle.close(); closed = true;
      const index = new LocalIndex(checkPath, { readOnly: true });
      try {
        if (index.status().snapshotId !== shard.snapshotId) {
          return integrity('Decompressed SQLite shard snapshot differs from catalog.');
        }
      } finally { index.close(); }
    } catch (error) {
      validationFailure = error instanceof WinbinError ? error : new WinbinError('INTEGRITY_FAILURE', 'SQLite shard validation failed safely.');
    } finally {
      if (!closed) {
        try { await handle.close(); } catch { cleanupFailure = true; }
      }
      try {
        const present = await lstat(checkPath, { bigint: true });
        // Writes change size; cleanup ownership is the original inode and device.
        if (!checkIdentity || !regular(present) || present.dev !== checkIdentity.dev || present.ino !== checkIdentity.ino) {
          cleanupFailure = true;
        } else await unlink(checkPath);
      } catch { cleanupFailure = true; }
    }
    if (validationFailure) {
      if (cleanupFailure) throw new WinbinError(validationFailure.code, `${validationFailure.message} Validation cleanup requires manual inspection.`);
      throw validationFailure;
    }
    if (cleanupFailure) return integrity('SQLite validation cleanup requires manual inspection.');
    await stageAndCommit(this.shardsDir(), this.shardFile(shard), sqliteBytes, false);
  }

  private async reconcileShards(catalog: Catalog, state: SyncState, prefetch: readonly string[] | undefined,
    source: SyncSource): Promise<{ stagedShards: string[]; missingShards: string[] }> {
    const stagedShards: string[] = [];
    const missingShards: string[] = [];
    for (const shard of catalog.shards) {
      const selected = state.mode === 'full' || (state.mode === 'selective' && state.selectedShards.includes(shard.id)) ||
        ((state.mode === 'lazy' || state.mode === 'pinned') && prefetch?.includes(shard.id));
      if (selected) { await this.stageVerifiedShard(shard, source); stagedShards.push(shard.id); }
      if (!(await this.hasShard(shard))) missingShards.push(shard.id);
    }
    return { stagedShards, missingShards };
  }

  async sync(source: SyncSource, verifier: CatalogVerifier, options: SyncOptions = {}): Promise<SyncOutcome> {
    return this.synchronize(source, verifier, options, false);
  }

  async syncPublication(source: PublicationSyncSource, verifier: PublicationVerifier, options: SyncOptions = {}): Promise<SyncOutcome> {
    if (!source || typeof source.fetchPublication !== 'function' || typeof source.fetchShard !== 'function') {
      return invalid('Invalid publication synchronization source.');
    }
    return this.synchronize({
      fetchCatalog: async etag => {
        const fetched = await source.fetchPublication(etag);
        return fetched.notModified ? fetched : { ...fetched, catalogBytes: fetched.manifestBytes };
      },
      fetchShard: shard => source.fetchShard(shard),
    }, verifier, options, true);
  }

  private async synchronize(source: InternalSource, verifier: CatalogVerifier | PublicationVerifier,
    options: SyncOptions, publication: boolean): Promise<SyncOutcome> {
    if (!source || typeof source.fetchCatalog !== 'function' || typeof source.fetchShard !== 'function' || typeof verifier !== 'function') {
      return invalid('Invalid synchronization source or provenance verifier.');
    }
    if (!record(options as unknown) || Object.keys(options).some(key => !['now', 'force', 'prefetchShards', 'minCheckIntervalMs'].includes(key))) {
      return invalid('Invalid synchronization options.');
    }
    const now = options.now ?? new Date().toISOString();
    if (!utc(now)) return invalid('Invalid synchronization timestamp.');
    const minInterval = options.minCheckIntervalMs ?? DEFAULT_CHECK_INTERVAL_MS;
    if (typeof minInterval !== 'number' || !Number.isSafeInteger(minInterval) || minInterval < 0 || minInterval > 7 * 24 * 60 * 60 * 1000) {
      return invalid('Invalid synchronization interval.');
    }
    if (options.prefetchShards !== undefined && !Array.isArray(options.prefetchShards)) {
      return invalid('Invalid prefetch shard selection.');
    }
    const prefetch = options.prefetchShards ? [...options.prefetchShards] : undefined;
    if (prefetch && (prefetch.length > 16 || prefetch.some(id => typeof id !== 'string' || !SHARD_ID.test(id)))) {
      return invalid('Invalid prefetch shard selection.');
    }

    const initial = await this.readState();
    if (initial.mode === 'offline') {
      throw new WinbinError('OFFLINE', 'Synchronization is disabled while offline mode is active.');
    }
    return this.withLock(async () => {
      const state = await this.readState();
      if (state.mode === 'offline') {
        throw new WinbinError('OFFLINE', 'Synchronization is disabled while offline mode is active.');
      }
      const sameProfile = state.currentGeneration === null ||
        (await this.readGeneration(state.currentGeneration)).schemaVersion === (publication ? 2 : 1);
      if (sameProfile && state.mode === 'lazy' && !options.force && state.lastCheckedAt !== null) {
        const elapsed = Date.parse(now) - Date.parse(state.lastCheckedAt);
        if (elapsed >= 0 && elapsed < minInterval) {
          const current = state.currentGeneration !== null ? await this.readGeneration(state.currentGeneration) : null;
          const missing = current ? await this.missingShardIds(current) : [];
          return { updated: false, skipped: true, notModified: false, generation: state.currentGeneration, stagedShards: [], missingShards: missing };
        }
      }
      const attemptedState: SyncState = { ...state, lastAttemptAt: now };
      try {
        if (!publication && !sameProfile) return integrity('Legacy synchronization cannot silently remove authenticated publication context.');
        const fetched = await source.fetchCatalog(sameProfile ? state.catalogEtag : null);
        if (fetched.notModified) {
          if (state.currentGeneration === null) return integrity('Unchanged catalog response has no installed generation.');
          if (state.mode === 'pinned' && state.pinnedGeneration !== state.currentGeneration) {
            throw new WinbinError('UNSUPPORTED', 'Pinned generation prevents advancing or changing generations.');
          }
          const current = await this.readGeneration(state.currentGeneration);
          if ((current.schemaVersion === 2) !== publication) return integrity('Unchanged response cannot switch publication profiles.');
          const reconciled = await this.reconcileShards(current.catalog, state, prefetch, source);
          await this.checkPublicationShard(current);
          const next: SyncState = { ...attemptedState, lastSuccessAt: now, lastCheckedAt: now, lastErrorCode: null, stale: false };
          await stageAndCommit(this.root, 'state.json', encodeState(next), true);
          return { updated: false, skipped: false, notModified: true, generation: state.currentGeneration, ...reconciled };
        }
        if (!Buffer.isBuffer(fetched.catalogBytes) || !Buffer.isBuffer(fetched.bundleBytes)) {
          return integrity('Catalog source returned invalid buffers.');
        }
        if (fetched.catalogBytes.length > MAX_CATALOG_BYTES || fetched.bundleBytes.length > MAX_BUNDLE_BYTES) {
          throw new WinbinError('RESOURCE_LIMIT', 'Remote catalog or attestation bundle exceeds byte limit.');
        }
        const catalogInput = Buffer.from(fetched.catalogBytes);
        const bundleInput = Buffer.from(fetched.bundleBytes);
        const manifest = publication ? decodePublicationManifest(catalogInput) : null;
        const catalog = requirePublishedCatalog(manifest ? manifest.dataset : decodeCatalog(catalogInput));
        const documents = manifest ? copyDocuments(manifest, fetched.documents) : null;
        if (compareSemver(this.clientVersion, catalog.minimumClientVersion) < 0) {
          throw new WinbinError('INCOMPATIBLE_SCHEMA', 'Catalog requires a newer client version.', {
            minimumClientVersion: catalog.minimumClientVersion,
          });
        }
        const hash = sha256(catalogInput);
        if (state.mode === 'pinned' && state.pinnedGeneration !== null && catalog.generation !== state.pinnedGeneration) {
          throw new WinbinError('UNSUPPORTED', 'Pinned generation prevents advancing or changing generations.');
        }
        if (state.mode !== 'pinned' && state.currentGeneration !== null && catalog.generation < state.currentGeneration) {
          return integrity('Catalog generation rollback rejected.');
        }
        if (state.currentGeneration !== null && catalog.generation === state.currentGeneration) {
          const currentRecord = await this.readGeneration(state.currentGeneration);
          if ((currentRecord.schemaVersion === 2) !== publication || recordIdentity(currentRecord) !== hash) return integrity('Conflicting catalog for existing generation.');
          const reconciled = await this.reconcileShards(currentRecord.catalog, state, prefetch, source);
          await this.checkPublicationShard(currentRecord);
          const next: SyncState = {
            ...attemptedState, catalogEtag: fetched.etag ?? state.catalogEtag,
            lastSuccessAt: now, lastCheckedAt: now, lastErrorCode: null, stale: false,
          };
          await stageAndCommit(this.root, 'state.json', encodeState(next), true);
          return { updated: false, skipped: false, notModified: false, generation: state.currentGeneration,
            ...reconciled };
        }

        const rawReceipt = await verifier(Buffer.from(catalogInput), Buffer.from(bundleInput));
        const genRecord: GenerationRecord = manifest && documents ? validateRecord({
          schemaVersion: 2, generation: catalog.generation, catalogSha256: manifest.datasetSha256, catalog,
          receipt: publicationReceipt(rawReceipt, manifest, catalogInput), activatedAt: now, manifest, documents,
        }) : { schemaVersion: 1, generation: catalog.generation, catalogSha256: hash, catalog,
          receipt: validateReceipt(rawReceipt, hash, catalog.generator.revision), activatedAt: now };
        let existingRecord: GenerationRecord | null = null;
        try {
          existingRecord = await this.readGeneration(catalog.generation);
          if ((existingRecord.schemaVersion === 2) !== publication || recordIdentity(existingRecord) !== hash) return integrity('Conflicting catalog for existing generation.');
        } catch (error) {
          if (!(error instanceof WinbinError) || error.code !== 'SNAPSHOT_UNAVAILABLE') throw error;
        }
        const installedGenerations = await directoryNames(this.generationsDir(), GENERATION_NAME, MAX_GENERATIONS);
        if (!existingRecord && installedGenerations.length >= MAX_GENERATIONS) {
          throw new WinbinError('RESOURCE_LIMIT', 'Generation count limit reached; collect unused generations before retrying.');
        }
        const reconciled = await this.reconcileShards(catalog, state, prefetch, source);
        await this.checkPublicationShard(genRecord);
        if (genRecord.schemaVersion === 2) {
          // Admission time follows all shard work. Explicit logical clocks remain a trusted developer seam.
          genRecord.activatedAt = options.now ?? new Date().toISOString();
          checkPublicationEligibility(genRecord, genRecord.activatedAt);
        }
        if (!existingRecord) {
          await stageAndCommit(this.generationsDir(), this.generationFile(catalog.generation), encodeRecord(genRecord), false);
        }
        const next: SyncState = {
          ...attemptedState,
          currentGeneration: catalog.generation,
          lastKnownGoodGeneration: state.currentGeneration ?? state.lastKnownGoodGeneration,
          catalogEtag: fetched.etag ?? null,
          lastSuccessAt: genRecord.activatedAt, lastCheckedAt: now, lastErrorCode: null, stale: false,
        };
        await stageAndCommit(this.root, 'state.json', encodeState(next), true,
          genRecord.schemaVersion === 2 ? () => checkPublicationEligibility(genRecord, options.now ?? new Date().toISOString()) : undefined);
        return { updated: true, skipped: false, notModified: false, generation: catalog.generation, ...reconciled };
      } catch (error) {
        const safe = error instanceof WinbinError ? error : new WinbinError('INTERNAL', 'Synchronization failed.');
        const failedState: SyncState = { ...attemptedState, lastErrorCode: safe.code, stale: true };
        await stageAndCommit(this.root, 'state.json', encodeState(failedState), true).catch(() => {});
        throw safe;
      }
    });
  }

  async ensureShard(shardId: string, source: SyncSource): Promise<{ generation: number; shardId: string; reused: boolean }> {
    if (typeof shardId !== 'string' || !SHARD_ID.test(shardId) || !source || typeof source.fetchShard !== 'function') {
      return invalid('Invalid shard fetch request.');
    }
    const initial = await this.readState();
    if (initial.mode === 'offline') {
      throw new WinbinError('OFFLINE', 'Cannot fetch shards while offline mode is active.');
    }
    return this.withLock(async () => {
      const state = await this.readState();
      if (state.mode === 'offline') throw new WinbinError('OFFLINE', 'Cannot fetch shards while offline mode is active.');
      if (state.currentGeneration === null) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'No active generation is installed.');
      const genRecord = await this.readGeneration(state.currentGeneration);
      const shard = genRecord.catalog.shards.find(item => item.id === shardId);
      if (!shard) throw new WinbinError('NO_MATCH', 'Shard is not present in the active generation.');
      const reused = await this.hasShard(shard);
      if (!reused) await this.stageVerifiedShard(shard, source);
      await this.checkPublicationShard(genRecord);
      return { generation: state.currentGeneration, shardId, reused };
    });
  }

  async rollback(targetGeneration?: number): Promise<{ previousGeneration: number | null; currentGeneration: number }> {
    if (targetGeneration !== undefined && !validGeneration(targetGeneration)) return invalid('Invalid rollback generation.');
    return this.withLock(async () => {
      const state = await this.readState();
      const target = targetGeneration ?? state.lastKnownGoodGeneration;
      if (target === null) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'No rollback generation is available.');
      if (state.mode === 'pinned' && state.pinnedGeneration !== null && target !== state.pinnedGeneration) {
        throw new WinbinError('UNSUPPORTED', 'Cannot roll back away from the pinned generation.');
      }
      if (target === state.currentGeneration) {
        return { previousGeneration: state.currentGeneration, currentGeneration: target };
      }
      const previous = await this.readGeneration(target);
      // Missing lazy shards remain explicit; present bytes must pass verification before rollback.
      await this.missingShardIds(previous);
      await this.checkPublicationShard(previous);
      const next: SyncState = {
        ...state,
        currentGeneration: target,
        lastKnownGoodGeneration: state.currentGeneration,
        lastErrorCode: null,
        stale: false,
      };
      await stageAndCommit(this.root, 'state.json', encodeState(next), true);
      return { previousGeneration: state.currentGeneration, currentGeneration: target };
    });
  }

  async gc(): Promise<GcOutcome> {
    return this.withLock(async () => {
      const state = await this.readState();
      const leases = await this.activeLeaseMap();
      const protectedGens = new Set<number>(leases.keys());
      if (state.currentGeneration !== null) protectedGens.add(state.currentGeneration);
      if (state.lastKnownGoodGeneration !== null) protectedGens.add(state.lastKnownGoodGeneration);
      if (state.pinnedGeneration !== null) protectedGens.add(state.pinnedGeneration);

      const genDir = await ensureDirectory(this.generationsDir());
      const removedGenerations: number[] = [];
      const retainedGenerations: number[] = [];
      const protectedShards = new Set<string>();
      const shardDir = await ensureDirectory(this.shardsDir());
      // Check both finite directory inventories before deleting any retained state.
      const generationNames = await directoryNames(genDir, GENERATION_NAME, MAX_GENERATIONS);
      const shardNames = await directoryNames(shardDir, SHARD_NAME, MAX_SHARDS);
      for (const name of generationNames) {
        const match = GENERATION_NAME.exec(name)!;
        const gen = Number(match[1]);
        if (!validGeneration(gen)) return integrity('Invalid stored generation name.');
        if (protectedGens.has(gen)) {
          const genRecord = await this.readGeneration(gen);
          retainedGenerations.push(gen);
          for (const shard of genRecord.catalog.shards) protectedShards.add(this.shardFile(shard));
        } else {
          const stat = await lstat(join(genDir, name), { bigint: true });
          if (!regular(stat)) return integrity('Unsafe generation record entry.');
          removedGenerations.push(gen);
        }
      }

      const removedShards: string[] = [];
      for (const name of shardNames) {
        if (!protectedShards.has(name)) {
          const stat = await lstat(join(shardDir, name), { bigint: true });
          if (!regular(stat)) return integrity('Unsafe shard entry.');
          removedShards.push(name);
        }
      }
      for (const gen of removedGenerations) await unlink(join(genDir, this.generationFile(gen)));
      for (const name of removedShards) await unlink(join(shardDir, name));
      retainedGenerations.sort((a, b) => a - b);
      removedGenerations.sort((a, b) => a - b);
      removedShards.sort((a, b) => a.localeCompare(b, 'en'));
      return { removedGenerations, removedShards, retainedGenerations };
    });
  }

  async openGeneration(requestedGeneration?: number): Promise<GenerationReader> {
    if (requestedGeneration !== undefined && !validGeneration(requestedGeneration)) return invalid('Invalid requested generation.');
    return this.withLock(async () => {
      const initial = await this.readState();
      const generation = requestedGeneration ?? initial.currentGeneration;
      if (generation === null) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'No active metadata generation is installed.');

      const leaseName = `lease-${generation}-${randomUUID()}.json`;
      const leasePath = join(this.leasesDir(), leaseName);
      let index: LocalIndex | undefined;
      let leaseIdentity: BigIntStats | undefined;
      try {
        const existingLeases = await this.activeLeaseMap();
        if ([...existingLeases.values()].reduce((total, count) => total + count, 0) >= MAX_LEASES) {
          throw new WinbinError('RESOURCE_LIMIT', 'Reader lease count limit reached; close readers or inspect stale leases.');
        }
        // GC shares this lock. A regular final leaf is conservative for unlocked status readers.
        const lease = await open(leasePath, 'wx', 0o600);
        try {
          leaseIdentity = await lease.stat({ bigint: true });
          if (!regular(leaseIdentity)) return integrity('Unsafe generation reader lease.');
          await lease.writeFile(`${JSON.stringify({ generation })}\n`);
          await lease.sync();
        } finally { await lease.close(); }
        const writtenLease = await lstat(leasePath, { bigint: true });
        if (!regular(writtenLease) || writtenLease.dev !== leaseIdentity.dev || writtenLease.ino !== leaseIdentity.ino) {
          return integrity('Generation reader lease changed while writing.');
        }
        leaseIdentity = writtenLease;
        const genRecord = await this.readGeneration(generation);
        const shard = genRecord.catalog.shards[0];
        const shardPath = join(this.shardsDir(), this.shardFile(shard));
        let installed = false;
        try {
          await lstat(shardPath, { bigint: true });
          await verifySqliteFile(shardPath, shard);
          installed = true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        if (installed) {
          index = new LocalIndex(shardPath, { readOnly: true });
          validateIndexedPublication(genRecord, index);
          await this.readGeneration(generation);
        }
        const openedIndex = index;
        const installedShards = installed ? [shard.id] : [];
        const missingShards = installed ? [] : [shard.id];
        const snapshotId = installed ? shard.snapshotId : null;
        let closed = false;
        let released = false;
        let closing: Promise<void> | undefined;
        const requireComplete = (): LocalIndex => {
          if (closed) throw new WinbinError('UNSUPPORTED', 'Generation reader has been closed.');
          if (!openedIndex) {
            throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Generation shard is not installed locally.', {
              generation, missingShards, incomplete: true,
            });
          }
          return openedIndex;
        };
        return {
          generation,
          catalog: genRecord.catalog,
          snapshotId,
          installedShards,
          missingShards,
          incomplete: missingShards.length > 0,
          search: query => requireComplete().search(query),
          resolve: query => requireComplete().resolve(query),
          coverage: () => requireComplete().coverage(),
          publicationContext: () => {
            if (closed) throw new WinbinError('UNSUPPORTED', 'Generation reader has been closed.');
            return context(genRecord);
          },
          close: () => {
            if (released) return Promise.resolve();
            if (closing) return closing;
            closing = this.withLock(async () => {
              if (!closed) { openedIndex?.close(); closed = true; }
              const present = await lstat(leasePath, { bigint: true });
              if (!leaseIdentity || !sameIdentity(leaseIdentity, present)) return integrity('Generation reader lease changed; inspect before cleanup.');
              await unlink(leasePath);
              released = true;
            }).finally(() => { closing = undefined; });
            return closing;
          },
        };
      } catch (error) {
        try { index?.close(); }
        finally {
          if (leaseIdentity) {
            const present = await lstat(leasePath, { bigint: true }).catch(() => null);
            if (present && regular(present) && leaseIdentity.dev === present.dev && leaseIdentity.ino === present.ino) await unlink(leasePath);
          }
        }
        throw error;
      }
    });
  }
}
