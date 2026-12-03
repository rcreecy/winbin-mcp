import { createHash } from 'node:crypto';
import { WinbinError } from './errors.js';
import type { ProposedReleaseBinding } from './publication-preparation.js';

export interface V2SigningInputs {
  reviewJson: string;
  approvedReviewSha256: string;
  releaseId: string;
  shardAssetId: string;
}
export interface CheckedV2SigningInputs {
  reviewBytes: Buffer;
  approvedReviewSha256: string;
  binding: ProposedReleaseBinding;
}

/** Exact public dispatch bytes, never shell text or proof of legal rights by themselves. */
export function checkV2SigningInputs(value: unknown, revision: string): CheckedV2SigningInputs {
  if (typeof revision !== 'string' || !/^[a-f0-9]{40}$/.test(revision) || !value || typeof value !== 'object' || Array.isArray(value)) {
    throw new WinbinError('INVALID_INPUT', 'Invalid v2 signing input.');
  }
  const input = value as Record<string, unknown>;
  const fields = ['reviewJson', 'approvedReviewSha256', 'releaseId', 'shardAssetId'];
  if (Object.keys(input).length !== fields.length || fields.some(field => !Object.hasOwn(input, field))) {
    throw new WinbinError('INVALID_INPUT', 'V2 signing requires exactly four string inputs.');
  }
  const { reviewJson, approvedReviewSha256, releaseId, shardAssetId } = input;
  if (typeof reviewJson !== 'string' || typeof approvedReviewSha256 !== 'string' || typeof releaseId !== 'string' || typeof shardAssetId !== 'string') {
    throw new WinbinError('INVALID_INPUT', 'V2 signing requires exactly four string inputs.');
  }
  // Bound before allocating/copying/parsing. Encoded aggregate cap leaves room below GitHub's input payload limit.
  if (Buffer.byteLength(reviewJson) > 32 * 1024) throw new WinbinError('RESOURCE_LIMIT', 'Review input exceeds 32 KiB.');
  if (!/^[a-f0-9]{64}$/.test(approvedReviewSha256) || !/^[1-9][0-9]{0,19}$/.test(releaseId) || !/^[1-9][0-9]{0,19}$/.test(shardAssetId)) {
    throw new WinbinError('INVALID_INPUT', 'Invalid v2 approval digest or proposed identities.');
  }
  if (Buffer.byteLength(JSON.stringify({ reviewJson, approvedReviewSha256, releaseId, shardAssetId })) > 48 * 1024) {
    throw new WinbinError('RESOURCE_LIMIT', 'Encoded signing inputs exceed 48 KiB.');
  }
  const reviewBytes = Buffer.from(reviewJson, 'utf8');
  if (createHash('sha256').update(reviewBytes).digest('hex') !== approvedReviewSha256) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Review input differs from the separately approved digest.');
  }
  let review: unknown;
  try { review = JSON.parse(reviewJson); }
  catch { throw new WinbinError('INVALID_INPUT', 'Review input must be valid JSON.'); }
  if (!review || typeof review !== 'object' || Array.isArray(review) ||
      (review as Record<string, unknown>).indexerRevision !== revision) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Review input must bind the exact checked-out indexer revision.');
  }
  return { reviewBytes, approvedReviewSha256, binding: { releaseId, shardAssetId } };
}

/** Additional build-side guard. The workflow independently restricts repo/ref and isolates signer permissions. */
export function requireV2SigningWorkflow(environment: Readonly<Record<string, string | undefined>>, revision: string): void {
  if (!/^[a-f0-9]{40}$/.test(revision) || environment.GITHUB_ACTIONS !== 'true' ||
      environment.GITHUB_EVENT_NAME !== 'workflow_dispatch' || environment.GITHUB_REPOSITORY !== 'rcreecy/winbin-mcp' ||
      environment.GITHUB_REPOSITORY_ID !== '1480954989' || environment.GITHUB_REF !== 'refs/heads/main' ||
      environment.GITHUB_SHA !== revision || environment.GITHUB_WORKFLOW_SHA !== revision ||
      environment.GITHUB_WORKFLOW_REF !== 'rcreecy/winbin-mcp/.github/workflows/publish-data.yml@refs/heads/main' ||
      environment.WINBIN_REPOSITORY_PRIVATE !== 'false' || environment.WINBIN_SIGNING_PROFILE !== 'v2-reviewed-candidate' ||
      typeof environment.GITHUB_OUTPUT !== 'string' || environment.GITHUB_OUTPUT.length < 1 ||
      environment.GITHUB_OUTPUT.length > 4096 || environment.GITHUB_OUTPUT.includes('\0')) {
    throw new WinbinError('INTEGRITY_FAILURE', 'V2 signing subject requires the fixed public main-branch manual workflow.');
  }
}
