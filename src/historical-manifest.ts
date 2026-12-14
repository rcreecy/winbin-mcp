import { createHash } from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import { constants, closeSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { WinbinError } from './errors.js';
import { assertHistoricalDrivePath } from './retained-evidence-file.js';
import { parseHistoricalInventory } from './historical-inventory.js';
import { validateHistoricalPackageDescriptor } from './historical-package.js';
import type { HistoricalPackageDescriptor } from './historical-package.js';
import type { HistoricalStructuralResult } from './historical-package.js';
import type { HistoricalStructuralContext } from './historical-ledger.js';
import type { HistoricalInventory } from './historical-inventory.js';

const MAX_MANIFEST_BYTES = 64 * 1024;
const SHA256 = /^[a-f0-9]{64}$/;
const PACKAGE_FILE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}\.cab$/i;

export type HistoricalPrerequisiteStatus = 'none' | 'declared' | 'unresolved';
export interface HistoricalContainerProvenance {
  outerSha256: string;
  outerSize: number;
  outerSourceUrl: string;
  outerEvidenceSha256: string;
  memberName: string;
  memberBytes: number;
  memberSha256: string;
}
interface HistoricalPackageManifestBase {
  packageFile: string;
  descriptor: HistoricalPackageDescriptor;
  context: {
    sourceEvidenceSha256: string;
    observedAt: string;
    product: string;
    branch: string;
    architecture: string;
    build: string | null;
    kb: string | null;
  };
  prerequisites: {
    status: HistoricalPrerequisiteStatus;
    evidenceSha256: string | null;
    ids: string[];
  };
}
export interface HistoricalPackageManifestV1 extends HistoricalPackageManifestBase { schemaVersion: 1; }
export interface HistoricalPackageManifestV2 extends HistoricalPackageManifestBase { schemaVersion: 2; container: HistoricalContainerProvenance; }
export type HistoricalPackageManifest = HistoricalPackageManifestV1 | HistoricalPackageManifestV2;

export interface HistoricalManifestSelection {
  updateId: string;
  revision: number | null;
  fileId: string;
  filename: string;
  product: string;
  branch: string;
  architecture: string;
  build: string | null;
  kb: string | null;
  prerequisites: HistoricalPackageManifest['prerequisites'];
}

type HistoricalInventoryPackageFile = NonNullable<HistoricalInventory['updates'][number]['packageFiles']>[number];

function invalid(message = 'Invalid historical package manifest.'): never {
  throw new WinbinError('INVALID_INPUT', message);
}
function unsupported(message: string): never { throw new WinbinError('UNSUPPORTED', message); }
function text(value: unknown): value is string { return typeof value === 'string' && value.length >= 1 && value.length <= 512 && !value.includes('\0'); }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
}
function exact(value: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))) return invalid();
}
function nullableText(value: unknown): string | null {
  if (value === null) return null;
  if (!text(value)) return invalid();
  return value;
}
function observedAt(value: unknown): string {
  if (typeof value !== 'string') return invalid('Invalid historical manifest observation time.');
  try { if (new Date(value).toISOString() !== value) return invalid('Invalid historical manifest observation time.'); }
  catch { return invalid('Invalid historical manifest observation time.'); }
  return value;
}
function outerSourceUrl(value: unknown): string {
  if (typeof value !== 'string') return invalid('Invalid nested container source URL.');
  let url: URL;
  try { url = new URL(value); } catch { return invalid('Invalid nested container source URL.'); }
  if (url.protocol !== 'https:' || url.hostname !== 'catalog.sf.dl.delivery.mp.microsoft.com' || url.port || url.username || url.password || url.search || url.hash ||
      !/^\/filestreamingservice\/files\/[a-f0-9-]+\/public\/[A-Za-z0-9_.-]+\.(?:msu|wim)$/i.test(url.pathname)) {
    return invalid('Unsupported nested container source URL.');
  }
  return url.href;
}

/**
 * Validate the operator-to-worker envelope for a complete, locally retained CAB.
 * This validates declarations and binds them to the existing descriptor/context
 * contracts; it does not authenticate the upstream source or read the payload.
 */
