import { createHash } from 'node:crypto';
import { WinbinError } from './errors.js';
import { captureLocalBundle } from './shard.js';
import type { LocalBundle } from './shard.js';
import { capturePublicationDocuments, validateStagingInputs } from './publication-manifest.js';
import { preparePublication, snapshotPreparedPublication, verifyPublicationLocalSource } from './publication-preparation.js';
import type { PreparedPublication, ProposedReleaseBinding } from './publication-preparation.js';
import { decodeStagingIntent, encodeStagingIntent } from './staging-intent.js';
import type { StagingIntent } from './staging-intent.js';

export interface PreparedStagingPlan { phase: 'local-staging-plan'; publicationAuthorized: false; intent: StagingIntent }
interface Origin { bundle: LocalBundle; documents: ReadonlyMap<string, Buffer>; intent: Buffer; approval: string }
const origins = new WeakMap<PreparedStagingPlan, Origin>();
const sealed = new WeakMap<PreparedPublication, PreparedStagingPlan>();
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function origin(plan: PreparedStagingPlan): Origin {
  const captured = plan && origins.get(plan);
  if (!captured) throw new WinbinError('UNSUPPORTED', 'A same-runtime validated pre-ID staging plan is required.');
  if (plan.phase !== 'local-staging-plan' || plan.publicationAuthorized !== false || !encodeStagingIntent(plan.intent).equals(captured.intent)) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Staging plan changed after local validation.');
  }
  validateStagingInputs(captured.bundle.catalogBytes, captured.documents, captured.approval, new Date().toISOString());
  return captured;
}
/** Offline-only pre-ID preparation. No release/asset IDs or fictional envelope are constructed. */
export async function prepareStagingPlan(bundle: LocalBundle, documents: ReadonlyMap<string, Buffer>, scratchRoot: string,
  approvedReviewSha256: string | null = null): Promise<PreparedStagingPlan> {
  if (approvedReviewSha256 === null) throw new WinbinError('UNSUPPORTED', 'Staging requires a separately approved rights-review digest.');
  const capturedBundle = captureLocalBundle(bundle), capturedDocuments = capturePublicationDocuments(documents);
  const checked = validateStagingInputs(capturedBundle.catalogBytes, capturedDocuments, approvedReviewSha256, new Date().toISOString());
  await verifyPublicationLocalSource(capturedBundle, capturedDocuments, scratchRoot);
  validateStagingInputs(capturedBundle.catalogBytes, capturedDocuments, approvedReviewSha256, new Date().toISOString());
  const intent = encodeStagingIntent({ schemaVersion: 1, scope: 'pre-id-data-1-staging', dataGeneration: 1, expectedPublishedGeneration: 0,
    sourceRevision: checked.dataset.generator.revision, localCatalogSha256: digest(capturedBundle.catalogBytes), reviewSha256: approvedReviewSha256,
    policyVersion: 1, shard: checked.dataset.shards[0], documents: checked.documents });
  const plan: PreparedStagingPlan = { phase: 'local-staging-plan', publicationAuthorized: false, intent: decodeStagingIntent(intent) };
  origins.set(plan, { bundle: capturedBundle, documents: capturedDocuments, intent, approval: approvedReviewSha256 }); return plan;
}
export function snapshotStagingPlan(plan: PreparedStagingPlan): StagingIntent { return decodeStagingIntent(origin(plan).intent); }

/** IDs are structural proposals only. Actual owned API bytes and provenance must still pass fresh handoff preflight. */
export async function sealStagingCandidate(plan: PreparedStagingPlan, binding: ProposedReleaseBinding, scratchRoot: string): Promise<PreparedPublication> {
  const captured = origin(plan);
  const candidate = await preparePublication(captured.bundle, captured.documents, binding, scratchRoot, captured.approval);
  origin(plan); sealed.set(candidate, plan); return candidate;
}
export function matchStagingCandidate(plan: PreparedStagingPlan, candidate: PreparedPublication): void {
  origin(plan);
  if (sealed.get(candidate) !== plan) throw new WinbinError('UNSUPPORTED', 'The candidate must be sealed from this same-runtime staging plan.');
  snapshotPreparedPublication(candidate);
}
