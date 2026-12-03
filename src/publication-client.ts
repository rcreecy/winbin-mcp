import { createHash } from 'node:crypto';
import { lstat, mkdtemp, open, opendir, realpath, rm, unlink, writeFile } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import type { BigIntStats } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { safeRoot } from './acquisition.js';
import { attestationBundleUrl, decodeSnappyBundle, downloadAttestationBundle } from './attestation-source.js';
import { WinbinError } from './errors.js';
import { LocalIndex } from './index.js';
import type { SearchQuery } from './index.js';
import { readRegularFile } from './preview-files.js';
import { trustedRootSha256, verifyPublicationManifestOffline } from './provenance.js';
import type { ProvenanceExecutor, PublicationAttestationReceipt } from './provenance.js';
import { decodePublicationManifest, validatePublicationCandidate } from './publication-manifest.js';
import type { PublicationManifest, RightsReview } from './publication-manifest.js';
import { releaseRead } from './release-http.js';
import { validatePublicationRelease } from './release-policy.js';
import { GenerationStore } from './sync.js';
import type { SyncOptions, SyncOutcome } from './sync.js';

const BASE = '/repos/rcreecy/winbin-mcp';
const PREFIX = 'publication-';
let activeSessions = 0;
function digest(bytes: Buffer): string { return createHash('sha256').update(bytes).digest('hex'); }
function record(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function integrity(message: string): never { throw new WinbinError('INTEGRITY_FAILURE', message); }
function safe(error: unknown): WinbinError { return error instanceof WinbinError ? error : new WinbinError('INTERNAL', 'Publication client failed safely.'); }
function id(value: unknown): string {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value)) return value;
  return integrity('Invalid publication asset identity.');
}

/** Trusted internal test seam only. No CLI/MCP transport accepts these callbacks. */
export interface PublicationClientTestSeam {
  read?: typeof releaseRead;
  bundle?: typeof downloadAttestationBundle;
  execute?: ProvenanceExecutor;
}
export interface PublicationReader {
  search(query?: SearchQuery): ReturnType<LocalIndex['search']>;
  resolve(query?: SearchQuery): ReturnType<LocalIndex['resolve']>;
  coverage(): ReturnType<LocalIndex['coverage']>;
  context(): { manifest: PublicationManifest; receipt: PublicationAttestationReceipt; reviewEvidence: 'authenticated-publisher-assertion' };
  document(file: string): Buffer;
  close(): Promise<void>;
}
interface Session { parent: string; path: string; identity: BigIntStats }
async function checkSession(session: Session): Promise<string> {
  const target = resolve(session.path);
  const current = await lstat(target, { bigint: true });
  if (dirname(target) !== session.parent || !basename(target).startsWith(PREFIX) || !current.isDirectory() ||
      current.isSymbolicLink() || current.ino <= 0n || current.dev !== session.identity.dev || current.ino !== session.identity.ino ||
      await realpath(target) !== target) return integrity('Publication temporary directory changed; inspect before cleanup.');
  return target;
}
async function removeSession(session: Session): Promise<void> {
  await rm(await checkSession(session), { recursive: true });
}

function configureClient(rootBytes: Buffer, scratchRoot: string, seam: PublicationClientTestSeam) {
  if (!Buffer.isBuffer(rootBytes) || rootBytes.length === 0 || typeof scratchRoot !== 'string' ||
      scratchRoot.length === 0 || scratchRoot.length > 4096 || scratchRoot.includes('\0') || !record(seam as unknown) ||
      Object.keys(seam).some(key => !['read', 'bundle', 'execute'].includes(key)) ||
      Object.values(seam).some(value => typeof value !== 'function')) throw new WinbinError('INVALID_INPUT', 'Invalid publication client configuration.');
  if (rootBytes.length > 256 * 1024) throw new WinbinError('RESOURCE_LIMIT', 'Publication root exceeds 256 KiB.');
  const roots = Buffer.from(rootBytes);
  if (digest(roots) !== trustedRootSha256) return integrity('Publication root differs from the software pin.');
  if (activeSessions >= 2) throw new WinbinError('RESOURCE_LIMIT', 'Publication reader limit reached; close an existing reader.');
  activeSessions++;
  let released = false;
  const release = () => { if (!released) { activeSessions--; released = true; } };
  return { roots, release, read: seam.read ?? releaseRead, fetchBundle: seam.bundle ?? downloadAttestationBundle, execute: seam.execute };
}

