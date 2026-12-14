import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, readdir, realpath, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, join, parse, resolve } from 'node:path';
import { download, providerUrl } from './download.js';
import { WinbinError } from './errors.js';
import { inspectPe } from './pe.js';
import type { PeCodeViewIdentity, PeObservation } from './pe.js';

export interface Candidate {
  id: string;
  filename: string;
  expected: PeObservation;
  packageSha256: string;
}

export function validateCandidate(candidate: Candidate): void {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate) ||
      typeof candidate.id !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(candidate.id) ||
      typeof candidate.filename !== 'string' || typeof candidate.packageSha256 !== 'string' ||
      !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,127}\.(dll|exe|sys)$/i.test(candidate.filename) ||
      !/^[a-f0-9]{64}$/.test(candidate.packageSha256) ||
      !candidate.expected || typeof candidate.expected !== 'object' || Array.isArray(candidate.expected) ||
      typeof candidate.expected.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(candidate.expected.sha256) ||
      candidate.id !== `sha256:${candidate.expected.sha256}` ||
      !['PE32', 'PE32+'].includes(candidate.expected.format)) {
    throw new WinbinError('INVALID_INPUT', 'Invalid artifact candidate');
  }
  for (const field of ['timestamp', 'machine', 'sizeOfImage'] as const) {
    const number = candidate.expected[field];
    if (!Number.isInteger(number) || number < (field === 'sizeOfImage' ? 1 : 0) ||
        number > (field === 'machine' ? 0xffff : 0xffffffff)) {
      throw new WinbinError('INVALID_INPUT', 'Invalid PE constraints');
    }
  }
}

export function symbolUrl(candidate: Candidate): string {
  validateCandidate(candidate);
  const { timestamp, sizeOfImage } = candidate.expected;
  const key = timestamp.toString(16).toUpperCase().padStart(8, '0') + sizeOfImage.toString(16).toLowerCase();
  return `https://msdl.microsoft.com/download/symbols/${candidate.filename}/${key}/${candidate.filename}`;
}

/** Derive the bounded public-symbol locator from an already observed RSDS identity. */
export function pdbSymbolUrl(filename: string, identity: PeCodeViewIdentity): string {
  if (!identity || identity.format !== 'RSDS' || typeof identity.guid !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identity.guid) ||
      !Number.isInteger(identity.age) || identity.age < 0 || identity.age > 0xffffffff ||
      typeof identity.pathSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(identity.pathSha256) ||
      !Number.isInteger(identity.pathBytes) || identity.pathBytes < 1 || identity.pathBytes > 4096 ||
      typeof filename !== 'string' || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,127}\.pdb$/i.test(filename)) {
    throw new WinbinError('INVALID_INPUT', 'Invalid RSDS symbol identity');
  }
  const key = identity.guid.replaceAll('-', '').toUpperCase() + identity.age.toString(16).toUpperCase();
  return `https://msdl.microsoft.com/download/symbols/${filename}/${key}/${filename}`;
}

export function verifyCandidate(bytes: Buffer, candidate: Candidate): PeObservation {
  validateCandidate(candidate);
  const actual = inspectPe(bytes);
  for (const field of ['sha256', 'machine', 'timestamp', 'sizeOfImage', 'format'] as const) {
    if (actual[field] !== candidate.expected[field]) {
      throw new WinbinError('INTEGRITY_FAILURE', `Artifact ${field} mismatch`);
    }
  }
  return actual;
}

export async function safeRoot(root: string, { createMissing = true }: { createMissing?: boolean } = {}): Promise<string> {
  const absolute = resolve(root);
  let current = parse(absolute).root;
  for (const part of absolute.slice(current.length).split(/[\\/]/).filter(Boolean)) {
    current = join(current, part);
    if (createMissing) {
      try { await mkdir(current, { mode: 0o700 }); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
    const stat = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (!createMissing && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
        throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'An existing input directory is required.');
      }
      throw error;
    });
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new WinbinError('INTEGRITY_FAILURE', 'Unsafe cache directory');
  }
  // Windows short names can resolve to a different spelling of the same directory.
  // Check filesystem identity after rejecting links in every supplied ancestor.
  const supplied = await lstat(absolute, { bigint: true });
  const canonical = await realpath(absolute);
  const resolved = await lstat(canonical, { bigint: true });
  if (supplied.isSymbolicLink() || !supplied.isDirectory() ||
      resolved.isSymbolicLink() || !resolved.isDirectory() || supplied.ino === 0n ||
      supplied.ino !== resolved.ino || supplied.dev !== resolved.dev) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Cache path redirected');
  }
  return canonical;
}

