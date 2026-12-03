import { execFile } from 'node:child_process';
import type { ExecFileOptionsWithBufferEncoding } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { safeRoot } from './acquisition.js';
import { decodeCatalog, requirePublishedCatalog } from './catalog.js';
import { WinbinError } from './errors.js';
import { decodePublicationManifest } from './publication-manifest.js';

// Reviewed TUF-verified bootstrap, 2026-12-02. Never replace from catalog or caller metadata.
export const trustedRootSha256 = '65ca537f6ed8a47fd0e560c421baa1f6c1efb8b25fc200d8c5c02c0e92eb2b9c';
const CLI_VERSION = 'gh version 2.101.0 (2026-09-15)\nhttps://github.com/cli/cli/releases/tag/v2.101.0\n';
const IDENTITY = 'https://github.com/rcreecy/winbin-mcp/.github/workflows/publish-data.yml@refs/heads/main';
const REPOSITORY = 'https://github.com/rcreecy/winbin-mcp';
const ISSUER = 'https://token.actions.githubusercontent.com';
const PREDICATE = 'https://slsa.dev/provenance/v1';
const run = promisify(execFile);

/** Internal test seam only. No transport exposes commands, options or this executor. */
export type ProvenanceExecutor = (command: string, args: readonly string[], options: ExecFileOptionsWithBufferEncoding) => Promise<{ stdout: Buffer }>;
export interface ProvenanceReceipt {
  schemaVersion: 1;
  profile: 'experimental-developer-offline';
  verifier: { name: 'GitHub CLI'; version: '2.101.0' };
  catalogSha256: string;
  trustedRootSha256: string;
  sourceRevision: string;
  verifiedAttestations: number;
  checkedAt: string;
  checks: {
    softwareRootPin: 'matched';
    sigstoreBundle: 'verified-by-gh';
    catalogDigest: 'matched';
    publisherCertificate: 'matched';
    sourceAndSignerRevisions: 'matched';
  };
  productionSyncAuthorized: false;
  limitations: string[];
}
/** Build identity only: cannot satisfy the published-catalog receipt contract used by synchronization. */
export type CatalogBuildReceipt = Omit<ProvenanceReceipt, 'profile'> & { profile: 'experimental-unpublished-build' };
interface ArtifactProof { sha256: string; sourceRevision: string; count: number; checkedAt: string }
export interface PublicationAttestationReceipt {
  schemaVersion: 2;
  profile: 'experimental-publication-envelope-v2';
  manifestSha256: string;
  datasetSha256: string;
  sourceRevision: string;
  trustedRootSha256: string;
  verifiedAttestations: number;
  checkedAt: string;
  productionSyncAuthorized: false;
}

/** Authenticate the entire v2 envelope, not its nested v1 bytes. This alone establishes no rights or release API approval. */
export async function verifyPublicationManifestOffline(manifestBytes: Buffer, bundleBytes: Buffer, rootBytes: Buffer,
  scratchRoot: string, executeTestSeam: ProvenanceExecutor = run): Promise<PublicationAttestationReceipt> {
  bounded(manifestBytes, 64 * 1024, 'Publication manifest');
  const input = Buffer.from(manifestBytes);
  const manifest = decodePublicationManifest(input);
  const proof = await verifyEnvelope(input, bundleBytes, rootBytes, scratchRoot,
    bytes => decodePublicationManifest(bytes).dataset.generator.revision, executeTestSeam);
  return Object.freeze({ schemaVersion: 2, profile: 'experimental-publication-envelope-v2', manifestSha256: proof.sha256,
    datasetSha256: manifest.datasetSha256, sourceRevision: proof.sourceRevision, trustedRootSha256,
    verifiedAttestations: proof.count, checkedAt: proof.checkedAt, productionSyncAuthorized: false });
}

