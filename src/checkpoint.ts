import { createHash } from 'node:crypto';
import { WinbinError } from './errors.js';
import type { ErrorCode } from './errors.js';
import { LocalIndex } from './index.js';
import type { IndexObservation } from './index.js';
import { releaseRegistry } from './maintenance.js';
import { packageIdentity } from './package-source.js';

const MAX_BYTES = 16 * 1024;
const MAX_GENERATION = 1_000_000;
const HASH = /^[a-f0-9]{64}$/;
const REVISION = /^[a-f0-9]{40}$/;
const ERROR_CODES: readonly ErrorCode[] = ['INVALID_INPUT', 'UNSUPPORTED', 'NO_MATCH', 'AMBIGUOUS',
  'INCOMPLETE_IDENTITY', 'UPSTREAM_UNAVAILABLE', 'RATE_LIMITED', 'NETWORK_FAILURE', 'INTEGRITY_FAILURE',
  'RESOURCE_LIMIT', 'INCOMPATIBLE_SCHEMA', 'SNAPSHOT_UNAVAILABLE', 'OFFLINE', 'INTERNAL'];

export interface CheckpointOwner { runId: string; attempt: number }
export interface Checkpoint {
  schemaVersion: 1;
  generation: number;
  previousDigest: string | null;
  sourceRevision: string;
  owner: CheckpointOwner;
  packageId: string;
  processing: {
    state: 'discovered' | 'processing' | 'processed_partial' | 'failed';
    attempts: number;
    lastAttemptAt: string | null;
    lastSuccessAt: string | null;
    snapshotId: string | null;
    errorCode: ErrorCode | null;
  };
  observation: IndexObservation | null;
}
export type CheckpointOutcome = { state: 'processed_partial'; observation: IndexObservation }
  | { state: 'failed'; errorCode: ErrorCode };

