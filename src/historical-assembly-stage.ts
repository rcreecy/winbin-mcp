import { createHash } from 'node:crypto';
import { lstat, mkdtemp, open, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { safeRoot } from './acquisition.js';
import { WinbinError } from './errors.js';
import { acquireHistoricalWorkspaceLock } from './historical-workspace-lock.js';
import { readRetainedEvidenceFile } from './retained-evidence-file.js';

const prefix = 'b1-assembly-';
const managedName = /^b1-assembly-[a-z0-9]{6}$/i;
const payloadName = 'package.cab';
const readyName = 'stage-ready.json';
const cleanupName = 'cleanup-intent.json';

type StageIdentity = { resultSha256: string; packageSha256: string; packageBytes: number };

export function isHistoricalAssemblyStagePath(path: string): boolean {
  return path.split(sep).some(part => managedName.test(part));
}

function marker(identity: StageIdentity): Buffer {
  const { resultSha256, packageSha256, packageBytes } = identity;
  return Buffer.from(JSON.stringify({ schemaVersion: 1, resultSha256, packageSha256, packageBytes }));
}

async function writeNew(path: string, bytes: Buffer): Promise<void> {
  const handle = await open(path, 'wx', 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); }
  finally { await handle.close(); }
}

async function existingLocalDirectory(path: string): Promise<string> {
  const absolute = resolve(path);
  if (process.platform === 'win32' && absolute.startsWith('\\\\')) throw new WinbinError('INVALID_INPUT', 'A local staging directory is required.');
  await lstat(absolute);
  return safeRoot(absolute);
}

async function retainedSource(path: string): Promise<string> {
  const absolute = resolve(path);
  const parent = await existingLocalDirectory(dirname(absolute));
  if (isHistoricalAssemblyStagePath(parent)) {
    throw new WinbinError('INVALID_INPUT', 'The retained source must be outside managed assembly stages.');
  }
  return join(parent, basename(absolute));
}

/** Allocate only a fresh managed copy. An incomplete copy has no admission marker. */
export async function stageHistoricalAssemblyInput(parent: string, source: string, identity: StageIdentity): Promise<string> {
  const root = await existingLocalDirectory(parent);
  if (isHistoricalAssemblyStagePath(root)) throw new WinbinError('INVALID_INPUT', 'Assembly stages cannot be nested.');
  const bytes = readRetainedEvidenceFile(await retainedSource(source), identity.packageBytes, identity.packageSha256, true);
  const stage = await mkdtemp(join(root, prefix));
  try {
    await writeNew(join(stage, payloadName), bytes);
    await writeNew(join(stage, readyName), marker(identity));
  } catch (error) {
    throw new Error(`Incomplete stage retained for inspection at ${stage}.`, { cause: error });
  }
  return stage;
}

function verifyMarker(path: string, bytes: Buffer): void {
  readRetainedEvidenceFile(path, bytes.length, createHash('sha256').update(bytes).digest('hex'), true);
}

/** Serialize reducer and cleanup against the same managed input, even across ledgers. */
export async function withHistoricalAssemblyStage<T>(
  path: string, identity: StageIdentity, reduce: (payload: string) => Promise<T>,
): Promise<T> {
  const stage = await existingLocalDirectory(path);
  const bytes = marker(identity);
  if (!managedName.test(basename(stage))) throw new WinbinError('INVALID_INPUT', 'Expected a managed assembly stage.');
  verifyMarker(join(stage, readyName), bytes);
  const release = await acquireHistoricalWorkspaceLock(stage);
  try {
    verifyMarker(join(stage, readyName), bytes);
    if (await optionalStat(join(stage, cleanupName))) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Assembly stage cleanup has been authorized.');
    return await reduce(join(stage, payloadName));
  } finally { await release(); }
}

async function optionalStat(path: string) {
  try { return await lstat(path, { bigint: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}

/** Remove an expendable copy only after exact durable admission and local recoverability. */
export async function cleanHistoricalAssemblyStage(
  path: string, source: string, identity: StageIdentity, hasCommittedResult: () => boolean,
): Promise<{ removed: boolean; bytes: number }> {
  const stage = await existingLocalDirectory(path);
  const bytes = marker(identity);
  if (!managedName.test(basename(stage))) throw new WinbinError('INVALID_INPUT', 'Expected a managed assembly stage.');
  const ready = join(stage, readyName);
  verifyMarker(ready, bytes);
  const release = await acquireHistoricalWorkspaceLock(stage);
  try {
    verifyMarker(ready, bytes);
    if (!hasCommittedResult()) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Assembly cleanup requires the exact committed result.');
    readRetainedEvidenceFile(await retainedSource(source), identity.packageBytes, identity.packageSha256, true);
    const payload = join(stage, payloadName), intent = join(stage, cleanupName);
    const before = await optionalStat(payload);
    const priorIntent = await optionalStat(intent);
    if (priorIntent) verifyMarker(intent, bytes);
    if (!before) {
      if (!priorIntent) throw new WinbinError('INTEGRITY_FAILURE', 'Assembly payload disappeared without a cleanup intent.');
      return { removed: false, bytes: 0 };
    }
    readRetainedEvidenceFile(payload, identity.packageBytes, identity.packageSha256, true);
    if (!priorIntent) await writeNew(intent, bytes);
    const current = await optionalStat(payload);
    if (!current?.isFile() || current.nlink !== 1n || current.ino === 0n ||
        current.ino !== before.ino || current.dev !== before.dev || current.size !== before.size ||
        current.mtimeNs !== before.mtimeNs || current.ctimeNs !== before.ctimeNs) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Staged assembly payload changed before cleanup.');
    }
    await unlink(payload);
    return { removed: true, bytes: identity.packageBytes };
  } finally { await release(); }
}