function digest(bytes: Buffer): string { return createHash('sha256').update(bytes).digest('hex'); }
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function integrity(message: string): never { throw new WinbinError('INTEGRITY_FAILURE', message); }
function bounded(bytes: unknown, max: number, description: string): asserts bytes is Buffer {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new WinbinError('INVALID_INPUT', `${description} must be a nonempty Buffer.`);
  if (bytes.length > max) throw new WinbinError('RESOURCE_LIMIT', `${description} exceeds its verification byte limit.`);
}
function processEnvironment(directory: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'PATHEXT', 'SystemDrive']) {
    if (typeof process.env[name] === 'string') env[name] = process.env[name];
  }
  return { ...env, TEMP: directory, TMP: directory, LOCALAPPDATA: join(directory, 'local'), APPDATA: join(directory, 'app'),
    GH_CONFIG_DIR: join(directory, 'config'), GH_CACHE_DIR: join(directory, 'cache'), XDG_CACHE_HOME: join(directory, 'cache'),
    GH_HOST: 'github.com', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_NO_EXTENSION_UPDATE_NOTIFIER: '1', NO_COLOR: '1' };
}
async function execute(executor: ProvenanceExecutor, args: readonly string[], options: ExecFileOptionsWithBufferEncoding): Promise<Buffer> {
  try {
    const result = await executor(process.platform === 'win32' ? 'gh.exe' : 'gh', args, options);
    if (!Buffer.isBuffer(result.stdout)) return integrity('Offline verifier returned an invalid response.');
    if (result.stdout.length > 256 * 1024) throw new WinbinError('RESOURCE_LIMIT', 'Offline verifier output exceeded 256 KiB.');
    return result.stdout;
  } catch (error) {
    if (error instanceof WinbinError) throw error;
    const failure = error as { code?: string; killed?: boolean };
    if (failure.code === 'ENOENT') throw new WinbinError('UNSUPPORTED', 'The pinned GitHub CLI is unavailable.');
    if (failure.killed || failure.code === 'ETIMEDOUT' || failure.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
      throw new WinbinError('RESOURCE_LIMIT', 'Offline verifier exceeded its process limits.');
    }
    return integrity('GitHub CLI rejected offline provenance verification.');
  }
}
function checkResults(bytes: Buffer, catalogHash: string, revision: string, expectedInvocation?: string): number {
  let values: unknown;
  try { values = JSON.parse(bytes.toString('utf8')); }
  catch { return integrity('Offline verifier JSON is malformed.'); }
  if (!Array.isArray(values) || values.length === 0 || values.length > 4) return integrity('Offline verifier returned an invalid attestation count.');
  for (const entry of values) {
    if (!record(entry) || !record(entry.verificationResult) || !record(entry.verificationResult.signature) ||
        !record(entry.verificationResult.signature.certificate) || !record(entry.verificationResult.statement)) {
      return integrity('Offline verifier result lacks verified certificate or statement fields.');
    }
    const certificate = entry.verificationResult.signature.certificate;
    const expected: Record<string, string> = {
      sourceRepositoryIdentifier: '1480954989', sourceRepositoryURI: REPOSITORY,
      subjectAlternativeName: IDENTITY, issuer: ISSUER, sourceRepositoryRef: 'refs/heads/main',
      sourceRepositoryDigest: revision, buildSignerURI: IDENTITY, buildSignerDigest: revision,
      runnerEnvironment: 'github-hosted',
    };
    if (!Object.entries(expected).every(([key, value]) => certificate[key] === value)) {
      return integrity('Offline verifier certificate does not match the pinned publisher policy.');
    }
    if (expectedInvocation !== undefined && certificate.runInvocationURI !== expectedInvocation) {
      return integrity('Offline verifier certificate does not match the selected build run and attempt.');
    }
    const statement = entry.verificationResult.statement;
    if (statement._type !== 'https://in-toto.io/Statement/v1' || statement.predicateType !== PREDICATE ||
        !Array.isArray(statement.subject) || statement.subject.length !== 1 || !record(statement.subject[0]) ||
        !record(statement.subject[0].digest) || Object.keys(statement.subject[0].digest).length !== 1 ||
        statement.subject[0].digest.sha256 !== catalogHash) {
      return integrity('Offline verifier statement does not bind the exact catalog digest and predicate.');
    }
  }
  return values.length;
}

