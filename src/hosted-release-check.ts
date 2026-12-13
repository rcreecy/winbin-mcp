import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { CheckpointOwner } from './checkpoint.js';
import { WinbinError } from './errors.js';
import { projectM3ReleaseHistory } from './historical-html.js';
import { h0Urls } from './historical-source.js';

const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const utc = z.iso.datetime({ precision: 3 });
const scope = 'windows11-24h2-release-history-window-v1';
const maximumRows = 16;
const row = z.object({
  product: z.literal('Windows 11'),
  branch: z.literal('24H2'),
  build: z.string().regex(/^26100\.[0-9]{1,6}$/u),
  kb: z.string().regex(/^KB[0-9]{4,10}$/u),
  releaseDate: z.iso.date(),
}).strict();
const claimSchema = z.object({
  owner: z.object({
    runId: z.string().regex(/^[1-9][0-9]{0,19}$/u),
    attempt: z.number().int().min(1).max(1000),
  }).strict(),
  sourceRevision: z.string().regex(/^[a-f0-9]{40}$/u),
  policySha256: hash,
  predecessorSha256: hash,
  startedAt: utc,
  expiresAt: utc,
}).strict();
const receiptSchema = z.object({
  scope: z.literal(scope),
  claimSha256: hash,
  sourceSha256: hash,
  sourceBytes: z.number().int().min(1).max(2 * 1024 * 1024),
  retrievedAt: utc,
  releases: z.array(row).min(1).max(maximumRows),
  snapshotSha256: hash,
}).strict();

export interface HostedReleaseClaim {
  owner: CheckpointOwner;
  sourceRevision: string;
  policySha256: string;
  predecessorSha256: string;
  startedAt: string;
  expiresAt: string;
}

type Receipt = z.infer<typeof receiptSchema>;
export interface HostedReleaseCheck {
  receipt: Receipt;
  lastChangedAt: string;
  completedAt: string;
}

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function claimIdentity(value: HostedReleaseClaim): string {
  const parsed = claimSchema.safeParse(value);
  if (!parsed.success || parsed.data.expiresAt <= parsed.data.startedAt ||
      parsed.data.expiresAt.slice(0, 10) !== parsed.data.startedAt.slice(0, 10)) {
    throw new WinbinError('INVALID_INPUT', 'Invalid bounded release maintenance claim.');
  }
  return digest(parsed.data);
}

function decodeReceipt(value: unknown): Receipt {
  const parsed = receiptSchema.safeParse(value);
  if (!parsed.success) throw new WinbinError('INTEGRITY_FAILURE', 'Release maintenance receipt fields are invalid.');
  const receipt = parsed.data;
  const identities = new Set<string>();
  for (const [index, release] of receipt.releases.entries()) {
    const identity = `${release.build}:${release.kb}`;
    const before = receipt.releases[index - 1];
    const buildOrder = before ? Number(before.build.split('.')[1]) - Number(release.build.split('.')[1]) : 0;
    const outOfOrder = before && (before.releaseDate < release.releaseDate ||
      (before.releaseDate === release.releaseDate && (buildOrder < 0 || (buildOrder === 0 && before.kb >= release.kb))));
    if (identities.has(identity) || outOfOrder) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Release maintenance rows are not in canonical order.');
    }
    identities.add(identity);
  }
  if (digest({ scope, releases: receipt.releases }) !== receipt.snapshotSha256) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Release maintenance snapshot does not match its rows.');
  }
  return receipt;
}

/** Offline worker projection. The trusted caller must have established the claim before acquiring a response. */
export function projectHostedReleaseCheck(claim: HostedReleaseClaim, bytes: Buffer, retrievedAt: string): Receipt {
  const claimSha256 = claimIdentity(claim);
  if (!utc.safeParse(retrievedAt).success || retrievedAt < claim.startedAt || retrievedAt >= claim.expiresAt) {
    throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Release maintenance response is outside its claim.');
  }
  if (bytes.length > 2 * 1024 * 1024) throw new WinbinError('RESOURCE_LIMIT', 'Release maintenance response exceeds 2 MiB.');
  const sourceSha256 = createHash('sha256').update(bytes).digest('hex');
  const snapshot = projectM3ReleaseHistory(bytes, { id: 'm3-release-history', url: h0Urls[0]!, sha256: sourceSha256,
    retrievedAt }, claim.sourceRevision);
  return decodeReceipt({ scope, claimSha256, sourceSha256, sourceBytes: bytes.length, retrievedAt,
    releases: snapshot.releases, snapshotSha256: snapshot.snapshotSha256 });
}

