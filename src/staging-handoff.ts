import { WinbinError } from './errors.js';
import { preflightPublication, snapshotPublicationPreflight } from './publication-preflight.js';
import type { PublicationIntent, PublicationPreflight, PublicationPreflightOptions, PublicationPreflightSource } from './publication-preflight.js';
import type { PreparedPublication } from './publication-preparation.js';
import type { ProvenanceExecutor } from './provenance.js';
import { matchStagingCandidate, snapshotStagingPlan } from './staging-plan.js';
import type { PreparedStagingPlan } from './staging-plan.js';
import type { StagingIntent } from './staging-intent.js';

export interface StagingHandoffEvidence { readonly phase: 'verified-owned-staging'; readonly publicationAuthorized: false }
const proofs = new WeakMap<StagingHandoffEvidence, { plan: PreparedStagingPlan; report: PublicationPreflight; claimId: string }>();
/** Public coordination marker only, never a credential or a compromised-publisher defense. */
export function stagingOwnerMarker(claimId: string): string {
  if (typeof claimId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(claimId)) {
    throw new WinbinError('INVALID_INPUT', 'Invalid staging claim identity.');
  }
  return `winbin-mcp:staging:${claimId}`;
}
/** Trusted source/verifier seams only. Performs reads; callers cannot turn supplied JSON into handoff evidence. */
export async function verifyStagingHandoff(plan: PreparedStagingPlan, candidate: PreparedPublication, claimId: string,
  source: PublicationPreflightSource, options: PublicationPreflightOptions, executeTestSeam?: ProvenanceExecutor): Promise<StagingHandoffEvidence> {
  matchStagingCandidate(plan, candidate); const marker = stagingOwnerMarker(claimId);
  const report = await preflightPublication(candidate, {
    readRepository: () => source.readRepository(), readImmutablePolicy: () => source.readImmutablePolicy(), readTag: () => source.readTag(),
    readAsset: (id, maximum) => source.readAsset(id, maximum),
    readDraft: async id => {
      const value = await source.readDraft(id);
      if (!value || typeof value !== 'object' || (value as Record<string, unknown>).body !== marker) {
        throw new WinbinError('INTEGRITY_FAILURE', 'Draft does not carry the reserved staging claim marker.');
      }
      return value;
    },
  }, options, executeTestSeam);
  snapshotStagingPlan(plan);
  const proof: StagingHandoffEvidence = Object.freeze({ phase: 'verified-owned-staging', publicationAuthorized: false });
  proofs.set(proof, { plan, report, claimId }); return proof;
}
export function snapshotStagingHandoff(proof: StagingHandoffEvidence, minimumStartedAt: number): { intent: StagingIntent; finalIntent: PublicationIntent; claimId: string } {
  const captured = proof && proofs.get(proof);
  if (!captured) throw new WinbinError('UNSUPPORTED', 'A same-runtime fresh owned-staging proof is required.');
  return { intent: snapshotStagingPlan(captured.plan), finalIntent: snapshotPublicationPreflight(captured.report, minimumStartedAt), claimId: captured.claimId };
}