/**
 * Optional developer verifier only; never enables runtime sync, imports, MCP or publication.
 * The installed CLI and reviewed root are trusted local prerequisites. Public bundle contents are untrusted.
 * Unit executor fixtures test output policy, not genuine Sigstore cryptography.
 */
export async function verifyCatalogOffline(catalogBytes: Buffer, bundleBytes: Buffer, rootBytes: Buffer,
  scratchRoot: string, executeTestSeam: ProvenanceExecutor = run): Promise<ProvenanceReceipt> {
  return verifyOffline(catalogBytes, bundleBytes, rootBytes, scratchRoot, 'experimental-developer-offline', executeTestSeam) as Promise<ProvenanceReceipt>;
}

/** Developer prepublication proof only. Never authorizes a draft catalog for synchronization. */
export async function verifyUnpublishedCatalogOffline(catalogBytes: Buffer, bundleBytes: Buffer, rootBytes: Buffer,
  scratchRoot: string, runInvocationURI: string, executeTestSeam: ProvenanceExecutor = run): Promise<CatalogBuildReceipt> {
  if (typeof runInvocationURI !== 'string' || !/^https:\/\/github\.com\/rcreecy\/winbin-mcp\/actions\/runs\/[1-9][0-9]{0,19}\/attempts\/[1-9][0-9]{0,5}$/.test(runInvocationURI)) {
    throw new WinbinError('INVALID_INPUT', 'Invalid expected build run and attempt.');
  }
  return verifyOffline(catalogBytes, bundleBytes, rootBytes, scratchRoot, 'experimental-unpublished-build', executeTestSeam, runInvocationURI) as Promise<CatalogBuildReceipt>;
}

async function verifyOffline(catalogBytes: Buffer, bundleBytes: Buffer, rootBytes: Buffer,
  scratchRoot: string, profile: ProvenanceReceipt['profile'] | CatalogBuildReceipt['profile'],
  executeTestSeam: ProvenanceExecutor, expectedInvocation?: string): Promise<ProvenanceReceipt | CatalogBuildReceipt> {
  const proof = await verifyEnvelope(catalogBytes, bundleBytes, rootBytes, scratchRoot, bytes => {
    const catalog = decodeCatalog(bytes);
    if (profile === 'experimental-developer-offline') requirePublishedCatalog(catalog);
    else if (catalog.publication.state !== 'unpublished') {
      throw new WinbinError('UNSUPPORTED', 'Build-only verification requires an unpublished catalog.');
    }
    return catalog.generator.revision;
  }, executeTestSeam, expectedInvocation);
  return { schemaVersion: 1, profile, verifier: { name: 'GitHub CLI', version: '2.101.0' },
    catalogSha256: proof.sha256, trustedRootSha256, sourceRevision: proof.sourceRevision,
    verifiedAttestations: proof.count, checkedAt: proof.checkedAt,
    checks: { softwareRootPin: 'matched', sigstoreBundle: 'verified-by-gh', catalogDigest: 'matched',
      publisherCertificate: 'matched', sourceAndSignerRevisions: 'matched' }, productionSyncAuthorized: false,
    limitations: ['Developer verification does not authorize production synchronization or publication.',
      ...(profile === 'experimental-unpublished-build' ? ['Unpublished build evidence does not assert a release or authorize catalog activation.'] : []),
      'Offline roots cannot reveal revocations after the reviewed bootstrap.',
      'Release immutability and asset identity require separate GitHub API verification.'] };
}