export function assertActiveReleaseClaim(claim: HostedReleaseClaim, activePolicySha256: string | null, now: string): void {
  claimIdentity(claim);
  if (activePolicySha256 !== claim.policySha256 || !utc.safeParse(now).success || now < claim.startedAt || now >= claim.expiresAt) {
    throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Release maintenance claim is no longer current.');
  }
}

/** Finalizer-side acceptance of the bounded worker result. The caller supplies the current protected policy identity. */
export function acceptHostedReleaseCheck(claim: HostedReleaseClaim, activePolicySha256: string | null,
  workerReceipt: string, previous: HostedReleaseCheck | null, now: string): HostedReleaseCheck {
  assertActiveReleaseClaim(claim, activePolicySha256, now);
  const expectedClaim = claimIdentity(claim);
  if (Buffer.byteLength(workerReceipt) > 16 * 1024) throw new WinbinError('RESOURCE_LIMIT', 'Release maintenance receipt exceeds 16 KiB.');
  let value: unknown;
  try { value = JSON.parse(workerReceipt) as unknown; }
  catch { throw new WinbinError('INTEGRITY_FAILURE', 'Release maintenance receipt is not JSON.'); }
  const receipt = decodeReceipt(value);
  if (receipt.claimSha256 !== expectedClaim || receipt.retrievedAt < claim.startedAt || receipt.retrievedAt > now ||
      (previous && receipt.retrievedAt <= previous.receipt.retrievedAt)) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Release maintenance response does not match the current claim.');
  }
  // A new authoritative check can succeed without an index-generation change.
  return { receipt, completedAt: now, lastChangedAt: previous?.receipt.snapshotSha256 === receipt.snapshotSha256
    ? previous.lastChangedAt : receipt.retrievedAt };
}

const stateSchema = z.object({
  schemaVersion: z.literal(1),
  scope: z.literal(scope),
  generation: z.number().int().min(0).max(1_000_000),
  previousDigest: hash.nullable(),
  phase: z.enum(['idle', 'checking', 'checked', 'failed']),
  claim: claimSchema.nullable(),
  lastCheck: z.object({ receipt: receiptSchema, completedAt: utc, lastChangedAt: utc }).strict().nullable(),
  failure: z.enum(['interrupted', 'worker-rejected']).nullable(),
}).strict();

export type HostedReleaseState = z.infer<typeof stateSchema>;

function releaseState(value: unknown): HostedReleaseState {
  const parsed = stateSchema.safeParse(value);
  if (!parsed.success) throw new WinbinError('INTEGRITY_FAILURE', 'Invalid release maintenance checkpoint.');
  const state = parsed.data;
  const root = state.phase === 'idle';
  if (root !== (state.generation === 0) || root !== (state.previousDigest === null) ||
      root !== (state.claim === null) || (root && state.lastCheck !== null) ||
      (state.phase === 'failed') !== (state.failure !== null) ||
      (state.phase === 'checked' && !state.lastCheck)) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Inconsistent release maintenance checkpoint.');
  }
  if (state.claim) claimIdentity(state.claim);
  if (state.lastCheck) {
    const receipt = decodeReceipt(state.lastCheck.receipt);
    if (state.lastCheck.lastChangedAt > receipt.retrievedAt || state.lastCheck.completedAt < receipt.retrievedAt ||
        (state.phase === 'checked' && receipt.claimSha256 !== claimIdentity(state.claim!)) ||
        (state.phase !== 'checked' && state.lastCheck.completedAt >= state.claim!.startedAt)) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Inconsistent release maintenance freshness.');
    }
  }
  return state;
}