async function fetchVerifiedPublication(configuration: ReturnType<typeof configureClient>, scratchRoot: string) {
  const { roots, read, fetchBundle, execute } = configuration;
  async function bytes(path: string, maximum: number): Promise<Buffer> {
    const result = await read(path, maximum);
    const { status, bytes: input } = result;
    if (status !== 200 || !Buffer.isBuffer(input)) return integrity('Publication source returned an invalid response.');
    if (input.length > maximum) throw new WinbinError('RESOURCE_LIMIT', 'Publication response exceeds its byte limit.');
    if (input.length === 0) return integrity('Publication response is empty.');
    return Buffer.from(input);
  }
  async function json(path: string): Promise<unknown> {
    const input = await bytes(path, 128 * 1024);
    try { return JSON.parse(input.toString('utf8')); } catch { return integrity('Publication API JSON is malformed.'); }
  }
  const repository = await json(BASE);
  if (!record(repository) || repository.id !== 1480954989 || repository.private !== false ||
      repository.default_branch !== 'main') return integrity('Publication repository identity differs from policy.');
  const releaseMetadata = await json(`${BASE}/releases/tags/data-1`);
  if (!record(releaseMetadata) || releaseMetadata.draft !== false || releaseMetadata.prerelease !== false ||
      releaseMetadata.immutable !== true || !Array.isArray(releaseMetadata.assets)) return integrity('Publication release is not an immutable final release.');
  if (releaseMetadata.assets.length > 8) throw new WinbinError('RESOURCE_LIMIT', 'Publication asset inventory exceeds eight entries.');
  const catalogs = releaseMetadata.assets.filter((asset: unknown) => record(asset) && asset.name === 'catalog.json');
  if (catalogs.length !== 1 || !record(catalogs[0])) return integrity('Publication requires one catalog asset.');
  const catalogAssetId = id(catalogs[0].id);
  const manifestBytes = await bytes(`${BASE}/releases/assets/${catalogAssetId}`, 64 * 1024);
  const parsed = decodePublicationManifest(manifestBytes);
  if (parsed.dataset.generation !== 1) throw new WinbinError('UNSUPPORTED', 'Only data-1 is supported by this bounded publication client.');
  const selected = validatePublicationRelease(releaseMetadata, parsed, manifestBytes);
  const tag = await json(`${BASE}/git/ref/tags/data-1`);
  if (!record(tag) || tag.ref !== 'refs/tags/data-1' || !record(tag.object) || tag.object.type !== 'commit' ||
      tag.object.sha !== parsed.dataset.generator.revision) return integrity('Publication tag does not bind the exact source commit.');
  const manifestHash = digest(manifestBytes);
  const attestations = await json(`${BASE}/attestations/sha256:${manifestHash}?per_page=4`);
  if (!record(attestations) || !Array.isArray(attestations.attestations) || attestations.attestations.length === 0) {
    return integrity('Publication has no attestation bundle.');
  }
  if (attestations.attestations.length > 4) throw new WinbinError('RESOURCE_LIMIT', 'Publication has more than four attestations.');
  const lines: string[] = []; let bundleSize = 0;
  for (const item of attestations.attestations as unknown[]) {
    if (!record(item) || item.repository_id !== 1480954989 || typeof item.bundle_url !== 'string') return integrity('Invalid publication attestation location.');
    attestationBundleUrl(item.bundle_url);
    const compressed = await fetchBundle(item.bundle_url);
    if (!Buffer.isBuffer(compressed)) return integrity('Invalid publication bundle bytes.');
    if (compressed.length > 1024 * 1024) throw new WinbinError('RESOURCE_LIMIT', 'Compressed publication bundle exceeds 1 MiB.');
    const expanded = decodeSnappyBundle(Buffer.from(compressed), 1024 * 1024 - bundleSize);
    let bundle: unknown;
    try { bundle = JSON.parse(expanded.toString('utf8')); } catch { return integrity('Publication bundle JSON is malformed.'); }
    if (!record(bundle)) return integrity('Invalid publication bundle JSON.');
    const line = JSON.stringify(bundle); bundleSize += Buffer.byteLength(line) + 1;
    if (bundleSize >= 1024 * 1024) throw new WinbinError('RESOURCE_LIMIT', 'Publication bundle set exceeds 1 MiB.');
    lines.push(line);
  }
  const bundleBytes = Buffer.from(lines.join('\n') + '\n');
  const receipt = await verifyPublicationManifestOffline(manifestBytes, bundleBytes, roots,
    join(scratchRoot, 'verification'), execute);
  if (receipt.manifestSha256 !== manifestHash || receipt.datasetSha256 !== parsed.datasetSha256) return integrity('Publication receipt differs from the exact envelope.');
  // Review digests become publisher assertions only after cryptographic envelope authentication.
  const documents = new Map<string, Buffer>();
  for (const descriptor of parsed.documents) {
    const assetId = selected.documentAssetIds.get(descriptor.file);
    if (!assetId) return integrity('Missing publication document asset identity.');
    documents.set(descriptor.file, await bytes(`${BASE}/releases/assets/${assetId}`, descriptor.size));
  }
  const reviewHash = parsed.documents[4]!.sha256;
  const manifest = validatePublicationCandidate(manifestBytes, documents, reviewHash, new Date().toISOString());
  const shard = manifest.dataset.shards[0];
  return { manifest, manifestBytes, bundleBytes, receipt, documents,
    fetchShard: () => bytes(`${BASE}/releases/assets/${selected.shardAssetId}`, shard.compressed.size) };
}