export function validateHistoricalPackageManifest(input: unknown): HistoricalPackageManifest {
  const root = record(input);
  const version = root.schemaVersion;
  if (version !== 1 && version !== 2) return invalid('Unsupported historical package manifest schema.');
  exact(root, version === 1 ? ['schemaVersion', 'packageFile', 'descriptor', 'context', 'prerequisites'] : ['schemaVersion', 'packageFile', 'descriptor', 'context', 'prerequisites', 'container']);
  if (typeof root.packageFile !== 'string' || !PACKAGE_FILE.test(root.packageFile)) {
    return invalid('Invalid historical package manifest schema or CAB filename.');
  }
  const descriptor = validateHistoricalPackageDescriptor(root.descriptor, { allowNestedContainer: version === 2 });
  const context = record(root.context);
  exact(context, ['sourceEvidenceSha256', 'observedAt', 'product', 'branch', 'architecture', 'build', 'kb']);
  if (typeof context.sourceEvidenceSha256 !== 'string' || !SHA256.test(context.sourceEvidenceSha256) ||
      !text(context.product) || !text(context.branch) || !text(context.architecture)) return invalid();
  const prerequisites = record(root.prerequisites);
  exact(prerequisites, ['status', 'evidenceSha256', 'ids']);
  if (!['none', 'declared', 'unresolved'].includes(prerequisites.status as string) || !Array.isArray(prerequisites.ids) || prerequisites.ids.length > 32 ||
      !prerequisites.ids.every(id => text(id))) return invalid();
  const status = prerequisites.status as HistoricalPrerequisiteStatus;
  const evidenceSha256 = prerequisites.evidenceSha256;
  if (status === 'unresolved') {
    if (evidenceSha256 !== null || prerequisites.ids.length !== 0) return invalid('Unresolved prerequisite status cannot carry asserted dependencies.');
  } else {
    if (typeof evidenceSha256 !== 'string' || !SHA256.test(evidenceSha256)) return invalid('A sourced prerequisite assertion is required.');
    if (status === 'none' && prerequisites.ids.length !== 0) return invalid('A none prerequisite assertion cannot list dependencies.');
    if (status === 'declared' && prerequisites.ids.length === 0) return invalid('A declared prerequisite assertion must list dependencies.');
  }
  const base = {
    packageFile: root.packageFile,
    descriptor,
    context: {
      sourceEvidenceSha256: context.sourceEvidenceSha256,
      observedAt: observedAt(context.observedAt),
      product: context.product,
      branch: context.branch,
      architecture: context.architecture,
      build: nullableText(context.build),
      kb: nullableText(context.kb),
    },
    prerequisites: { status, evidenceSha256, ids: [...prerequisites.ids] as string[] },
  };
  if (version === 1) return { schemaVersion: 1, ...base };
  const container = record(root.container);
  exact(container, ['outerSha256', 'outerSize', 'outerSourceUrl', 'outerEvidenceSha256', 'memberName', 'memberBytes', 'memberSha256']);
  if (typeof container.outerSha256 !== 'string' || typeof container.outerSize !== 'number' || typeof container.outerEvidenceSha256 !== 'string' ||
      typeof container.memberName !== 'string' || typeof container.memberBytes !== 'number' || typeof container.memberSha256 !== 'string') return invalid('Invalid nested container provenance.');
  const outer = {
    outerSha256: container.outerSha256, outerSize: container.outerSize, outerSourceUrl: outerSourceUrl(container.outerSourceUrl),
    outerEvidenceSha256: container.outerEvidenceSha256, memberName: container.memberName, memberBytes: container.memberBytes, memberSha256: container.memberSha256,
  };
  if (!SHA256.test(outer.outerSha256) || !Number.isSafeInteger(outer.outerSize) || outer.outerSize < 1 || outer.outerSize > 2 * 1024 * 1024 * 1024 ||
      !SHA256.test(outer.outerEvidenceSha256) || typeof outer.memberName !== 'string' || !PACKAGE_FILE.test(outer.memberName) ||
      outer.memberName !== root.packageFile || !Number.isSafeInteger(outer.memberBytes) || outer.memberBytes !== descriptor.size ||
      !SHA256.test(outer.memberSha256) || outer.memberSha256 !== descriptor.sha256) return invalid('Nested container provenance does not bind the extracted CAB.');
  return { schemaVersion: 2, ...base, container: outer };
}