async function verifyEnvelope(catalogBytes: Buffer, bundleBytes: Buffer, rootBytes: Buffer,
  scratchRoot: string, sourceRevision: (bytes: Buffer) => string, executeTestSeam: ProvenanceExecutor,
  expectedInvocation?: string): Promise<ArtifactProof> {
  bounded(catalogBytes, 64 * 1024, 'Catalog');
  bounded(bundleBytes, 1024 * 1024, 'Attestation bundle');
  bounded(rootBytes, 256 * 1024, 'Trusted root');
  // Snapshot caller-owned buffers before the first await so staged bytes cannot change after validation.
  const catalogInput = Buffer.from(catalogBytes);
  const bundleInput = Buffer.from(bundleBytes);
  const rootInput = Buffer.from(rootBytes);
  const revision = sourceRevision(catalogInput);
  if (digest(rootInput) !== trustedRootSha256) return integrity('Trusted root does not match the reviewed software pin.');
  if (typeof scratchRoot !== 'string' || scratchRoot.length === 0 || scratchRoot.length > 4096 || typeof executeTestSeam !== 'function') {
    throw new WinbinError('INVALID_INPUT', 'Invalid developer verifier configuration.');
  }
  let parent: string;
  try { parent = await safeRoot(scratchRoot); }
  catch (error) {
    if (error instanceof WinbinError) throw error;
    throw new WinbinError('INTERNAL', 'Offline verifier scratch root is unavailable.');
  }
  let temporary: string;
  let created;
  try { temporary = await mkdtemp(join(parent, 'provenance-')); created = await lstat(temporary); }
  catch { throw new WinbinError('INTERNAL', 'Cannot create an isolated verifier directory; inspect local temporary state.'); }
  let receipt: ArtifactProof | undefined;
  let failure: WinbinError | undefined;
  let cleanupFailure = false;
  try {
    for (const part of ['config', 'cache', 'local', 'app']) await mkdir(join(temporary, part), { mode: 0o700 });
    const artifact = join(temporary, 'catalog.json');
    const bundle = join(temporary, 'bundle.jsonl');
    const roots = join(temporary, 'trusted-root.jsonl');
    await writeFile(artifact, catalogInput, { flag: 'wx', mode: 0o600 });
    await writeFile(bundle, bundleInput, { flag: 'wx', mode: 0o600 });
    await writeFile(roots, rootInput, { flag: 'wx', mode: 0o600 });
    const options: ExecFileOptionsWithBufferEncoding = { cwd: temporary, env: processEnvironment(temporary),
      windowsHide: true, timeout: 8000, maxBuffer: 256 * 1024, encoding: 'buffer' };
    const version = await execute(executeTestSeam, ['--version'], options);
    if (version.toString('utf8').replaceAll('\r\n', '\n') !== CLI_VERSION) {
      throw new WinbinError('UNSUPPORTED', 'GitHub CLI version does not match the reviewed 2.101.0 verifier.');
    }
    const output = await execute(executeTestSeam, ['attestation', 'verify', artifact,
      '--hostname', 'github.com', '--repo', 'rcreecy/winbin-mcp', '--bundle', bundle, '--custom-trusted-root', roots,
      '--cert-identity', IDENTITY, '--cert-oidc-issuer', ISSUER, '--source-ref', 'refs/heads/main',
      '--source-digest', revision, '--signer-digest', revision,
      '--predicate-type', PREDICATE, '--digest-alg', 'sha256', '--deny-self-hosted-runners', '--format', 'json'], options);
    const catalogHash = digest(catalogInput);
    const verifiedAttestations = checkResults(output, catalogHash, revision, expectedInvocation);
    receipt = { sha256: catalogHash, sourceRevision: revision, count: verifiedAttestations, checkedAt: new Date().toISOString() };
  } catch (error) {
    failure = error instanceof WinbinError ? error : new WinbinError('INTERNAL', 'Offline provenance verification failed.');
  } finally {
    try {
      const target = resolve(temporary);
      const current = await lstat(target);
      if (dirname(target) !== resolve(parent) || !basename(target).startsWith('provenance-') ||
          current.isSymbolicLink() || !current.isDirectory() || current.ino !== created.ino || current.dev !== created.dev) {
        cleanupFailure = true;
      } else await rm(target, { recursive: true });
    } catch { cleanupFailure = true; }
  }
  if (failure) {
    if (cleanupFailure) throw new WinbinError(failure.code, `${failure.message} Temporary state requires manual inspection.`);
    throw failure;
  }
  if (cleanupFailure) return integrity('Offline verifier temporary state requires manual inspection.');
  return receipt!;
}
