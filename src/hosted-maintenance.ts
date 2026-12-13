import { checkpointDigest, claimCheckpoint, decodeCheckpoint, encodeCheckpoint, finalizeCheckpoint, initialCheckpoint } from './checkpoint.js';
import type { Checkpoint, CheckpointOutcome, CheckpointOwner } from './checkpoint.js';
import type { HostedStore, HostedReleaseStore, StoredCheckpoint } from './hosted-store.js';
import { assertActiveReleaseClaim, claimReleaseState, failReleaseState, finishReleaseState, initialReleaseState, releaseStateDigest } from './hosted-release-check.js';
import type { HostedReleaseClaim, HostedReleaseState } from './hosted-release-check.js';
import { openCore } from './core.js';
import { WinbinError } from './errors.js';

export interface HostedContext { sourceRevision: string; owner: CheckpointOwner }
type Store = Pick<HostedStore, 'read' | 'append' | 'priorOwnerTerminal' | 'assertPublicRepository'>;

export async function claimHosted(store: Store, context: HostedContext, now: string) {
  // Validate context before network or mutation; this is not an MCP caller interface.
  initialCheckpoint(context.sourceRevision, context.owner);
  await store.assertPublicRepository();
  let stored = await store.read();
  if (!stored) stored = await store.append(null, initialCheckpoint(context.sourceRevision, context.owner));
  const terminal = stored.checkpoint.processing.state === 'processing'
    ? await store.priorOwnerTerminal(stored.checkpoint.owner, stored.checkpoint.sourceRevision) : false;
  const next = claimCheckpoint(stored.checkpoint, checkpointDigest(stored.checkpoint),
    context.sourceRevision, context.owner, now, terminal);
  return next ? { stored: await store.append(stored, next), reused: false } : { stored, reused: true };
}

export async function finalizeHosted(store: Store, context: HostedContext, claimed: StoredCheckpoint,
  workerStatus: string, outcomeText: string, now: string) {
  initialCheckpoint(context.sourceRevision, context.owner);
  const checkpoint = decodeCheckpoint(encodeCheckpoint(claimed.checkpoint));
  if (checkpoint.sourceRevision !== context.sourceRevision || checkpoint.owner.runId !== context.owner.runId ||
      checkpoint.owner.attempt !== context.owner.attempt || checkpoint.processing.state !== 'processing') {
    throw new WinbinError('INTEGRITY_FAILURE', 'Reducer does not own this processing claim; rerun the whole workflow');
  }
  await store.assertPublicRepository();
  const current = await store.read();
  if (!current || current.commit !== claimed.commit || checkpointDigest(current.checkpoint) !== checkpointDigest(checkpoint)) {
    throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Reducer claim is no longer the durable head');
  }
  let outcome: CheckpointOutcome = { state: 'failed', errorCode: 'INTERNAL' };
  if (outcomeText && Buffer.byteLength(outcomeText) <= 16384) {
    try {
      const parsed = JSON.parse(outcomeText) as CheckpointOutcome;
      // Validate all fields before accepting any worker assertion.
      finalizeCheckpoint(checkpoint, checkpointDigest(checkpoint), parsed, now);
      if (workerStatus === 'success' || parsed.state === 'failed') outcome = parsed;
    } catch { outcome = { state: 'failed', errorCode: 'INTEGRITY_FAILURE' }; }
  } else if (outcomeText) outcome = { state: 'failed', errorCode: 'RESOURCE_LIMIT' };
  const next = finalizeCheckpoint(checkpoint, checkpointDigest(checkpoint), outcome, now);
  return store.append(current, next);
}

/** Select one reviewed completed checkpoint without entering the claim protocol. */
export async function readExactCompletedCheckpoint(store: Pick<HostedStore, 'read' | 'assertPublicRepository'>,
  commit: string, digest: string): Promise<StoredCheckpoint> {
  if (!/^[a-f0-9]{40}$/.test(commit) || !/^[a-f0-9]{64}$/.test(digest)) {
    throw new WinbinError('INVALID_INPUT', 'Exact checkpoint commit and digest are required');
  }
  await store.assertPublicRepository();
  const stored = await store.read();
  if (!stored || stored.commit !== commit || stored.checkpoint.processing.state !== 'processed_partial' ||
      checkpointDigest(stored.checkpoint) !== digest) {
    throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Current completed checkpoint differs from the reviewed checkpoint');
  }
  return stored;
}