/** B0/B1 processing requires a complete prerequisite assertion; unresolved candidates remain explicit and blocked. */
export function requireProcessableHistoricalPackageManifest(input: unknown): HistoricalPackageManifest {
  const manifest = validateHistoricalPackageManifest(input);
  if (manifest.prerequisites.status === 'unresolved') unsupported('Historical package prerequisite closure is unresolved.');
  return manifest;
}

/**
 * Resolve one exact Microsoft file assertion into the bounded worker manifest.
 * The inventory remains declarative: only a SHA-256 raw-package assertion with
 * a concrete locator and byte count can become a processable package identity.
 */
export function buildHistoricalPackageManifestFromInventory(input: unknown, selection: HistoricalManifestSelection): HistoricalPackageManifest {
  const inventory = parseHistoricalInventory(input);
  if (!selection || typeof selection !== 'object' || !text(selection.updateId) ||
      (selection.revision !== null && (!Number.isSafeInteger(selection.revision) || selection.revision < 0)) ||
      !text(selection.fileId) || !text(selection.filename) || !text(selection.product) || !text(selection.branch) ||
      !text(selection.architecture) || (selection.build !== null && !text(selection.build)) ||
      (selection.kb !== null && !/^KB[0-9]{4,10}$/.test(selection.kb))) return invalid('Invalid historical manifest selection.');
  const updates = inventory.updates.filter(update => update.updateId === selection.updateId && update.revision === selection.revision);
  if (updates.length === 0) throw new WinbinError('NO_MATCH', 'The requested update identity is absent from the historical inventory.');
  if (updates.length !== 1) throw new WinbinError('AMBIGUOUS', 'The requested update identity has conflicting inventory assertions.');
  const update = updates[0]!;
  if (update.packageFiles === null) throw new WinbinError('INCOMPLETE_IDENTITY', 'The requested update has no package-file assertions.');
  const files = update.packageFiles.filter(file => file.id === selection.fileId && file.filename === selection.filename);
  if (files.length === 0) throw new WinbinError('NO_MATCH', 'The requested package-file assertion is absent from the historical inventory.');
  if (files.length !== 1) throw new WinbinError('AMBIGUOUS', 'The requested package-file assertion is duplicated.');
  const file: HistoricalInventoryPackageFile = files[0]!;
  const evidence = inventory.evidence.find(entry => entry.id === update.evidenceId);
  if (!evidence) throw new WinbinError('INTEGRITY_FAILURE', 'The package-file assertion has no bound source evidence.');
  if (!update.products.includes(selection.product) || update.architecture !== selection.architecture ||
      (selection.kb !== null && !update.kbs.includes(selection.kb))) {
    throw new WinbinError('INTEGRITY_FAILURE', 'The package-file assertion does not bind to the requested product, architecture or KB context.');
  }
  const releaseCandidates = inventory.releases.filter(release =>
    release.product === selection.product && update.kbs.includes(release.kb) &&
    (selection.kb === null || release.kb === selection.kb));
  const releaseContexts = new Map(releaseCandidates.map(release => [`${release.branch}\u0000${release.build}`, release]));
  if (releaseContexts.size === 0) {
    throw new WinbinError('INTEGRITY_FAILURE', 'The package-file assertion has no bound branch/build release context.');
  }
  if (releaseContexts.size !== 1) {
    throw new WinbinError('AMBIGUOUS', 'The package-file assertion has conflicting branch/build release contexts.');
  }
  const release = [...releaseContexts.values()][0]!;
  if (selection.branch !== release.branch || (selection.build !== null && selection.build !== release.build)) {
    throw new WinbinError('INTEGRITY_FAILURE', 'The requested branch/build context is not bound to the package-file assertion.');
  }
  if (file.url === null || file.bytes === null || file.digest === null) {
    throw new WinbinError('INCOMPLETE_IDENTITY', 'The package-file assertion lacks a locator, byte count or expected digest.');
  }
  if (file.digest.algorithm !== 'sha256' || file.digest.semantics !== 'raw-package') {
    throw new WinbinError('UNSUPPORTED', 'A processable package manifest requires an expected raw-package SHA-256 assertion.');
  }
  const manifest: HistoricalPackageManifest = {
    schemaVersion: 1,
    packageFile: file.filename,
    descriptor: { schemaVersion: 1, packageId: null, updateId: update.updateId, revision: update.revision === null ? null : String(update.revision), sourceUrl: file.url, sha256: file.digest.value, size: file.bytes },
    context: { sourceEvidenceSha256: evidence.sha256, observedAt: evidence.retrievedAt, product: selection.product, branch: release.branch, architecture: selection.architecture, build: release.build, kb: selection.kb },
    prerequisites: selection.prerequisites,
  };
  return validateHistoricalPackageManifest(manifest);
}