function invalid(message: string): never { throw new WinbinError('INVALID_INPUT', message); }
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function keys(value: unknown, expected: readonly string[]): value is Record<string, unknown> {
  return record(value) && Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));
}
function owner(value: unknown): CheckpointOwner {
  if (!keys(value, ['runId', 'attempt']) || typeof value.runId !== 'string' || !/^[0-9]{1,20}$/.test(value.runId) ||
      !Number.isSafeInteger(value.attempt) || (value.attempt as number) < 1 || (value.attempt as number) > 1000) {
    return invalid('Invalid checkpoint owner.');
  }
  return { runId: value.runId, attempt: value.attempt as number };
}
function revision(value: unknown): string {
  if (typeof value !== 'string' || !REVISION.test(value)) return invalid('Invalid checkpoint source revision.');
  return value;
}
function utc(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 24) return false;
  try { return new Date(value).toISOString() === value; } catch { return false; }
}
function time(value: unknown): string {
  if (!utc(value)) return invalid('Invalid checkpoint UTC timestamp.');
  return value;
}
function errorCode(value: unknown): ErrorCode {
  if (typeof value !== 'string' || !ERROR_CODES.includes(value as ErrorCode)) return invalid('Invalid checkpoint error code.');
  return value as ErrorCode;
}
function knownObservation(value: unknown): IndexObservation {
  const expected: IndexObservation = {
    sourceId: packageIdentity.url, recordId: 'compatctrl.dll', packageSha256: packageIdentity.sha256,
    updateId: packageIdentity.updateId, kb: packageIdentity.kb, filename: 'compatctrl.dll',
    content: { sha256: '53395103ac4eccd6174c371d8d397233a7fbf1f440cd206807271703bd1f4160',
      machine: 34404, timestamp: 3755329859, sizeOfImage: 188416, format: 'PE32+' },
    classification: 'observed',
  };
  if (!keys(value, Object.keys(expected)) || !keys(value.content, ['sha256', 'machine', 'timestamp', 'sizeOfImage', 'format'])) {
    return invalid('Checkpoint observation has unsupported fields.');
  }
  for (const key of ['sourceId', 'recordId', 'packageSha256', 'updateId', 'kb', 'filename', 'classification'] as const) {
    if (value[key] !== expected[key]) throw new WinbinError('INTEGRITY_FAILURE', 'Checkpoint observation differs from the validated package record.');
  }
  for (const key of ['sha256', 'machine', 'timestamp', 'sizeOfImage', 'format'] as const) {
    if (value.content[key] !== expected.content![key]) throw new WinbinError('INTEGRITY_FAILURE', 'Checkpoint PE fields differ from the validated raw-byte observation.');
  }
  return expected;
}
function snapshot(observation: IndexObservation): string {
  const index = new LocalIndex(':memory:');
  try { return index.ingest(observation).snapshotId; } finally { index.close(); }
}
function validate(value: unknown): Checkpoint {
  if (!keys(value, ['schemaVersion', 'generation', 'previousDigest', 'sourceRevision', 'owner', 'packageId', 'processing', 'observation'])) {
    return invalid('Checkpoint has unsupported fields.');
  }
  if (value.schemaVersion !== 1) throw new WinbinError('INCOMPATIBLE_SCHEMA', 'Unsupported checkpoint schema.');
  if (!Number.isSafeInteger(value.generation) || (value.generation as number) < 0 || (value.generation as number) > MAX_GENERATION ||
      (value.previousDigest !== null && (typeof value.previousDigest !== 'string' || !HASH.test(value.previousDigest))) ||
      (value.generation === 0) !== (value.previousDigest === null) || value.packageId !== releaseRegistry.packageId) {
    return invalid('Invalid checkpoint identity or generation.');
  }
  const processing = value.processing;
  if (!keys(processing, ['state', 'attempts', 'lastAttemptAt', 'lastSuccessAt', 'snapshotId', 'errorCode']) ||
      !['discovered', 'processing', 'processed_partial', 'failed'].includes(processing.state as string) ||
      !Number.isSafeInteger(processing.attempts) || (processing.attempts as number) < 0 || (processing.attempts as number) > 1000 ||
      (processing.attempts as number) > (value.generation as number) ||
      (processing.lastAttemptAt !== null && !utc(processing.lastAttemptAt)) ||
      (processing.lastSuccessAt !== null && !utc(processing.lastSuccessAt)) ||
      (processing.snapshotId !== null && (typeof processing.snapshotId !== 'string' || !/^local:[a-f0-9]{64}$/.test(processing.snapshotId))) ||
      (processing.errorCode !== null && (typeof processing.errorCode !== 'string' || !ERROR_CODES.includes(processing.errorCode as ErrorCode)))) {
    return invalid('Invalid checkpoint processing fields.');
  }
  const discovered = processing.state === 'discovered';
  const success = processing.state === 'processed_partial';
  const failed = processing.state === 'failed';
  if ((discovered && (value.generation !== 0 || processing.attempts !== 0 || processing.lastAttemptAt !== null)) ||
      (!discovered && (value.generation === 0 || processing.attempts === 0 || processing.lastAttemptAt === null)) ||
      ((success || failed) && (value.generation as number) < 2) ||
      (success && (processing.lastSuccessAt === null || processing.snapshotId === null || processing.errorCode !== null || value.observation === null)) ||
      (!success && (processing.lastSuccessAt !== null || processing.snapshotId !== null || value.observation !== null)) ||
      (failed && processing.errorCode === null) || (!failed && processing.errorCode !== null) ||
      (success && (processing.lastSuccessAt as string) < (processing.lastAttemptAt as string))) {
    return invalid('Checkpoint state is inconsistent.');
  }
  const observation = success ? knownObservation(value.observation) : null;
  if (observation && snapshot(observation) !== processing.snapshotId) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Checkpoint snapshot does not bind the validated observation.');
  }
  return {
    schemaVersion: 1, generation: value.generation as number, previousDigest: value.previousDigest as string | null,
    sourceRevision: revision(value.sourceRevision), owner: owner(value.owner), packageId: releaseRegistry.packageId,
    processing: { state: processing.state as Checkpoint['processing']['state'], attempts: processing.attempts as number,
      lastAttemptAt: processing.lastAttemptAt as string | null, lastSuccessAt: processing.lastSuccessAt as string | null,
      snapshotId: processing.snapshotId as string | null, errorCode: processing.errorCode as ErrorCode | null },
    observation,
  };
}