/** Explicit bounded developer operation. Never configured or called automatically by Core/MCP. */
export async function syncPublishedMetadata(store: GenerationStore, rootBytes: Buffer, scratchRoot: string,
  options: Pick<SyncOptions, 'force' | 'prefetchShards'> = {}, seam: PublicationClientTestSeam = {}): Promise<SyncOutcome> {
  if (!(store instanceof GenerationStore) || !record(options) ||
      Object.keys(options).some(key => !['force', 'prefetchShards'].includes(key)) ||
      (Object.hasOwn(options, 'force') && typeof options.force !== 'boolean') ||
      (Object.hasOwn(options, 'prefetchShards') && (!Array.isArray(options.prefetchShards) || options.prefetchShards.length > 16))) {
    throw new WinbinError('INVALID_INPUT', 'Invalid native publication synchronization options.');
  }
  const configured: SyncOptions = { ...options,
    ...(options.prefetchShards ? { prefetchShards: [...options.prefetchShards] } : {}) };
  const configuration = configureClient(rootBytes, scratchRoot, seam);
  let verified: Awaited<ReturnType<typeof fetchVerifiedPublication>> | undefined;
  try {
    return await store.syncPublication({
      fetchPublication: async () => {
        verified = await fetchVerifiedPublication(configuration, scratchRoot);
        return { notModified: false, manifestBytes: Buffer.from(verified.manifestBytes), bundleBytes: Buffer.from(verified.bundleBytes),
          documents: new Map([...verified.documents].map(([file, bytes]) => [file, Buffer.from(bytes)])) };
      },
      fetchShard: async shard => {
        if (!verified || JSON.stringify(shard) !== JSON.stringify(verified.manifest.dataset.shards[0])) {
          return integrity('Publication shard request differs from the authenticated release binding.');
        }
        const bytes = await verified.fetchShard();
        validatePublicationCandidate(verified.manifestBytes, verified.documents, verified.manifest.documents[4]!.sha256, new Date().toISOString());
        return bytes;
      },
    }, async (manifestBytes, bundleBytes) => {
      // Reuse only the pinned verifier result established by this operation's private native fetch.
      if (!verified || !manifestBytes.equals(verified.manifestBytes) || !bundleBytes.equals(verified.bundleBytes)) {
        return integrity('Publication admission differs from the exact verified envelope and bundle.');
      }
      return structuredClone(verified.receipt);
    }, configured);
  } finally { configuration.release(); }
}

