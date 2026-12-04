import { createHash, randomUUID } from 'node:crypto';
import { WinbinError } from './errors.js';
import { PublicationJournal } from './publication-journal.js';
import type { PublicationClaim, PublicationOwner } from './publication-journal.js';
import type { PublicationIntent } from './publication-preflight.js';
import { decodeStagingIntent, encodeStagingIntent } from './staging-intent.js';
import type { StagingIntent } from './staging-intent.js';
import { snapshotStagingPlan } from './staging-plan.js';
import type { PreparedStagingPlan } from './staging-plan.js';
import { snapshotStagingHandoff } from './staging-handoff.js';
import type { StagingHandoffEvidence } from './staging-handoff.js';

const HASH = /^[a-f0-9]{64}$/, COMMIT = /^[a-f0-9]{40}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const LIMIT = 8192, MAX_REVISION = 128;
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
interface Claim { claimId: string; owner: PublicationOwner; intent: StagingIntent }
interface FinalClaim { commit: string; claimId: string; intentSha256: string }
export interface StagingControl {
  schemaVersion: 1;
  scope: 'pre-id-data-1-staging-control';
  controlRevision: number;
  previousDigest: string | null;
  operationId: string;
  phase: 'idle' | 'reserved' | 'armed' | 'handoff-armed' | 'handed-off';
  claim: Claim | null;
  finalClaim: FinalClaim | null;
}
export interface StagingControlHead { commit: string; bytes: Buffer; parent: { commit: string; bytes: Buffer } | null }
/** Trusted exact-parent/digest CAS backend; no default storage, transport or mutation permission. */
export interface StagingControlStore {
  read(): Promise<StagingControlHead | null>;
  append(expected: { commit: string; digest: string } | null, bytes: Buffer): Promise<StagingControlHead>;
}
export interface StagingReservation { readonly claimId: string; readonly owner: Readonly<PublicationOwner> }
export interface StageAttempt { readonly phase: 'armed'; readonly claimId: string; readonly publicationAuthorized: false }
export interface StagingStatus { commit: string; record: StagingControl }
interface CheckedHead extends StagingControlHead { record: StagingControl }
interface Held { head: CheckedHead; plan: PreparedStagingPlan }
function integrity(message = 'Invalid staging control record or transition.'): never { throw new WinbinError('INTEGRITY_FAILURE', message); }
function exact(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function owner(value: unknown): PublicationOwner {
  if (!exact(value, ['runId', 'attempt']) || typeof value.runId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(value.runId) ||
      !Number.isSafeInteger(value.attempt) || (value.attempt as number) < 1 || (value.attempt as number) > 1000) return integrity();
  return { runId: value.runId, attempt: value.attempt as number };
}
function intent(value: unknown): StagingIntent { return decodeStagingIntent(encodeStagingIntent(value)); }
function validate(value: unknown): StagingControl {
  if (!exact(value, ['schemaVersion', 'scope', 'controlRevision', 'previousDigest', 'operationId', 'phase', 'claim', 'finalClaim'])) return integrity();
  if (value.schemaVersion !== 1) throw new WinbinError('INCOMPATIBLE_SCHEMA', 'Unsupported staging control schema.');
  if (value.scope !== 'pre-id-data-1-staging-control' || !Number.isSafeInteger(value.controlRevision) || (value.controlRevision as number) < 0 ||
      (value.controlRevision as number) > MAX_REVISION || typeof value.operationId !== 'string' || !UUID.test(value.operationId) ||
      !['idle', 'reserved', 'armed', 'handoff-armed', 'handed-off'].includes(value.phase as string) ||
      (value.controlRevision === 0 ? value.previousDigest !== null || value.phase !== 'idle' : typeof value.previousDigest !== 'string' || !HASH.test(value.previousDigest))) return integrity();
  let claim: Claim | null = null;
  if (value.claim !== null) {
    if (!exact(value.claim, ['claimId', 'owner', 'intent']) || typeof value.claim.claimId !== 'string' || !UUID.test(value.claim.claimId)) return integrity();
    claim = { claimId: value.claim.claimId, owner: owner(value.claim.owner), intent: intent(value.claim.intent) };
  }
  let finalClaim: FinalClaim | null = null;
  if (value.finalClaim !== null) {
    if (!exact(value.finalClaim, ['commit', 'claimId', 'intentSha256']) || typeof value.finalClaim.commit !== 'string' || !COMMIT.test(value.finalClaim.commit) ||
        typeof value.finalClaim.claimId !== 'string' || !UUID.test(value.finalClaim.claimId) || typeof value.finalClaim.intentSha256 !== 'string' || !HASH.test(value.finalClaim.intentSha256)) return integrity();
    finalClaim = { commit: value.finalClaim.commit, claimId: value.finalClaim.claimId, intentSha256: value.finalClaim.intentSha256 };
  }
  if ((value.phase === 'idle' ? claim !== null : claim === null) || (value.phase === 'handed-off' ? finalClaim === null : finalClaim !== null)) return integrity();
  return { schemaVersion: 1, scope: 'pre-id-data-1-staging-control', controlRevision: value.controlRevision as number,
    previousDigest: value.previousDigest as string | null, operationId: value.operationId,
    phase: value.phase as StagingControl['phase'], claim, finalClaim };
}
export function encodeStagingControl(value: unknown): Buffer {
  const bytes = Buffer.from(JSON.stringify(validate(value)) + '\n');
  if (bytes.length > LIMIT) throw new WinbinError('RESOURCE_LIMIT', 'Staging control exceeds 8 KiB.'); return bytes;
}
export function decodeStagingControl(bytes: Buffer): StagingControl {
  if (!Buffer.isBuffer(bytes) || !bytes.length) return integrity();
  if (bytes.length > LIMIT) throw new WinbinError('RESOURCE_LIMIT', 'Staging control exceeds 8 KiB.');
  let value: unknown; try { value = JSON.parse(bytes.toString('utf8')); } catch { return integrity(); }
  const record = validate(value); if (!encodeStagingControl(record).equals(bytes)) return integrity(); return record;
}
function transition(previous: StagingControl, next: StagingControl): void {
  if (next.controlRevision !== previous.controlRevision + 1 || next.previousDigest !== digest(encodeStagingControl(previous)) || next.operationId === previous.operationId ||
      !['idle:reserved', 'reserved:idle', 'reserved:armed', 'armed:handoff-armed', 'handoff-armed:handed-off'].includes(`${previous.phase}:${next.phase}`)) return integrity();
  if (previous.claim && next.claim && JSON.stringify(previous.claim) !== JSON.stringify(next.claim)) return integrity('Staging owner, nonce or intent changed within its reservation.');
}
function head(value: StagingControlHead): CheckedHead {
  if (!value || typeof value.commit !== 'string' || !COMMIT.test(value.commit)) return integrity();
  const record = decodeStagingControl(value.bytes), bytes = encodeStagingControl(record);
  let parent: StagingControlHead['parent'] = null;
  if (value.parent !== null) {
    if (!value.parent || typeof value.parent.commit !== 'string' || !COMMIT.test(value.parent.commit) || value.parent.commit === value.commit) return integrity();
    const previous = decodeStagingControl(value.parent.bytes); transition(previous, record);
    parent = { commit: value.parent.commit, bytes: encodeStagingControl(previous) };
  } else if (record.controlRevision !== 0) return integrity('Noninitial staging control requires its actual parent.');
  return { commit: value.commit, bytes, record, parent };
}
export function validateStagingControlHead(value: StagingControlHead): StagingControlHead {
  const checked = head(value); return { commit: checked.commit, bytes: checked.bytes, parent: checked.parent };
}
export function validateStagingControlAppend(previous: StagingControlHead | null, bytes: Buffer): Buffer {
  const next = decodeStagingControl(bytes); if (previous) transition(head(previous).record, next); else if (next.controlRevision !== 0) return integrity();
  return encodeStagingControl(next);
}
function status(value: CheckedHead): StagingStatus { return { commit: value.commit, record: decodeStagingControl(value.bytes) }; }
function finalDigest(value: PublicationIntent): string {
  return digest(Buffer.from(JSON.stringify([value.dataGeneration, value.expectedPublishedGeneration, value.sourceRevision, value.manifestSha256,
    value.reviewSha256, value.releaseId, value.assetSetSha256])));
}

/** Local coordination only. Armed/uncertain states never expire, cancel, retry, reset or permit HTTP mutation. */
export class StagingJournal {
  private readonly reservations = new WeakMap<StagingReservation, Held>();
  private readonly attempts = new WeakMap<StageAttempt, Held>();
  constructor(private readonly store: StagingControlStore) {
    if (!store || typeof store.read !== 'function' || typeof store.append !== 'function') throw new WinbinError('INVALID_INPUT', 'A trusted staging CAS backend is required.');
  }
  private async read(): Promise<CheckedHead | null> {
    try { const value = await this.store.read(); return value === null ? null : head(value); }
    catch (error) { throw new WinbinError(error instanceof WinbinError ? error.code : 'NETWORK_FAILURE', 'Staging control read failed safely.'); }
  }
  private async append(previous: CheckedHead | null, next: StagingControl): Promise<CheckedHead> {
    const bytes = validateStagingControlAppend(previous, encodeStagingControl(next));
    let result: CheckedHead;
    try { result = head(await this.store.append(previous ? { commit: previous.commit, digest: digest(previous.bytes) } : null, Buffer.from(bytes))); }
    catch (error) { throw new WinbinError(error instanceof WinbinError ? error.code : 'NETWORK_FAILURE', 'Staging CAS result is uncertain; inspect state before any further attempt.'); }
    if (!result.bytes.equals(bytes) || result.commit === previous?.commit || result.parent?.commit !== previous?.commit) return integrity('Staging CAS acknowledgement differs from its exact successor.');
    return result;
  }
  private next(previous: CheckedHead, phase: StagingControl['phase'], claim: Claim | null, finalClaim: FinalClaim | null = null): StagingControl {
    if (previous.record.controlRevision >= MAX_REVISION) throw new WinbinError('RESOURCE_LIMIT', 'Staging control revision budget exhausted; inspect without resetting.');
    return { schemaVersion: 1, scope: 'pre-id-data-1-staging-control', controlRevision: previous.record.controlRevision + 1,
      previousDigest: digest(previous.bytes), operationId: randomUUID(), phase, claim, finalClaim };
  }
  private currentPlan(held: Held): void {
    if (!encodeStagingIntent(snapshotStagingPlan(held.plan)).equals(encodeStagingIntent(held.head.record.claim!.intent))) return integrity('Current staging plan differs from the reserved intent.');
  }
  private async held(value: Held | undefined, phase: 'reserved' | 'armed'): Promise<Held> {
    if (!value) throw new WinbinError('UNSUPPORTED', 'A same-instance successful staging handle is required.');
    const current = await this.read();
    if (!current || current.commit !== value.head.commit || !current.bytes.equals(value.head.bytes) || current.record.phase !== phase) {
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Staging handle is stale or already consumed; inspect without retrying.');
    }
    return { head: current, plan: value.plan };
  }
  async initialize(): Promise<StagingStatus> {
    const current = await this.read(); return status(current ?? await this.append(null, { schemaVersion: 1, scope: 'pre-id-data-1-staging-control',
      controlRevision: 0, previousDigest: null, operationId: randomUUID(), phase: 'idle', claim: null, finalClaim: null }));
  }
  async status(): Promise<StagingStatus | null> { const current = await this.read(); return current ? status(current) : null; }
  async reserve(plan: PreparedStagingPlan, proposedOwner: PublicationOwner): Promise<StagingReservation> {
    const wanted = intent(snapshotStagingPlan(plan)), checkedOwner = owner(proposedOwner), current = await this.read();
    if (!current) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Initialize staging control before reserving.');
    if (current.record.phase !== 'idle') throw new WinbinError('RESOURCE_LIMIT', 'Staging is reserved or terminal; no automatic takeover is supported.');
    const checkPlan = () => {
      if (!encodeStagingIntent(snapshotStagingPlan(plan)).equals(encodeStagingIntent(wanted))) return integrity('Current staging plan differs from the reservation intent.');
    };
    checkPlan();
    const claim = { claimId: randomUUID(), owner: checkedOwner, intent: wanted };
    const next = await this.append(current, this.next(current, 'reserved', claim));
    checkPlan();
    const handle = Object.freeze({ claimId: claim.claimId, owner: Object.freeze({ ...checkedOwner }) });
    this.reservations.set(handle, { head: next, plan }); return handle;
  }
  async cancel(handle: StagingReservation): Promise<StagingStatus> {
    const held = await this.held(handle && this.reservations.get(handle), 'reserved');
    return status(await this.append(held.head, this.next(held.head, 'idle', null)));
  }
  async arm(handle: StagingReservation): Promise<StageAttempt> {
    const held = await this.held(handle && this.reservations.get(handle), 'reserved'); this.currentPlan(held);
    const armed = await this.append(held.head, this.next(held.head, 'armed', held.head.record.claim)); this.currentPlan(held);
    const attempt = Object.freeze({ phase: 'armed' as const, claimId: armed.record.claim!.claimId, publicationAuthorized: false as const });
    this.attempts.set(attempt, { head: armed, plan: held.plan }); return attempt;
  }
  async handoff(attempt: StageAttempt, finalJournal: PublicationJournal, refresh: () => Promise<StagingHandoffEvidence>): Promise<PublicationClaim> {
    if (!(finalJournal instanceof PublicationJournal) || typeof refresh !== 'function') throw new WinbinError('INVALID_INPUT', 'A trusted final journal and fresh handoff verifier are required.');
    const held = await this.held(attempt && this.attempts.get(attempt), 'armed'), started = performance.now(); this.currentPlan(held);
    let evidence: StagingHandoffEvidence;
    try { evidence = await refresh(); } catch (error) { throw new WinbinError(error instanceof WinbinError ? error.code : 'INTERNAL', 'Staging handoff verification failed safely.'); }
    const proof = snapshotStagingHandoff(evidence, started);
    const check = () => {
      this.currentPlan(held); const current = snapshotStagingHandoff(evidence, started);
      if (current.claimId !== held.head.record.claim!.claimId || !encodeStagingIntent(current.intent).equals(encodeStagingIntent(held.head.record.claim!.intent)) ||
          finalDigest(current.finalIntent) !== finalDigest(proof.finalIntent)) return integrity('Fresh handoff differs from the exact staging reservation.');
    };
    check();
    const armed = await this.append(held.head, this.next(held.head, 'handoff-armed', held.head.record.claim)); check();
    const finalHandle = await finalJournal.claim(proof.finalIntent, held.head.record.claim!.owner); check();
    const final = await finalJournal.status();
    if (!final || final.record.phase !== 'claimed' || final.record.claim?.claimId !== finalHandle.claimId ||
        finalDigest(final.record.claim.intent) !== finalDigest(proof.finalIntent) || JSON.stringify(final.record.claim.owner) !== JSON.stringify(held.head.record.claim!.owner)) {
      return integrity('Final publication claim could not be independently confirmed; inspect both journals.');
    }
    const completed = await this.append(armed, this.next(armed, 'handed-off', armed.record.claim,
      { commit: final.commit, claimId: finalHandle.claimId, intentSha256: finalDigest(proof.finalIntent) })); check();
    const confirmed = await finalJournal.status();
    if (!confirmed || confirmed.commit !== final.commit || confirmed.record.phase !== 'claimed' || confirmed.record.claim?.claimId !== finalHandle.claimId) {
      return integrity('Final claim changed during staging handoff; inspect both journals.');
    }
    check();
    if (completed.record.phase !== 'handed-off') return integrity();
    return finalHandle;
  }
}
