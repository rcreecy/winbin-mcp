import { appendFile } from 'node:fs/promises';
import { WinbinError } from '../src/errors.js';
import { claimHostedRelease, finalizeHostedRelease } from '../src/hosted-maintenance.js';
import { initialReleaseState, releaseStateDigest } from '../src/hosted-release-check.js';
import { readActiveReleasePolicy, releaseClaimDeadline, releaseWorkflowContext } from '../src/hosted-release-policy.js';
import { createHostedReleaseWorker } from '../src/hosted-release-worker.js';
import { githubControlRequest, HostedReleaseStore } from '../src/hosted-store.js';

const utc = () => new Date().toISOString();
const publicRead = (method: 'GET' | 'POST' | 'PATCH', path: string) => {
  if (method !== 'GET') throw new WinbinError('INVALID_INPUT', 'Expected a read-only release request.');
  return githubControlRequest(method, path, undefined, '');
};

async function output(key: 'head' | 'status' | 'receipt', value: string) {
  const path = process.env.GITHUB_OUTPUT;
  if (!path || path.length > 4096 || /[\r\n]/u.test(value) || Buffer.byteLength(value) > 16 * 1024) {
    throw new WinbinError('INVALID_INPUT', 'Invalid bounded release workflow output.');
  }
  await appendFile(path, `${key}=${value}\n`);
}

async function run() {
  const [phase, optIn] = process.argv.slice(2);
  if (process.argv.length !== 4 || optIn !== '--live' ||
      (phase !== 'claim' && phase !== 'worker' && phase !== 'finalize' && phase !== 'policy')) {
    throw new WinbinError('INVALID_INPUT', 'Invalid release maintenance phase.');
  }
  const context = releaseWorkflowContext(process.env);
  const expected = process.env.WINBIN_M3_RELEASE_POLICY_SHA256 ?? '';
  const readPolicy = () => readActiveReleasePolicy(publicRead, expected, utc());
  const requirePolicy = async () => {
    const active = await readPolicy();
    if (!active) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Reviewed release maintenance policy is inactive.');
    return active;
  };
  const credential = process.env.GH_TOKEN;
  const installationId = process.env.WINBIN_M3_RELEASE_WRITER_INSTALLATION_ID ?? '';
  if (phase !== 'worker' && (!/^[A-Za-z0-9._-]{1,80}$/u.test(process.env.WINBIN_M3_RELEASE_WRITER_CLIENT_ID ?? '') ||
      !/^[1-9][0-9]{0,19}$/u.test(installationId))) {
    throw new WinbinError('INVALID_INPUT', 'The exact release writer application and installation must be pinned.');
  }
  if (phase === 'worker' || phase === 'policy') {
    if (credential) throw new WinbinError('INVALID_INPUT', 'Release worker and policy checks require a read-only context.');
  } else if (!credential || process.env.RELEASE_ACTUAL_INSTALLATION_ID !== installationId) {
    throw new WinbinError('INVALID_INPUT', 'Release control jobs require the reviewed App installation token.');
  }
  if (phase === 'policy') {
    await requirePolicy();
    return;
  }

  let deadline: string | null = null;
  const store = new HostedReleaseStore(async (method, path, body) => {
    if (method !== 'GET') {
      if (phase === 'worker') throw new WinbinError('INVALID_INPUT', 'Release worker cannot write control state.');
      await requirePolicy();
      if (!deadline || utc() >= deadline) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Release control write exceeds the claim deadline.');
    }
    return githubControlRequest(method, path, body, credential ?? '');
  });

  if (phase === 'claim') {
    // Reread protected state between a terminal-owner recovery and the new daily reservation.
    for (const recoveryPass of [false, true]) {
      const policy = await requirePolicy();
      const predecessor = (await store.read())?.checkpoint ?? initialReleaseState();
      const startedAt = utc();
      deadline = releaseClaimDeadline(startedAt, policy.expiresAt);
      const claim = { ...context, policySha256: policy.sha256, predecessorSha256: releaseStateDigest(predecessor),
        startedAt, expiresAt: deadline };
      const outcome = await claimHostedRelease(store, claim, policy.sha256, startedAt);
      if (outcome.status === 'recovered' && !recoveryPass) continue;
      await output('status', outcome.status);
      if (outcome.stored) await output('head', outcome.stored.commit);
      console.log(JSON.stringify({ phase, status: outcome.status, head: outcome.stored?.commit ?? null,
        slot: outcome.stored?.checkpoint.claim?.startedAt.slice(0, 10) ?? null }));
      return;
    }
  }
  const head = process.env.RELEASE_CLAIM_HEAD ?? '';
  if (phase === 'worker') {
    const receipt = await createHostedReleaseWorker(store, async () => (await readPolicy())?.sha256 ?? null)(head, context);
    await output('receipt', JSON.stringify(receipt));
    console.log(JSON.stringify({ phase, sourceBytes: receipt.sourceBytes, snapshotSha256: receipt.snapshotSha256,
      retrievedAt: receipt.retrievedAt, declarations: receipt.releases.length }));
  } else {
    const policy = await requirePolicy();
    const current = await store.read();
    if (!current || current.commit !== head || !current.checkpoint.claim) {
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Durable release checkpoint is no longer the claimed head.');
    }
    deadline = current.checkpoint.claim.expiresAt;
    const receipt = process.env.RELEASE_WORKER_STATUS === 'success' ? process.env.RELEASE_WORKER_RECEIPT ?? '' : null;
    const result = await finalizeHostedRelease(store, context, current, policy.sha256, receipt, utc());
    const { phase: state, lastCheck } = result.checkpoint;
    console.log(JSON.stringify({ phase, state, head: result.commit, generation: result.checkpoint.generation,
      checkedAt: lastCheck?.completedAt ?? null, lastChangedAt: lastCheck?.lastChangedAt ?? null,
      snapshotSha256: lastCheck?.receipt.snapshotSha256 ?? null }));
    if (state === 'failed') process.exitCode = 1;
  }
}

try { await run(); }
catch (error) {
  const safe = error instanceof WinbinError ? error : new WinbinError('INTERNAL', 'Release maintenance failed safely.');
  console.error(JSON.stringify(safe.toJSON()));
  process.exitCode = 1;
}