async function readManaged(path: string, maxBytes: number): Promise<Buffer | undefined> {
  let stat;
  try { stat = await lstat(path); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > maxBytes) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Unsafe cache object');
  }
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    if (opened.ino !== stat.ino || opened.dev !== stat.dev || opened.size !== stat.size ||
        !opened.isFile() || opened.nlink !== 1) throw new WinbinError('INTEGRITY_FAILURE', 'Cache object changed');
    const chunks: Buffer[] = [];
    let count = 0;
    while (true) {
      const chunk = Buffer.alloc(Math.min(65536, stat.size - count + 1));
      const { bytesRead } = await handle.read(chunk);
      if (bytesRead === 0) break;
      count += bytesRead;
      if (count > stat.size) throw new WinbinError('INTEGRITY_FAILURE', 'Cache object grew during read');
      chunks.push(chunk.subarray(0, bytesRead));
    }
    const after = await lstat(path);
    if (after.isSymbolicLink() || !after.isFile() || after.nlink !== 1 || after.size !== opened.size ||
        after.ino !== opened.ino || after.dev !== opened.dev || count !== opened.size) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Cache object changed');
    }
    return Buffer.concat(chunks, count);
  } finally { await handle.close(); }
}

interface AcquisitionReceipt {
  schema: 1;
  candidateId: string;
  sha256: string;
  provider: AcquisitionSource['provider'];
  origin: string;
  acquiredAt: string;
}

function validateOrigin(provider: AcquisitionSource['provider'], origin: string): void {
  const url = providerUrl(origin);
  if ((provider === 'microsoft-symbols' && url.hostname === 'msdl.microsoft.com') ||
      (provider === 'microsoft-update-catalog' && url.hostname === 'catalog.sf.dl.delivery.mp.microsoft.com')) return;
  throw new WinbinError('INVALID_INPUT', 'Acquisition provider and origin disagree');
}

async function readReceipt(path: string, candidate: Candidate): Promise<AcquisitionReceipt> {
  const bytes = await readManaged(path, 4096);
  if (!bytes) throw new WinbinError('INTEGRITY_FAILURE', 'Cache acquisition receipt is missing');
  try {
    const value: unknown = JSON.parse(bytes.toString('utf8'));
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error();
    const receipt = value as Record<string, unknown>;
    const keys = ['schema', 'candidateId', 'sha256', 'provider', 'origin', 'acquiredAt'];
    if (Object.keys(receipt).length !== keys.length || !keys.every(key => Object.hasOwn(receipt, key)) ||
        receipt.schema !== 1 || receipt.candidateId !== candidate.id || receipt.sha256 !== candidate.expected.sha256 ||
        typeof receipt.origin !== 'string' || typeof receipt.acquiredAt !== 'string' ||
        !['microsoft-symbols', 'microsoft-update-catalog'].includes(receipt.provider as string) ||
        new Date(receipt.acquiredAt).toISOString() !== receipt.acquiredAt) throw new Error();
    validateOrigin(receipt.provider as AcquisitionSource['provider'], receipt.origin);
    return receipt as unknown as AcquisitionReceipt;
  } catch {
    throw new WinbinError('INTEGRITY_FAILURE', 'Cache acquisition receipt is invalid');
  }
}

async function cached(path: string, candidate: Candidate): Promise<AcquisitionReceipt | undefined> {
  const bytes = await readManaged(path, 32 * 1024 * 1024);
  if (!bytes) return;
  verifyCandidate(bytes, candidate);
  return readReceipt(`${path}.json`, candidate);
}

// Transfer injection is an internal test seam; no transport exposes it to callers.
export async function acquire(candidate: Candidate, cacheRoot: string, transfer = download) {
  return acquireFromSource(candidate, cacheRoot, {
    provider: 'microsoft-symbols', origin: symbolUrl(candidate),
    fetch: maxBytes => transfer(symbolUrl(candidate), maxBytes),
  });
}