/** B0 must reject a structurally valid but empty CAB before opening its durable reduction. */
export function assertB0StructuralResultBounds(result: HistoricalStructuralResult): void {
  if (result.inventory.eligibleMembers < 1 || result.inventory.coverage !== 'partial') {
    throw new WinbinError('INTEGRITY_FAILURE', 'Structural worker result has no eligible members within the fixed B0 coverage bound.');
  }
}

export function historicalManifestContext(manifest: HistoricalPackageManifest, extractorSha256: string, configurationSha256: string): HistoricalStructuralContext {
  if (!SHA256.test(extractorSha256) || !SHA256.test(configurationSha256)) return invalid('Invalid derived historical implementation identity.');
  return {
    packageSha256: manifest.descriptor.sha256,
    packageSize: manifest.descriptor.size,
    upstreamPackageId: manifest.descriptor.packageId,
    updateId: manifest.descriptor.updateId,
    upstreamRevision: manifest.descriptor.revision,
    sourceUrl: manifest.descriptor.sourceUrl,
    sourceEvidenceSha256: manifest.context.sourceEvidenceSha256,
    product: manifest.context.product,
    branch: manifest.context.branch,
    architecture: manifest.context.architecture,
    build: manifest.context.build,
    kb: manifest.context.kb,
    container: manifest.schemaVersion === 2 ? manifest.container : null,
    extractorSha256,
    configurationSha256,
  };
}

/** Read one create-new, bounded manifest file without following a redirected leaf. */
export function readHistoricalPackageManifest(path: string, expectedSha256?: string): HistoricalPackageManifest {
  return requireProcessableHistoricalPackageManifest(readHistoricalManifestData(path, expectedSha256));
}

/** Read bounded metadata without granting worker admission for unresolved prerequisites. */
export function readHistoricalPackageManifestDocument(path: string, expectedSha256?: string): HistoricalPackageManifest {
  return validateHistoricalPackageManifest(readHistoricalManifestData(path, expectedSha256));
}

function readHistoricalManifestData(path: string, expectedSha256?: string): unknown {
  if (expectedSha256 !== undefined && !SHA256.test(expectedSha256)) return invalid('Reviewed historical package manifest digest is invalid.');
  assertHistoricalDrivePath(path);
  const before = lstatSync(path);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > MAX_MANIFEST_BYTES) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Historical package manifest is not a safe bounded regular file.');
  }
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd);
    if (opened.ino !== before.ino || opened.dev !== before.dev || opened.size !== before.size) throw new WinbinError('INTEGRITY_FAILURE', 'Historical package manifest changed.');
    const buffer = Buffer.alloc(before.size + 1); let length = 0;
    while (length < buffer.length) {
      const count = readSync(fd, buffer, length, buffer.length - length, null);
      if (count === 0) break;
      length += count;
    }
    const after = fstatSync(fd), current = lstatSync(path);
    if (length > MAX_MANIFEST_BYTES || length !== before.size || after.size !== before.size ||
        current.ino !== before.ino || current.dev !== before.dev || current.isSymbolicLink()) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Historical package manifest changed or exceeds its bound.');
    }
    const bytes = buffer.subarray(0, length);
    if (expectedSha256 !== undefined && createHash('sha256').update(bytes).digest('hex') !== expectedSha256) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Historical package manifest differs from the reviewed digest.');
    }
    if (!isUtf8(bytes)) return invalid('Historical package manifest must be strict UTF-8.');
    try { return JSON.parse(bytes.toString('utf8')); }
    catch {
      throw new WinbinError('INVALID_INPUT', 'Historical package manifest is not valid JSON.');
    }
  } finally { closeSync(fd); }
}
