// Read-only collector for a completed deterministic main-branch platform matrix.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readCiPackedInstall } from './ci-packed-install.js';

const repository = 'rcreecy/winbin-mcp';
const sha = /^[a-f0-9]{40}$/;
const [id, expectedRevision, ...extra] = process.argv.slice(2);
if (!id || extra.length || !/^[1-9][0-9]{0,19}$/.test(id) || (expectedRevision !== undefined && !sha.test(expectedRevision))) {
  throw new Error('Usage: collect-ci-proof.js <run-id> [expected-main-sha]');
}
const run = promisify(execFile);
const runEndpoint = 'repos/' + repository + '/actions/runs/' + id;
const readApi = async (path: string) => JSON.parse((await run('gh', ['api', '--hostname', 'github.com', path],
  { timeout: 30000, maxBuffer: 65536, windowsHide: true })).stdout);
const metadata = await readApi(runEndpoint);
assert.equal(String(metadata.id), id);
assert.equal(metadata.repository?.full_name, repository);
assert.equal(metadata.head_repository?.full_name, repository);
assert.equal(metadata.event, 'push', 'Expected a main push CI run.');
assert.equal(metadata.status, 'completed');
assert.equal(metadata.conclusion, 'success');
assert.equal(metadata.path, '.github/workflows/ci.yml');
assert.equal(metadata.head_branch, 'main');
assert.equal(typeof metadata.head_sha, 'string');
assert.match(metadata.head_sha, sha);
if (expectedRevision !== undefined) assert.equal(metadata.head_sha, expectedRevision, 'CI revision differs from the expected main revision.');
assert.ok(Number.isSafeInteger(metadata.run_attempt) && metadata.run_attempt > 0);

const expectedJobs = ['check (macos-15-intel)', 'check (ubuntu-latest)', 'check (windows-latest)'];
const { total_count, jobs } = await readApi(runEndpoint + '/jobs?filter=latest&per_page=100');
assert.equal(total_count, expectedJobs.length);
assert.ok(Array.isArray(jobs));
assert.deepEqual(jobs.map(job => job.name).sort(), expectedJobs);
const counters: Record<string, Record<string, number>> = {};
const observedActionRevisions: Record<string, Record<string, string>> = {};
const observedPackedInstalls: Record<string, NonNullable<ReturnType<typeof readCiPackedInstall>>> = {};
const jobReceipts: Record<string, { jobId: number; attempt: number }> = {};
for (const job of jobs) {
  const name: string = job.name;
  assert.ok(Number.isSafeInteger(job.id) && job.id > 0);
  assert.equal(String(job.run_id), id);
  assert.equal(job.head_sha, metadata.head_sha);
  assert.equal(job.status, 'completed');
  assert.equal(job.conclusion, 'success');
  assert.ok(Number.isSafeInteger(job.run_attempt) && job.run_attempt > 0);
  assert.equal(job.run_attempt, metadata.run_attempt, 'Job belongs to a different CI run attempt.');
  jobReceipts[name] = { jobId: job.id, attempt: job.run_attempt };
  const logs: string = (await run('gh', ['run', 'view', id, '--repo', 'https://github.com/' + repository, '--job', String(job.id), '--log'],
    { timeout: 30000, maxBuffer: 2 * 1024 * 1024, windowsHide: true })).stdout;
  const packedInstall = readCiPackedInstall(logs, name);
  if (packedInstall) observedPackedInstalls[name] = packedInstall;
  const values: Record<string, number> = counters[name] = {};
  for (const line of logs.split(/\r?\n/)) {
    if (!line.startsWith(name + '\t')) continue;
    const count = line.match(/ℹ (tests|pass|fail|cancelled|skipped|todo) (\d+)$/u);
    if (count) {
      const key = count[1]!, value = Number(count[2]);
      assert.ok(!Object.hasOwn(values, key), 'Duplicate ' + key + ' counter in ' + name);
      values[key] = value;
    }
    const action = line.match(/^[^\t]+\tSet up job\t[^\t]+ Download action repository '(actions\/(?:checkout|setup-node))@[^'\t]+' \(SHA:([a-f0-9]{40})\)$/u);
    if (action) {
      const revisions = observedActionRevisions[name] ??= {};
      const actionName = action[1]!, revision = action[2]!;
      assert.equal(revisions[actionName] ?? revision, revision, 'Conflicting ' + actionName + ' revisions in ' + name);
      revisions[actionName] = revision;
    }
  }
  const { tests, pass, fail, cancelled, skipped, todo } = values;
  assert.ok(tests !== undefined && tests > 0);
  assert.ok(pass !== undefined && pass > 0);
  assert.ok(skipped !== undefined && Number.isSafeInteger(skipped));
  assert.equal(pass + skipped, tests);
  assert.equal(fail, 0);
  assert.equal(cancelled, 0);
  assert.equal(todo, 0);
}
const observed = await readApi(runEndpoint);
assert.equal(observed.run_attempt, metadata.run_attempt, 'CI was rerun while evidence was being read.');
assert.equal(observed.head_sha, metadata.head_sha);
assert.equal(observed.status, 'completed');
assert.equal(observed.conclusion, 'success');

console.log(JSON.stringify({ experiment: 'E-M3-03-CI', runId: id, url: metadata.html_url,
  sourceRevision: metadata.head_sha, conclusion: metadata.conclusion, runAttempt: metadata.run_attempt,
  jobs: jobReceipts, counters, observedActionRevisions, observedPackedInstalls,
  limitations: ['Synthetic deterministic matrix; real package processing acceptance is Windows only.',
    'Expanded macOS ARM64 run 46965065325 was cancelled before execution due to hosted capacity.',
    'Action revisions are reported only when observed in job setup logs. Action engine and dependency reviews require separate evidence.',
    'Packed install evidence is reported only for jobs with paired archive and offline install diagnostics. It does not establish release clearance.'],
}, null, 2));
