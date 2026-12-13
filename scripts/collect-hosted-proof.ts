// Read-only developer evidence collector for legacy manual or scheduled metadata maintenance.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { HostedStore, HostedReleaseStore, githubControlRequest } from '../src/hosted-store.js';
import { verifyScheduledReleaseProof } from '../src/hosted-release-proof.js';

const run = promisify(execFile);
const api = async (path: string) => JSON.parse((await run('gh', ['api', '--hostname', 'github.com',
  `repos/rcreecy/winbin-mcp/${path}`], { timeout: 30000, maxBuffer: 1024 * 1024, windowsHide: true })).stdout);
const [selection, ...rest] = process.argv.slice(2);
if (selection === '--scheduled-release') {
  const [id, policy, ...extra] = rest;
  if (extra.length || !id || !/^[1-9][0-9]{0,19}$/.test(id) || !policy || !/^[a-f0-9]{64}$/.test(policy)) {
    throw new Error('Usage: collect-hosted-proof.js --scheduled-release <run-id> <approved-policy-sha256>');
  }
  const store = new HostedReleaseStore((method, path) => {
    if (method !== 'GET') throw new Error('Scheduled proof requires read-only control access.');
    return githubControlRequest(method, path, undefined, '');
  });
  const [metadata, jobs, stored] = await Promise.all([
    api(`actions/runs/${id}`), api(`actions/runs/${id}/attempts/1/jobs`), store.read(),
  ]);
  console.log(JSON.stringify(verifyScheduledReleaseProof(id, policy, metadata, jobs, stored), null, 2));
} else {
  const [firstId, repeatId, ...extra] = process.argv.slice(2);
  if (extra.length || !firstId || !repeatId || ![firstId, repeatId].every(id => /^[1-9][0-9]{0,19}$/.test(id))) {
    throw new Error('Usage: collect-hosted-proof.js <first-run-id> <repeat-run-id>');
  }
  const collect = async (id: string) => {
    const metadata = await api(`actions/runs/${id}`);
    assert.equal(metadata.status, 'completed');
    assert.equal(metadata.conclusion, 'success');
    assert.equal(metadata.event, 'workflow_dispatch');
    assert.equal(metadata.path, '.github/workflows/maintenance.yml');
    assert.equal(metadata.head_branch, 'main');
    const { stdout: logs } = await run('gh', ['run', 'view', id, '--repo', 'https://github.com/rcreecy/winbin-mcp', '--log'],
      { timeout: 30000, maxBuffer: 2 * 1024 * 1024, windowsHide: true });
    const phases = logs.split(/\r?\n/).flatMap(line => {
      const start = line.indexOf('{"phase":');
      return start < 0 ? [] : [JSON.parse(line.slice(start))];
    });
    const results = await api(`actions/runs/${id}/jobs`);
    assert.equal(results.jobs.length, 3);
    const jobs = results.jobs.map((job: Record<string, unknown>) => ({
      id: job.id, name: job.name, conclusion: job.conclusion, startedAt: job.started_at, completedAt: job.completed_at,
    }));
    return { runId: id, url: metadata.html_url, sourceRevision: metadata.head_sha, jobs, phases };
  };
  const first = await collect(firstId);
  const repeat = await collect(repeatId);
  const durableState = await new HostedStore().read();
  assert.ok(durableState);
  assert.equal(durableState.checkpoint.processing.state, 'processed_partial');
  assert.equal(durableState.checkpoint.sourceRevision, first.sourceRevision);
  assert.equal(durableState.checkpoint.owner.runId, firstId);
  const phase = (value: typeof first, name: string) => {
    const matches = value.phases.filter((entry: { phase: string }) => entry.phase === name);
    assert.equal(matches.length, 1);
    return matches[0];
  };
  const firstClaim = phase(first, 'claim');
  const firstWorker = phase(first, 'worker').benchmark;
  const firstFinal = phase(first, 'finalize');
  const repeatClaim = phase(repeat, 'claim');
  const repeatWorker = phase(repeat, 'worker').benchmark;
  assert.equal(firstClaim.reused, false);
  assert.equal(firstClaim.processing.state, 'processing');
  assert.equal(firstWorker.processingSkipped, false);
  assert.equal(firstWorker.packageDownloadBytes, 9333093);
  assert.equal(repeatClaim.reused, true);
  assert.equal(repeatWorker.processingSkipped, true);
  assert.equal(repeatWorker.packageDownloadBytes, 0);
  assert.equal(firstFinal.head, durableState.commit);
  assert.equal(repeatClaim.head, durableState.commit);
  assert.equal(firstFinal.generation, durableState.checkpoint.generation);
  assert.equal(firstClaim.processing.attempts, durableState.checkpoint.processing.attempts);
  assert.equal(firstFinal.processing.lastSuccessAt, durableState.checkpoint.processing.lastSuccessAt);
  assert.equal(firstWorker.snapshotId, repeatWorker.snapshotId);
  assert.equal(firstWorker.snapshotId, durableState.checkpoint.processing.snapshotId);
  assert.ok(repeat.jobs.some((job: { name: string; conclusion: string }) => job.name === 'finalize' && job.conclusion === 'skipped'));
  console.log(JSON.stringify({ experiment: 'E-M3-03', sourceRevision: first.sourceRevision, first, repeat, durableState,
    checks: { sameDurableHead: true, sameSnapshot: true, attemptCountPreserved: true, successTimePreserved: true,
      packageProcessingSkippedOnFreshRun: true },
    limitations: ['one_fixed_package', 'no_scheduled_or_historical_discovery', 'no_M4_distribution_trust',
      'sampled_logical_disk_not_physical_peak', 'RSS_per_process_not_family_peak', 'signatures_not_checked'],
  }, null, 2));
}
