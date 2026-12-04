import { createHash, randomUUID } from 'node:crypto';
import { WinbinError } from './errors.js';
import { snapshotPublicationPreflight, snapshotPublishedPublication } from './publication-preflight.js';
import type { PublicationIntent, PublicationPreflight, PublishedPublicationEvidence } from './publication-preflight.js';

const LIMIT = 8192;
const MAX_REVISION = 128;
const HASH = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export interface PublicationOwner { runId: string; attempt: number }
interface Claim { claimId: string; owner: PublicationOwner; intent: PublicationIntent }
export interface PublicationControl {
  schemaVersion: 1;
  scope: 'final-data-1-publication';
  controlRevision: number;
  previousDigest: string | null;
  operationId: string;
  phase: 'idle' | 'claimed' | 'armed' | 'published';
  publishedGeneration: 0 | 1;
  claim: Claim | null;
  publishedProofSha256: string | null;
}
export interface PublicationControlHead {
  commit: string;
  bytes: Buffer;
  parent: { commit: string; bytes: Buffer } | null;
}
/** Trusted durable CAS backend. No default remote adapter or M3 branch reuse. */
export interface PublicationControlStore {
  read(): Promise<PublicationControlHead | null>;
  append(expected: { commit: string; digest: string } | null, bytes: Buffer): Promise<PublicationControlHead>;
}
export interface PublicationClaim {
  readonly claimId: string;
  readonly owner: Readonly<PublicationOwner>;
  readonly intent: Readonly<PublicationIntent>;
}
export interface PublicationControlStatus { commit: string; record: PublicationControl }
interface CheckedHead extends PublicationControlHead { record: PublicationControl }
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
function integrity(message: string): never { throw new WinbinError('INTEGRITY_FAILURE', message); }
function exact(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function owner(value: unknown): PublicationOwner {
  if (!exact(value, ['runId', 'attempt']) || typeof value.runId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(value.runId) ||
      !Number.isSafeInteger(value.attempt) || (value.attempt as number) < 1 || (value.attempt as number) > 1000) return integrity('Invalid publication coordination owner.');
  return { runId: value.runId, attempt: value.attempt as number };
}
function intent(value: unknown): PublicationIntent {
  if (!exact(value, ['dataGeneration', 'expectedPublishedGeneration', 'sourceRevision', 'manifestSha256', 'reviewSha256', 'releaseId', 'assetSetSha256']) ||
      value.dataGeneration !== 1 || value.expectedPublishedGeneration !== 0 || typeof value.sourceRevision !== 'string' || !COMMIT.test(value.sourceRevision) ||
      typeof value.releaseId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(value.releaseId) ||
      ['manifestSha256', 'reviewSha256', 'assetSetSha256'].some(key => typeof value[key] !== 'string' || !HASH.test(value[key] as string))) {
    return integrity('Invalid first-generation publication intent.');
  }
  return { dataGeneration: 1, expectedPublishedGeneration: 0, sourceRevision: value.sourceRevision,
    manifestSha256: value.manifestSha256 as string, reviewSha256: value.reviewSha256 as string,
    releaseId: value.releaseId, assetSetSha256: value.assetSetSha256 as string };
}
function validate(value: unknown): PublicationControl {
  if (!exact(value, ['schemaVersion', 'scope', 'controlRevision', 'previousDigest', 'operationId', 'phase', 'publishedGeneration', 'claim', 'publishedProofSha256'])) {
    return integrity('Unsupported publication control fields.');
  }
  if (value.schemaVersion !== 1) throw new WinbinError('INCOMPATIBLE_SCHEMA', 'Unsupported publication control schema.');
  if (value.scope !== 'final-data-1-publication' || !Number.isSafeInteger(value.controlRevision) || (value.controlRevision as number) < 0 ||
      (value.controlRevision as number) > MAX_REVISION || typeof value.operationId !== 'string' || !UUID.test(value.operationId) ||
      !['idle', 'claimed', 'armed', 'published'].includes(value.phase as string) ||
      (value.controlRevision === 0 ? value.previousDigest !== null : typeof value.previousDigest !== 'string' || !HASH.test(value.previousDigest))) {
    return integrity('Invalid publication control metadata.');
  }
  let claim: Claim | null = null;
  if (value.claim !== null) {
    if (!exact(value.claim, ['claimId', 'owner', 'intent']) || typeof value.claim.claimId !== 'string' || !UUID.test(value.claim.claimId)) return integrity('Invalid publication claim.');
    claim = { claimId: value.claim.claimId, owner: owner(value.claim.owner), intent: intent(value.claim.intent) };
  }
  if ((value.phase === 'idle' ? claim !== null : claim === null) || (value.controlRevision === 0 && value.phase !== 'idle') ||
      (value.phase === 'published' ? value.publishedGeneration !== 1 || typeof value.publishedProofSha256 !== 'string' || !HASH.test(value.publishedProofSha256) :
        value.publishedGeneration !== 0 || value.publishedProofSha256 !== null)) return integrity('Publication control phase is inconsistent.');
  return { schemaVersion: 1, scope: 'final-data-1-publication', controlRevision: value.controlRevision as number,
    previousDigest: value.previousDigest as string | null, operationId: value.operationId, phase: value.phase as PublicationControl['phase'],
    publishedGeneration: value.publishedGeneration as 0 | 1, claim, publishedProofSha256: value.publishedProofSha256 as string | null };
}
export function encodePublicationControl(value: unknown): Buffer {
  const bytes = Buffer.from(JSON.stringify(validate(value)) + '\n');
  if (bytes.length > LIMIT) throw new WinbinError('RESOURCE_LIMIT', 'Publication control exceeds 8 KiB.');
  return bytes;
}
export function decodePublicationControl(bytes: Buffer): PublicationControl {
  if (!Buffer.isBuffer(bytes) || !bytes.length) return integrity('Invalid publication control bytes.');
  if (bytes.length > LIMIT) throw new WinbinError('RESOURCE_LIMIT', 'Publication control exceeds 8 KiB.');
  let value: unknown;
  try { value = JSON.parse(bytes.toString('utf8')); } catch { return integrity('Publication control JSON is malformed.'); }
  const checked = validate(value);
  if (!encodePublicationControl(checked).equals(bytes)) return integrity('Publication control is not canonical.');
  return checked;
}
function transition(previous: PublicationControl, next: PublicationControl): void {
  if (next.controlRevision !== previous.controlRevision + 1 || next.previousDigest !== digest(encodePublicationControl(previous)) ||
      next.operationId === previous.operationId) return integrity('Publication successor does not bind its exact predecessor.');
  const phase = `${previous.phase}:${next.phase}`;
  if (!['idle:claimed', 'claimed:idle', 'claimed:armed', 'armed:published'].includes(phase)) return integrity('Publication phase transition is forbidden.');
  if ((phase === 'claimed:armed' || phase === 'armed:published') && JSON.stringify(previous.claim) !== JSON.stringify(next.claim)) {
    return integrity('Publication owner, nonce or intent changed within its claim.');
  }
}
function head(value: PublicationControlHead): CheckedHead {
  if (!value || !COMMIT.test(value.commit) || !Buffer.isBuffer(value.bytes)) return integrity('Invalid publication control head.');
  const record = decodePublicationControl(value.bytes), bytes = encodePublicationControl(record);
  let parent: PublicationControlHead['parent'] = null;
  if (value.parent !== null) {
    if (!value.parent || !COMMIT.test(value.parent.commit) || value.parent.commit === value.commit) return integrity('Invalid publication control parent.');
    const previous = decodePublicationControl(value.parent.bytes);
    transition(previous, record); parent = { commit: value.parent.commit, bytes: encodePublicationControl(previous) };
  } else if (record.controlRevision !== 0) return integrity('Noninitial publication control is missing its parent.');
  return { commit: value.commit, bytes, record, parent };
}
function status(value: CheckedHead): PublicationControlStatus { return { commit: value.commit, record: decodePublicationControl(value.bytes) }; }

/** Bounded defensive validation for trusted backend implementations; no state or permission is created. */
export function validatePublicationControlHead(value: PublicationControlHead): PublicationControlHead {
  const checked = head(value);
  return { commit: checked.commit, bytes: checked.bytes, parent: checked.parent };
}
export function validatePublicationControlAppend(previous: PublicationControlHead | null, bytes: Buffer): Buffer {
  const next = decodePublicationControl(bytes);
  if (previous) transition(head(previous).record, next);
  else if (next.controlRevision !== 0) return integrity('Publication control must start with the initial idle record.');
  return encodePublicationControl(next);
}

/** Cooperating-writer serialization for final publication only. No release mutation or permission is implemented. */
export class PublicationJournal {
  private readonly handles = new WeakMap<PublicationClaim, CheckedHead>();
  constructor(private readonly store: PublicationControlStore) {
    if (!store || typeof store.read !== 'function' || typeof store.append !== 'function') throw new WinbinError('INVALID_INPUT', 'A durable publication CAS backend is required.');
  }
  private async read(): Promise<CheckedHead | null> {
    try { const value = await this.store.read(); return value === null ? null : head(value); }
    catch (error) { throw error instanceof WinbinError ? error : new WinbinError('NETWORK_FAILURE', 'Publication control read failed safely.'); }
  }
  private async verify<T>(refresh: () => Promise<T>): Promise<T> {
    try { return await refresh(); }
    catch (error) { throw error instanceof WinbinError ? error : new WinbinError('INTERNAL', 'Publication verification callback failed safely.'); }
  }
  private async append(previous: CheckedHead | null, next: PublicationControl): Promise<CheckedHead> {
    const bytes = encodePublicationControl(next);
    if (previous) transition(previous.record, next);
    else if (next.controlRevision !== 0) return integrity('Publication control must start with the initial idle record.');
    let result: CheckedHead;
    try { result = head(await this.store.append(previous ? { commit: previous.commit, digest: digest(previous.bytes) } : null, Buffer.from(bytes))); }
    catch (error) { throw error instanceof WinbinError ? error : new WinbinError('NETWORK_FAILURE', 'Publication CAS result is uncertain; inspect control state before retrying.'); }
    if (!result.bytes.equals(bytes) || result.commit === previous?.commit || result.parent?.commit !== previous?.commit) {
      return integrity('Publication CAS acknowledgement does not match its exact successor.');
    }
    return result;
  }
  private successor(previous: CheckedHead, phase: PublicationControl['phase'], claim: Claim | null, proof: string | null = null): PublicationControl {
    if (previous.record.controlRevision >= MAX_REVISION) throw new WinbinError('RESOURCE_LIMIT', 'Publication control revision budget exhausted; inspect history without resetting it.');
    return { schemaVersion: 1, scope: 'final-data-1-publication', controlRevision: previous.record.controlRevision + 1,
      previousDigest: digest(previous.bytes), operationId: randomUUID(), phase, publishedGeneration: phase === 'published' ? 1 : 0,
      claim, publishedProofSha256: proof };
  }
  async initialize(): Promise<PublicationControlStatus> {
    const current = await this.read();
    return status(current ?? await this.append(null, { schemaVersion: 1, scope: 'final-data-1-publication', controlRevision: 0,
      previousDigest: null, operationId: randomUUID(), phase: 'idle', publishedGeneration: 0, claim: null, publishedProofSha256: null }));
  }
  async status(): Promise<PublicationControlStatus | null> { const current = await this.read(); return current ? status(current) : null; }
  async claim(proposed: PublicationIntent, proposedOwner: PublicationOwner): Promise<PublicationClaim> {
    const checkedIntent = intent(proposed), checkedOwner = owner(proposedOwner), current = await this.read();
    if (!current) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Initialize publication control before claiming.');
    if (current.record.phase === 'published') throw new WinbinError('UNSUPPORTED', 'Data-1 publication is already recorded; no reset or second generation is supported here.');
    if (current.record.phase !== 'idle') throw new WinbinError('RESOURCE_LIMIT', 'Publication is already claimed or armed; no automatic takeover is permitted.');
    const claim: Claim = { claimId: randomUUID(), owner: checkedOwner, intent: checkedIntent };
    const next = await this.append(current, this.successor(current, 'claimed', claim));
    const handle = Object.freeze({ claimId: claim.claimId, owner: Object.freeze({ ...checkedOwner }), intent: Object.freeze({ ...checkedIntent }) });
    this.handles.set(handle, next); return handle;
  }
  private async held(handle: PublicationClaim): Promise<CheckedHead> {
    const expected = handle && this.handles.get(handle);
    if (!expected) throw new WinbinError('UNSUPPORTED', 'A same-instance successful claim handle is required.');
    const current = await this.read();
    if (!current || current.commit !== expected.commit || digest(current.bytes) !== digest(expected.bytes) || current.record.phase !== 'claimed') {
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Publication claim is stale or already armed; do not reissue a mutation.');
    }
    return current;
  }
  async cancel(handle: PublicationClaim): Promise<PublicationControlStatus> {
    const current = await this.held(handle);
    return status(await this.append(current, this.successor(current, 'idle', null)));
  }
  async arm(handle: PublicationClaim, refresh: () => Promise<PublicationPreflight>): Promise<{ phase: 'armed'; controlCommit: string; publicationAuthorized: false }> {
    if (typeof refresh !== 'function') throw new WinbinError('INVALID_INPUT', 'A fresh preflight callback is required.');
    const current = await this.held(handle), started = performance.now();
    const report = await this.verify(refresh), checked = snapshotPublicationPreflight(report, started);
    if (JSON.stringify(checked) !== JSON.stringify(current.record.claim!.intent)) return integrity('Fresh preflight differs from the reserved publication intent.');
    const armed = await this.append(current, this.successor(current, 'armed', current.record.claim));
    // If eligibility expires during CAS, leave the durable armed marker intact and return no usable result.
    snapshotPublicationPreflight(report, started);
    return Object.freeze({ phase: 'armed', controlCommit: armed.commit, publicationAuthorized: false });
  }
  async reconcilePublished(refresh: () => Promise<PublishedPublicationEvidence>): Promise<{ recorded: boolean; snapshot: PublicationControlStatus; publicationAuthorized: false }> {
    if (typeof refresh !== 'function') throw new WinbinError('INVALID_INPUT', 'Fresh immutable publication verification is required.');
    const current = await this.read();
    if (!current) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Publication control is unavailable.');
    if (current.record.phase === 'published') return { recorded: false, snapshot: status(current), publicationAuthorized: false };
    if (current.record.phase !== 'armed') throw new WinbinError('UNSUPPORTED', 'Only an armed publication can be reconciled.');
    const started = performance.now(), proof = snapshotPublishedPublication(await this.verify(refresh), started);
    if (JSON.stringify(proof.intent) !== JSON.stringify(current.record.claim!.intent)) return integrity('Immutable publication differs from the armed intent.');
    const next = await this.append(current, this.successor(current, 'published', current.record.claim, proof.proofSha256));
    return { recorded: true, snapshot: status(next), publicationAuthorized: false };
  }
}
