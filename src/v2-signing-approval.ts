import { createHash } from 'node:crypto';
import { z } from 'zod';
import { WinbinError } from './errors.js';

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const revision = z.string().regex(/^[a-f0-9]{40}$/);
const id = z.string().regex(/^[1-9][0-9]{0,19}$/);
const utc = z.iso.datetime({ precision: 3 });
const maxReceiptBytes = 4096;

const signingAttempt = z.object({
  repositoryId: z.literal('1480954989'),
  workflowRef: z.literal('rcreecy/winbin-mcp/.github/workflows/publish-data.yml@refs/heads/main'),
  workflowSha: revision,
  profile: z.literal('v2-reviewed-candidate'),
  job: z.literal('attest'),
  subject: z.literal('catalog.json'),
  subjectSha256: sha,
  reviewSha256: sha,
  sourceRevision: revision,
  releaseId: id,
  shardAssetId: id,
  runId: id,
  runAttempt: z.number().int().positive(),
  requesterPrincipalId: id,
}).strict().refine(value => value.workflowSha === value.sourceRevision, 'Workflow and reviewed source must agree.');

const approvalObservation = z.object({
  environment: z.literal('v2-signing-approval'),
  environmentId: id,
  approvalRecordId: z.string().regex(/^[A-Za-z0-9._-]{1,128}$/),
  decision: z.literal('approved'),
  approverPrincipalId: id,
  bindingSha256: sha,
  approvedAt: utc,
  expiresAt: utc,
}).strict();

const approvalReceipt = z.object({
  schemaVersion: z.literal(1),
  attempt: signingAttempt,
  approval: approvalObservation,
}).strict();

const authorityPolicy = z.object({
  environmentId: id,
  reviewerPrincipalIds: z.array(id).min(1).max(6),
  maxValidityMs: z.number().int().positive(),
}).strict();

const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');

export interface V2ApprovalReservation {
  attemptKey: string;
  receiptSha256: string;
  expiresAt: string;
}

/** The observer, policy and atomic store must come from outside workflow dispatch input. */
export async function reserveV2SigningApproval(
  receiptBytes: Buffer | null,
  expectedAttempt: unknown,
  observedApproval: unknown,
  configuredPolicy: unknown,
  now: () => number,
  claimAttempt: (reservation: V2ApprovalReservation) => Promise<boolean>,
): Promise<V2ApprovalReservation> {
  if (!Buffer.isBuffer(receiptBytes) || receiptBytes.length < 1 || receiptBytes.length > maxReceiptBytes) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Bounded independent signing approval receipt required.');
  }
  let raw: unknown;
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(receiptBytes)); }
  catch { throw new WinbinError('INTEGRITY_FAILURE', 'Signing approval receipt must be canonical UTF-8 JSON.'); }
  const receipt = approvalReceipt.safeParse(raw);
  const expected = signingAttempt.safeParse(expectedAttempt);
  const observed = approvalObservation.safeParse(observedApproval);
  const policy = authorityPolicy.safeParse(configuredPolicy);
  if (!receipt.success || !expected.success || !observed.success || !policy.success ||
      !receiptBytes.equals(Buffer.from(JSON.stringify(receipt.data)))) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Signing approval and its independent context must be fully bound.');
  }
  const { attempt, approval } = receipt.data;
  if (JSON.stringify(attempt) !== JSON.stringify(expected.data) ||
      JSON.stringify(approval) !== JSON.stringify(observed.data) ||
      approval.bindingSha256 !== hash(JSON.stringify(attempt)) ||
      approval.environmentId !== policy.data.environmentId ||
      approval.approverPrincipalId === attempt.requesterPrincipalId ||
      !policy.data.reviewerPrincipalIds.includes(approval.approverPrincipalId)) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Signing approval authority or candidate binding differs.');
  }
  const approved = Date.parse(approval.approvedAt), expires = Date.parse(approval.expiresAt);
  const valid = () => {
    const current = now();
    return Number.isSafeInteger(current) && expires > approved && expires - approved <= policy.data.maxValidityMs &&
      current >= approved && current <= expires;
  };
  if (!valid()) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Signing approval is outside its validity window.');
  // One slot per run attempt, independent of approval reissue or subject substitution.
  const reservation = {
    attemptKey: hash(JSON.stringify([attempt.repositoryId, attempt.workflowRef, attempt.runId, attempt.runAttempt])),
    receiptSha256: hash(receiptBytes),
    expiresAt: approval.expiresAt,
  };
  let claimed: boolean;
  try { claimed = await claimAttempt({ ...reservation }); }
  catch { throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Signing approval reservation status is uncertain.'); }
  if (claimed !== true) {
    throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Signing approval attempt was already reserved or is unavailable.');
  }
  if (!valid()) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Signing approval expired during reservation.');
  return reservation;
}
