// Read-only collector for a completed deterministic main-branch platform matrix.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const [id, ...extra] = process.argv.slice(2);
if (!id || extra.length || !/^[1-9][0-9]{0,19}$/.test(id)) throw new Error('Usage: collect-ci-proof.js <run-id>');
const run = promisify(execFile);
const { stdout: raw } = await run('gh', ['api', '--hostname', 'github.com', `repos/rcreecy/winbin-mcp/actions/runs/${id}`],
  { timeout: 30000, maxBuffer: 65536, windowsHide: true });
const metadata = JSON.parse(raw);
assert.equal(metadata.status, 'completed');
assert.equal(metadata.conclusion, 'success');
assert.equal(metadata.path, '.github/workflows/ci.yml');
assert.equal(metadata.head_branch, 'main');
const { stdout: logs } = await run('gh', ['run', 'view', id, '--repo', 'https://github.com/rcreecy/winbin-mcp', '--log'],
  { timeout: 30000, maxBuffer: 2 * 1024 * 1024, windowsHide: true });
const counters: Record<string, Record<string, number>> = {};
const observedActionRevisions: Record<string, Record<string, string>> = {};
const expectedJobs = ['check (macos-15-intel)', 'check (ubuntu-latest)', 'check (windows-latest)'];
for (const line of logs.split(/\r?\n/)) {
  const job = line.split('\t', 1)[0]!;
  const count = line.match(/ℹ (tests|pass|fail|cancelled|skipped|todo) (\d+)$/u);
  if (count) (counters[job] ??= {})[count[1]!] = Number(count[2]);
  const action = line.match(/^[^\t]+\tSet up job\t[^\t]+ Download action repository '(actions\/(?:checkout|setup-node))@[^'\t]+' \(SHA:([a-f0-9]{40})\)$/u);
  if (action && expectedJobs.includes(job)) {
    const revisions = observedActionRevisions[job] ??= {};
    const name = action[1]!, revision = action[2]!;
    assert.equal(revisions[name] ?? revision, revision, `Conflicting ${name} revisions in ${job}`);
    revisions[name] = revision;
  }
}
assert.deepEqual(Object.keys(counters).sort(), expectedJobs);
for (const values of Object.values(counters)) {
  const { tests, pass, fail, cancelled, skipped, todo } = values;
  assert.ok(tests !== undefined && tests > 0);
  assert.ok(pass !== undefined && pass > 0);
  assert.ok(skipped !== undefined && Number.isSafeInteger(skipped));
  assert.equal(pass + skipped, tests);
  assert.equal(fail, 0);
  assert.equal(cancelled, 0);
  assert.equal(todo, 0);
}
console.log(JSON.stringify({ experiment: 'E-M3-03-CI', runId: id, url: metadata.html_url,
  sourceRevision: metadata.head_sha, conclusion: metadata.conclusion, counters, observedActionRevisions,
  limitations: ['Synthetic deterministic matrix; real package processing acceptance is Windows only.',
    'Expanded macOS ARM64 run 46965065325 was cancelled before execution due to hosted capacity.',
    'Action revisions are reported only when observed in job setup logs. Action engine and dependency reviews require separate evidence.'],
}, null, 2));
