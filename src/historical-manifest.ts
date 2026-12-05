import { constants, closeSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { WinbinError } from './errors.js';
import { validateHistoricalPackageDescriptor } from './historical-package.js';
import type { HistoricalPackageDescriptor } from './historical-package.js';
import type { HistoricalStructuralResult } from './historical-package.js';
import type { HistoricalStructuralContext } from './historical-ledger.js';

const MAX_MANIFEST_BYTES = 64 * 1024;
const SHA256 = /^[a-f0-9]{64}$/;
const PACKAGE_FILE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}\.cab$/i;

export type HistoricalPrerequisiteStatus = 'none' | 'declared' | 'unresolved';
export interface HistoricalPackageManifest {
  schemaVersion: 1;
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

/**
 * Validate the operator-to-worker envelope for a complete, locally retained CAB.
 * This validates declarations and binds them to the existing descriptor/context
 * contracts; it does not authenticate the upstream source or read the payload.
 */
export function validateHistoricalPackageManifest(input: unknown): HistoricalPackageManifest {
  const root = record(input);
  exact(root, ['schemaVersion', 'packageFile', 'descriptor', 'context', 'prerequisites']);
  if (root.schemaVersion !== 1 || typeof root.packageFile !== 'string' || !PACKAGE_FILE.test(root.packageFile)) {
    return invalid('Invalid historical package manifest schema or CAB filename.');
  }
  const descriptor = validateHistoricalPackageDescriptor(root.descriptor);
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
  return {
    schemaVersion: 1,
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
}

/** B0/B1 processing requires a complete prerequisite assertion; unresolved candidates remain explicit and blocked. */
export function requireProcessableHistoricalPackageManifest(input: unknown): HistoricalPackageManifest {
  const manifest = validateHistoricalPackageManifest(input);
  if (manifest.prerequisites.status === 'unresolved') unsupported('Historical package prerequisite closure is unresolved.');
  return manifest;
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
    extractorSha256,
    configurationSha256,
  };
}

/** Read one create-new, bounded manifest file without following a redirected leaf. */
export function readHistoricalPackageManifest(path: string): HistoricalPackageManifest {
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
    try { return requireProcessableHistoricalPackageManifest(JSON.parse(buffer.subarray(0, length).toString('utf8'))); }
    catch (error) {
      if (error instanceof WinbinError) throw error;
      throw new WinbinError('INVALID_INPUT', 'Historical package manifest is not valid JSON.');
    }
  } finally { closeSync(fd); }
}