export function encodeReleaseState(value: HostedReleaseState): Buffer {
  return Buffer.from(`${JSON.stringify(releaseState(value))}\n`);
}

export function decodeReleaseState(bytes: Buffer): HostedReleaseState {
  if (bytes.length > 16 * 1024) throw new WinbinError('RESOURCE_LIMIT', 'Release maintenance checkpoint exceeds 16 KiB.');
  let value: unknown;
  try { value = JSON.parse(bytes.toString('utf8')) as unknown; }
  catch { throw new WinbinError('INTEGRITY_FAILURE', 'Malformed release maintenance checkpoint.'); }
  const state = releaseState(value);
  if (!encodeReleaseState(state).equals(bytes)) throw new WinbinError('INTEGRITY_FAILURE', 'Noncanonical release maintenance checkpoint.');
  return state;
}

export function initialReleaseState(): HostedReleaseState {
  return { schemaVersion: 1, scope, generation: 0, previousDigest: null, phase: 'idle',
    claim: null, lastCheck: null, failure: null };
}

export function releaseStateDigest(state: HostedReleaseState): string {
  return createHash('sha256').update(encodeReleaseState(state)).digest('hex');
}

function nextReleaseState(previous: HostedReleaseState): HostedReleaseState {
  return { ...previous, generation: previous.generation + 1, previousDigest: releaseStateDigest(previous) };
}

/** Reserve the UTC slot before dispatch. A terminated owner does not restore that slot's request budget. */
export function claimReleaseState(previous: HostedReleaseState, claim: HostedReleaseClaim, activePolicySha256: string | null,
  priorOwnerTerminal = false): HostedReleaseState | null {
  claimIdentity(claim);
  if (activePolicySha256 !== claim.policySha256 || releaseStateDigest(previous) !== claim.predecessorSha256) {
    throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Release policy or durable predecessor differs from the claim.');
  }
  const previousDay = previous.claim?.startedAt.slice(0, 10);
  const day = claim.startedAt.slice(0, 10);
  if (previousDay && day < previousDay) throw new WinbinError('INVALID_INPUT', 'Release maintenance slot moved backwards.');
  if (day === previousDay) return null;
  if (previous.phase === 'checking' && !priorOwnerTerminal) {
    throw new WinbinError('RESOURCE_LIMIT', 'The previous release maintenance owner may still be active.');
  }
  return releaseState({ ...nextReleaseState(previous), phase: 'checking', claim, failure: null });
}

export function finishReleaseState(previous: HostedReleaseState, activePolicySha256: string | null,
  workerReceipt: string, now: string): HostedReleaseState {
  if (previous.phase !== 'checking' || !previous.claim) throw new WinbinError('INVALID_INPUT', 'No release claim to finalize.');
  return releaseState({ ...nextReleaseState(previous), phase: 'checked',
    lastCheck: acceptHostedReleaseCheck(previous.claim, activePolicySha256, workerReceipt, previous.lastCheck, now) });
}

export function failReleaseState(previous: HostedReleaseState, failure: NonNullable<HostedReleaseState['failure']>): HostedReleaseState {
  if (previous.phase !== 'checking') throw new WinbinError('INVALID_INPUT', 'No release claim to record as failed.');
  return releaseState({ ...nextReleaseState(previous), phase: 'failed', failure });
}

export function checkReleaseSuccessor(previous: HostedReleaseState, next: HostedReleaseState): void {
  // Readback validates shape. Live ownership and standing authority must be established by the trusted caller.
  const expected = next.phase === 'checking' && next.claim
    ? claimReleaseState(previous, next.claim, next.claim.policySha256, true)
    : next.phase === 'checked' && next.claim && next.lastCheck
      ? finishReleaseState(previous, next.claim.policySha256, JSON.stringify(next.lastCheck.receipt), next.lastCheck.completedAt)
      : next.phase === 'failed' && next.failure ? failReleaseState(previous, next.failure) : null;
  if (!expected || !encodeReleaseState(expected).equals(encodeReleaseState(next))) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Invalid release maintenance checkpoint transition.');
  }
}