/** Internal adapter boundary. Transports must select registered sources, never caller URLs. */
export interface AcquisitionSource {
  provider: 'microsoft-symbols' | 'microsoft-update-catalog';
  origin: string;
  fetch: (maxBytes: number) => Promise<Buffer>;
}

export async function acquireFromSource(candidate: Candidate, cacheRoot: string, source: AcquisitionSource) {
  validateCandidate(candidate);
  validateOrigin(source.provider, source.origin);
  const root = await safeRoot(cacheRoot);
  const path = join(root, candidate.expected.sha256);
  const receiptPath = `${path}.json`;
  const result = (cacheHit: boolean, receipt: AcquisitionReceipt) => ({
    candidateId: candidate.id, path, sha256: candidate.expected.sha256,
    provider: receipt.provider, origin: receipt.origin, cacheHit,
    acquiredAt: receipt.acquiredAt, checkedAt: new Date().toISOString(),
    checks: { sha256: 'verified', machine: 'verified', timestamp: 'verified', sizeOfImage: 'verified', format: 'verified', signature: 'not_checked' },
    expectedEvidence: { kind: 'observed', packageSha256: candidate.packageSha256 },
  });
  const lockPath = join(root, '.lock');
  let lock;
  try { lock = await open(lockPath, 'wx', 0o600); } catch {
    throw new WinbinError('RESOURCE_LIMIT', 'Cache busy; inspect stale lock before retrying');
  }
  const temporary = join(dirname(path), `.${randomUUID()}.part`);
  const temporaryReceipt = `${temporary}.json`;
  try {
    const existing = await cached(path, candidate);
    if (existing) return result(true, existing);
    if (await readManaged(receiptPath, 4096)) throw new WinbinError('INTEGRITY_FAILURE', 'Orphan cache acquisition receipt');
    // 16 content objects and 64 MiB total, including receipts and incoming staging bytes.
    const entries = (await readdir(root)).filter(entry => entry !== '.lock');
    if (entries.filter(entry => /^[a-f0-9]{64}$/.test(entry)).length >= 16) throw new WinbinError('RESOURCE_LIMIT', 'Feasibility cache count limit reached');
    let used = 0;
    for (const entry of entries) used += (await lstat(join(root, entry))).size;
    // Reserve the maximum bounded receipt size before accepting artifact bytes.
    const remaining = Math.min(32 * 1024 * 1024, 64 * 1024 * 1024 - used - 4096);
    if (remaining <= 0) throw new WinbinError('RESOURCE_LIMIT', 'Feasibility cache byte limit reached');
    const bytes = await source.fetch(remaining);
    if (bytes.length > remaining) throw new WinbinError('RESOURCE_LIMIT', 'Feasibility cache byte limit reached');
    verifyCandidate(bytes, candidate);
    const receipt: AcquisitionReceipt = {
      schema: 1, candidateId: candidate.id, sha256: candidate.expected.sha256,
      provider: source.provider, origin: source.origin, acquiredAt: new Date().toISOString(),
    };
    const encodedReceipt = Buffer.from(JSON.stringify(receipt));
    if (encodedReceipt.length > 4096) throw new WinbinError('RESOURCE_LIMIT', 'Acquisition receipt exceeds byte limit');
    const file = await open(temporary, 'wx', 0o600);
    try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
    const receiptFile = await open(temporaryReceipt, 'wx', 0o600);
    try { await receiptFile.writeFile(encodedReceipt); await receiptFile.sync(); } finally { await receiptFile.close(); }
    // Publish provenance first. A crash may leave an orphan receipt, which fails closed.
    try { await link(temporaryReceipt, receiptPath); } catch {
      throw new WinbinError('INTEGRITY_FAILURE', 'Cache acquisition receipt publication failed');
    }
    await unlink(temporaryReceipt);
    // Hard-link publication is atomic and never replaces a pre-existing object.
    try { await link(temporary, path); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    await unlink(temporary);
    const committed = await cached(path, candidate);
    if (!committed) throw new WinbinError('INTEGRITY_FAILURE', 'Cache publication missing');
    return result(false, committed);
  } finally {
    await unlink(temporary).catch(() => {});
    await unlink(temporaryReceipt).catch(() => {});
    await lock.close();
    await unlink(lockPath);
  }
}

export function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
