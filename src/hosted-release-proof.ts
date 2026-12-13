import { z } from 'zod';
import { WinbinError } from './errors.js';
import { encodeReleaseState, releaseStateDigest } from './hosted-release-check.js';
import type { HostedReleaseState } from './hosted-release-check.js';

const isRun = /^[1-9][0-9]{0,19}$/u;
const hex = /^[a-f0-9]{64}$/u;
const revision = z.string().regex(/^[a-f0-9]{40}$/u);
const runSchema = z.object({
  id: z.number().int().positive(), head_sha: revision, head_branch: z.literal('main'),
  path: z.literal('.github/workflows/maintenance.yml'), run_attempt: z.literal(1),
  event: z.literal('schedule'), status: z.literal('completed'), conclusion: z.literal('success'),
});
const jobsSchema = z.object({ jobs: z.array(z.object({
  id: z.number().int().positive(), name: z.string(), conclusion: z.string(),
  started_at: z.iso.datetime().nullable(), completed_at: z.iso.datetime().nullable(),
})).max(12) });
const phases = ['release-claim', 'release-worker', 'release-finalize'] as const;

function invalid(): never {
  throw new WinbinError('INTEGRITY_FAILURE', 'Scheduled run and current release checkpoint do not establish the same completed check.');
}

/** Read-only acceptance evidence for one scheduled run at its current durable head. */
export function verifyScheduledReleaseProof(runId: string, expectedPolicySha256: string, metadata: unknown, jobs: unknown,
  stored: { commit: string; checkpoint: HostedReleaseState } | null) {
  const run = runSchema.safeParse(metadata);
  const listed = jobsSchema.safeParse(jobs);
  if (!isRun.test(runId) || !hex.test(expectedPolicySha256) || !run.success || !listed.success || !stored ||
      !revision.safeParse(stored.commit).success || String(run.data.id) !== runId) return invalid();
  encodeReleaseState(stored.checkpoint);
  const { phase, claim, lastCheck } = stored.checkpoint;
  if (phase !== 'checked' || !claim || !lastCheck || claim.policySha256 !== expectedPolicySha256 ||
      claim.owner.runId !== runId || claim.owner.attempt !== 1 || claim.sourceRevision !== run.data.head_sha) return invalid();
  const confirmed = phases.map(name => {
    const matches = listed.data.jobs.filter(job => job.name === name);
    const job = matches[0];
    if (matches.length !== 1 || !job || job.conclusion !== 'success' || !job.started_at || !job.completed_at) return invalid();
    const startedAt = Date.parse(job.started_at);
    const completedAt = Date.parse(job.completed_at) + 999;
    if (!Number.isFinite(startedAt) || !Number.isFinite(completedAt) || startedAt > completedAt) return invalid();
    return { id: job.id, name, startedAt, completedAt };
  });
  if (listed.data.jobs.some(job => !phases.some(name => name === job.name) && job.conclusion !== 'skipped')) return invalid();
  const [claimJob, workerJob, finalizeJob] = confirmed;
  const inJob = (value: string, job: (typeof confirmed)[number]) =>
    Date.parse(value) >= job.startedAt && Date.parse(value) <= job.completedAt;
  if (!inJob(claim.startedAt, claimJob!) || !inJob(lastCheck.receipt.retrievedAt, workerJob!) ||
      !inJob(lastCheck.completedAt, finalizeJob!)) return invalid();
  return {
    scope: lastCheck.receipt.scope, runId, sourceRevision: claim.sourceRevision, policySha256: claim.policySha256,
    head: stored.commit, checkpointSha256: releaseStateDigest(stored.checkpoint),
    jobs: confirmed.map(({ id, name }) => ({ id, name })), day: claim.startedAt.slice(0, 10),
    retrievedAt: lastCheck.receipt.retrievedAt, checkedAt: lastCheck.completedAt, lastChangedAt: lastCheck.lastChangedAt,
    sourceSha256: lastCheck.receipt.sourceSha256, sourceBytes: lastCheck.receipt.sourceBytes,
    snapshotSha256: lastCheck.receipt.snapshotSha256, vendorDeclarations: lastCheck.receipt.releases.length,
    packageDenominator: null, publicationVerified: false,
  };
}