/** First-generation read-only developer client. Never activates or persists a GenerationStore generation. */
export async function openPublishedMetadata(rootBytes: Buffer, scratchRoot: string,
  seam: PublicationClientTestSeam = {}): Promise<PublicationReader> {
  const configuration = configureClient(rootBytes, scratchRoot, seam);
  const { release } = configuration;
  let session: Session | undefined;
  let unclaimedSession = false;
  let index: LocalIndex | undefined;
  try {
    const publication = await fetchVerifiedPublication(configuration, scratchRoot);
    const { manifest, manifestBytes, receipt, documents } = publication;
    const reviewHash = manifest.documents[4]!.sha256;
    const shard = manifest.dataset.shards[0];
    const compressed = await publication.fetchShard();
    if (compressed.length !== shard.compressed.size || digest(compressed) !== shard.compressed.sha256) return integrity('Publication compressed shard differs from the authenticated catalog.');
    let expanded: Buffer;
    try { expanded = gunzipSync(compressed, { maxOutputLength: 8 * 1024 * 1024 }); }
    catch { return integrity('Publication gzip failed bounded validation.'); }
    if (expanded.length !== shard.uncompressed.size || digest(expanded) !== shard.uncompressed.sha256) return integrity('Publication expanded shard differs from the authenticated catalog.');
    validatePublicationCandidate(manifestBytes, documents, reviewHash, new Date().toISOString());
    const parent = await safeRoot(join(scratchRoot, 'sessions'));
    const parentIdentity = await lstat(parent, { bigint: true });
    const checkParent = async () => {
      const current = await lstat(parent, { bigint: true });
      if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== parentIdentity.dev ||
          current.ino !== parentIdentity.ino || await realpath(parent) !== parent) return integrity('Publication session parent changed.');
    };
    const lockPath = join(parent, '.session.lock');
    let lock: FileHandle;
    try { lock = await open(lockPath, 'wx', 0o600); }
    catch { throw new WinbinError('RESOURCE_LIMIT', 'Publication session admission is busy; inspect stale locks before retrying.'); }
    let lockIdentity: BigIntStats | undefined;
    let admissionFailure: WinbinError | undefined;
    let lockCleanupFailure = false;
    try {
      lockIdentity = await lock.stat({ bigint: true });
      if (!lockIdentity.isFile() || lockIdentity.nlink !== 1n || lockIdentity.ino <= 0n) return integrity('Unsafe publication session lock.');
      await checkParent();
      let count = 0;
      for await (const entry of await opendir(parent)) {
        if (entry.name === '.session.lock') continue;
        if (++count >= 8) throw new WinbinError('RESOURCE_LIMIT', 'Publication temporary directory limit reached; inspect retained sessions.');
        if (!/^publication-[A-Za-z0-9_-]+$/.test(entry.name)) return integrity('Unexpected publication temporary entry; inspect retained state.');
        let stat: BigIntStats;
        try { stat = await lstat(join(parent, entry.name), { bigint: true }); }
        catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue; throw error; }
        if (!stat.isDirectory() || stat.isSymbolicLink()) return integrity('Unsafe retained publication temporary entry.');
      }
      await checkParent();
      const path = await mkdtemp(join(parent, PREFIX));
      unclaimedSession = true;
      session = { parent, path, identity: await lstat(path, { bigint: true }) };
      unclaimedSession = false;
      await checkSession(session);
    } catch (error) { admissionFailure = safe(error); }
    finally {
      try { await lock.close(); } catch { lockCleanupFailure = true; }
      try {
        await checkParent();
        const current = await lstat(lockPath, { bigint: true });
        if (!lockIdentity || !current.isFile() || current.isSymbolicLink() || current.nlink !== 1n ||
            current.dev !== lockIdentity.dev || current.ino !== lockIdentity.ino) lockCleanupFailure = true;
        else await unlink(lockPath);
      } catch { lockCleanupFailure = true; }
    }
    if (admissionFailure) {
      if (lockCleanupFailure) throw new WinbinError(admissionFailure.code, `${admissionFailure.message} Admission cleanup requires manual inspection.`);
      throw admissionFailure;
    }
    if (lockCleanupFailure || !session) return integrity('Publication admission cleanup requires manual inspection.');
    const sqlite = join(session.path, 'metadata.sqlite');
    await writeFile(sqlite, expanded, { flag: 'wx', mode: 0o600 });
    await checkSession(session);
    if (!(await readRegularFile(sqlite, 8 * 1024 * 1024)).equals(expanded)) return integrity('Publication staged bytes changed.');
    await checkSession(session);
    index = new LocalIndex(sqlite, { readOnly: true });
    const status = index.status();
    if (status.snapshotId !== shard.snapshotId || status.observationCount !== 1 || status.artifactCount !== 1 || status.provisionalCount !== 0) {
      return integrity('Publication SQLite does not match its declared single-observation snapshot.');
    }
    const observation = index.search({ limit: 2 }).candidates[0]?.observations[0];
    const review = JSON.parse(documents.get('rights-review.json')!.toString('utf8')) as RightsReview;
    if (!observation || review.fields.some(field => field.sourceId !== observation.sourceId || field.recordId !== observation.recordId)) {
      return integrity('Publication field review does not cover the actual indexed source and record.');
    }
    const opened = index; const owned = session;
    let closed = false; let cleaned = false; let closing: Promise<void> | undefined;
    const requireOpen = () => { if (closed) throw new WinbinError('UNSUPPORTED', 'Publication reader is closed.'); return opened; };
    return {
      search: query => requireOpen().search(query), resolve: query => requireOpen().resolve(query), coverage: () => requireOpen().coverage(),
      context: () => { requireOpen(); return { manifest: structuredClone(manifest), receipt: structuredClone(receipt), reviewEvidence: 'authenticated-publisher-assertion' }; },
      document: file => { requireOpen(); const value = documents.get(file); if (!value) throw new WinbinError('INVALID_INPUT', 'Unknown publication document.'); return Buffer.from(value); },
      close: () => {
        if (cleaned) return Promise.resolve();
        if (closing) return closing;
        closing = (async () => {
          try {
            if (!closed) { opened.close(); closed = true; }
            await removeSession(owned); cleaned = true;
          } catch { throw new WinbinError('INTEGRITY_FAILURE', 'Publication cleanup requires manual inspection.'); }
          finally { if (closed) release(); }
        })().finally(() => { closing = undefined; });
        return closing;
      },
    };
  } catch (error) {
    const failure = safe(error); let cleanupFailure = unclaimedSession;
    try { index?.close(); } catch { cleanupFailure = true; }
    if (session) { try { await removeSession(session); } catch { cleanupFailure = true; } }
    release();
    if (cleanupFailure) throw new WinbinError(failure.code, `${failure.message} Temporary state requires manual inspection.`);
    throw failure;
  }
}