/** Internal control state only. This is not an M4 trusted catalog or a metadata publication policy. */
export function encodeCheckpoint(value: unknown): Buffer {
  const bytes = Buffer.from(`${JSON.stringify(validate(value))}\n`);
  if (bytes.length > MAX_BYTES) throw new WinbinError('RESOURCE_LIMIT', 'Checkpoint exceeds 16 KiB.');
  return bytes;
}
export function decodeCheckpoint(bytes: Buffer): Checkpoint {
  if (!Buffer.isBuffer(bytes)) return invalid('Checkpoint bytes must be a Buffer.');
  if (bytes.length > MAX_BYTES) throw new WinbinError('RESOURCE_LIMIT', 'Checkpoint exceeds 16 KiB.');
  let parsed: unknown;
  try { parsed = JSON.parse(bytes.toString('utf8')); }
  catch { throw new WinbinError('INTEGRITY_FAILURE', 'Checkpoint JSON is malformed.'); }
  const checkpoint = validate(parsed);
  if (!encodeCheckpoint(checkpoint).equals(bytes)) throw new WinbinError('INTEGRITY_FAILURE', 'Checkpoint encoding is not canonical.');
  return checkpoint;
}
export function checkpointDigest(value: unknown): string {
  return createHash('sha256').update(encodeCheckpoint(value)).digest('hex');
}
function predecessor(value: unknown, expectedDigest: unknown): Checkpoint {
  const previous = validate(value);
  if (typeof expectedDigest !== 'string' || !HASH.test(expectedDigest)) return invalid('Invalid checkpoint predecessor digest.');
  if (checkpointDigest(previous) !== expectedDigest) throw new WinbinError('INTEGRITY_FAILURE', 'Checkpoint predecessor digest differs from the expected state.');
  return previous;
}
function nextGeneration(previous: Checkpoint): number {
  if (previous.generation >= MAX_GENERATION) throw new WinbinError('RESOURCE_LIMIT', 'Checkpoint generation limit reached.');
  return previous.generation + 1;
}

export function initialCheckpoint(sourceRevision: string, checkpointOwner: CheckpointOwner): Checkpoint {
  return validate({ schemaVersion: 1, generation: 0, previousDigest: null, sourceRevision,
    owner: checkpointOwner, packageId: releaseRegistry.packageId,
    processing: { state: 'discovered', attempts: 0, lastAttemptAt: null, lastSuccessAt: null, snapshotId: null, errorCode: null },
    observation: null });
}

/** Caller must establish terminal prior-run status independently before passing true. */
export function claimCheckpoint(previousValue: Checkpoint, expectedDigest: string, sourceRevision: string,
  checkpointOwner: CheckpointOwner, now: string, priorOwnerTerminal = false): Checkpoint | null {
  const previous = predecessor(previousValue, expectedDigest);
  const currentRevision = revision(sourceRevision);
  const currentOwner = owner(checkpointOwner);
  const attemptedAt = time(now);
  if (typeof priorOwnerTerminal !== 'boolean') return invalid('Prior owner terminal status must be explicit.');
  if (previous.processing.state === 'processed_partial') return null;
  if (previous.processing.state === 'processing' && !priorOwnerTerminal) {
    throw new WinbinError('RESOURCE_LIMIT', 'Previous checkpoint owner may still be processing.');
  }
  if (previous.processing.attempts >= 1000) throw new WinbinError('RESOURCE_LIMIT', 'Checkpoint attempt limit reached.');
  if (previous.processing.lastAttemptAt !== null && attemptedAt < previous.processing.lastAttemptAt) return invalid('Checkpoint attempt time moved backwards.');
  return validate({ ...previous, generation: nextGeneration(previous), previousDigest: checkpointDigest(previous),
    sourceRevision: currentRevision, owner: currentOwner,
    processing: { state: 'processing', attempts: previous.processing.attempts + 1, lastAttemptAt: attemptedAt,
      lastSuccessAt: null, snapshotId: null, errorCode: null }, observation: null });
}

/** The caller authenticates its run identity; finalization preserves the exact claimed owner and source revision. */
export function finalizeCheckpoint(claimedValue: Checkpoint, expectedDigest: string, outcome: CheckpointOutcome, now: string): Checkpoint {
  const claimed = predecessor(claimedValue, expectedDigest);
  if (claimed.processing.state !== 'processing') return invalid('Only a processing checkpoint can be finalized.');
  const finalizedAt = time(now);
  if (finalizedAt < claimed.processing.lastAttemptAt!) return invalid('Checkpoint finalization time moved backwards.');
  if (!record(outcome)) return invalid('Checkpoint outcome must be an object.');
  let observation: IndexObservation | null = null;
  let failure: ErrorCode | null = null;
  if (outcome.state === 'processed_partial' && keys(outcome, ['state', 'observation'])) observation = knownObservation(outcome.observation);
  else if (outcome.state === 'failed' && keys(outcome, ['state', 'errorCode'])) failure = errorCode(outcome.errorCode);
  else return invalid('Checkpoint outcome has unsupported fields.');
  return validate({ ...claimed, generation: nextGeneration(claimed), previousDigest: checkpointDigest(claimed),
    processing: { state: outcome.state, attempts: claimed.processing.attempts,
      lastAttemptAt: claimed.processing.lastAttemptAt, lastSuccessAt: observation ? finalizedAt : null,
      snapshotId: observation ? snapshot(observation) : null, errorCode: failure }, observation });
}