/** Rebuild a fresh local database from validated control JSON, never from remote SQLite. */
export async function restoreHosted(checkpointValue: Checkpoint, root: string) {
  const checkpoint = decodeCheckpoint(encodeCheckpoint(checkpointValue));
  if (checkpoint.processing.state !== 'processed_partial' || !checkpoint.observation) {
    throw new WinbinError('INCOMPLETE_IDENTITY', 'Checkpoint has no completed observation to restore');
  }
  const core = await openCore(root);
  try {
    const before = core.index.status();
    if (before.observationCount !== 0 && before.snapshotId !== checkpoint.processing.snapshotId) {
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Local observations differ; existing state was preserved');
    }
    if (before.observationCount === 0) core.index.ingest(checkpoint.observation);
    const status = core.index.status();
    if (status.snapshotId !== checkpoint.processing.snapshotId || status.observationCount !== 1) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Restored index does not reproduce the checkpoint snapshot');
    }
    return {
      snapshotId: status.snapshotId, observations: status.observationCount,
      processingLastAttemptAt: checkpoint.processing.lastAttemptAt!,
      processingLastSuccessAt: checkpoint.processing.lastSuccessAt!,
    };
  } finally { core.index.close(); }
}

type ReleaseStore = Pick<HostedReleaseStore, 'assertPublicRepository' | 'read' | 'append' | 'priorOwnerTerminal'>;
type StoredRelease = { commit: string; checkpoint: HostedReleaseState };

/** Establish or reuse one durable reservation. A real host must supply its current protected policy. */
export async function claimHostedRelease(store: ReleaseStore, claim: HostedReleaseClaim, activePolicySha256: string | null, now: string) {
  assertActiveReleaseClaim(claim, activePolicySha256, now);
  await store.assertPublicRepository();
  let current = await store.read();
  const previous = current?.checkpoint ?? initialReleaseState();
  if (releaseStateDigest(previous) !== claim.predecessorSha256) {
    throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Release maintenance predecessor changed.');
  }
  const next = claimReleaseState(previous, claim, activePolicySha256, true);
  const prior = previous.claim;
  if (next && current && previous.phase === 'checking' && prior) {
    if (claim.startedAt <= prior.startedAt || !await store.priorOwnerTerminal(prior.owner, prior.sourceRevision)) {
      throw new WinbinError('RESOURCE_LIMIT', 'The previous release maintenance owner may still be active.');
    }
    return { stored: await store.append(current, failReleaseState(previous, 'interrupted')), status: 'recovered' as const };
  }
  if (!next) return { stored: current, status: 'reused' as const };
  if (!current) current = await store.append(null, previous);
  return { stored: await store.append(current, next), status: 'claimed' as const };
}

/** Finalize only the exact current claim. Failure never overwrites the last successful check. */
export async function finalizeHostedRelease(store: ReleaseStore, context: HostedContext, claimed: StoredRelease,
  activePolicySha256: string | null, workerResult: string | null, now: string) {
  const { claim } = claimed.checkpoint;
  if (!claim || claimed.checkpoint.phase !== 'checking' || claim.policySha256 !== activePolicySha256 ||
      context.sourceRevision !== claim.sourceRevision || context.owner.runId !== claim.owner.runId ||
      context.owner.attempt !== claim.owner.attempt) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Reducer does not own this release maintenance claim.');
  }
  assertActiveReleaseClaim(claim, activePolicySha256, now);
  await store.assertPublicRepository();
  const current = await store.read();
  if (!current || current.commit !== claimed.commit ||
      releaseStateDigest(current.checkpoint) !== releaseStateDigest(claimed.checkpoint)) {
    throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Release maintenance claim is not the durable head.');
  }
  const next = workerResult === null ? failReleaseState(current.checkpoint, 'worker-rejected')
    : finishReleaseState(current.checkpoint, activePolicySha256, workerResult, now);
  return store.append(current, next);
}
