import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { historicalCustodyPrincipal, maintainHistoricalCustody } from '../src/historical-managed-custody.js';
import { stageHistoricalPayload } from '../src/historical-streaming-custody.js';
import { historicalWorkspaceLockName } from '../src/historical-workspace-lock.js';

const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const cli = fileURLToPath(new URL('../scripts/maintain-historical-custody.js', import.meta.url));

async function fixture(t: TestContext) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'winbin-managed-custody-')));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'custody');
  const policyPath = join(dir, 'fixture custody policy.json');
  const settings = {
    schemaVersion: 1, policyId: 'authored-fixture', root, artifactClass: 'temporary-research-input',
    principal: historicalCustodyPrincipal(),
    operations: ['initialize', 'register', 'dispose'], notBefore: new Date(Date.now() - 10_000).toISOString(),
    expiresAt: new Date(Date.now() + 300_000).toISOString(), retentionSeconds: 0, maxPerRun: 8,
    deniedDigests: [] as string[], holds: [] as Array<{ sha256: string; until: string }>,
  };
  const setPolicy = async (overrides: Partial<typeof settings> = {}) => {
    const bytes = Buffer.from(JSON.stringify({ ...settings, ...overrides }));
    await writeFile(policyPath, bytes);
    return bytes;
  };
  let selection = sha(await setPolicy());
  const run = (mode: string, args: string[] = [], active = selection) =>
    spawnSync(process.execPath, [cli, mode, policyPath, active, ...args], { encoding: 'utf8', timeout: 15_000 });
  const execute = (mode: string, expectedStatus: number, args: string[] = []) => {
    const result = run(mode, args);
    assert.equal(result.status, expectedStatus, result.stderr || result.stdout);
    return JSON.parse(expectedStatus === 1 ? result.stderr : result.stdout);
  };
  const stage = async (text: string, register = true) => {
    const data = Buffer.from(text);
    const identity = { sha256: sha(data), bytes: data.length };
    const path = join(root, identity.sha256 + '.bin');
    await stageHistoricalPayload(root, identity, () => [data]);
    if (register) execute('--register', 0, [identity.sha256, String(identity.bytes)]);
    return { ...identity, path };
  };
  return { dir, root, run, execute, stage, settings, setPolicy,
    select: async (overrides: Partial<typeof settings> = {}) => { selection = sha(await setPolicy(overrides)); } };
}

test('fresh maintenance processes dispose a registered object once and preserve evidence and held objects', async t => {
  const f = await fixture(t);
  assert.equal(JSON.parse(f.run('--initialize', [], '').stderr).code, 'OFFLINE');
  assert.equal(f.execute('--initialize', 0).outcome, 'initialized');
  const eligible = await f.stage('authored eligible bytes');
  const held = await f.stage('authored held bytes');
  const reservation = join(f.root, 'reservation.json');
  await writeFile(reservation, 'retained original accounting');
  await f.select({ holds: [{ sha256: held.sha256, until: new Date(Date.now() + 120_000).toISOString() }] });
  const registered = join(f.root, eligible.sha256 + '.registered.json');
  const before = await readFile(registered);
  f.execute('--register', 0, [eligible.sha256, String(eligible.bytes)]);
  const initialRun = f.execute('--run', 0);
  const first = initialRun.results;
  assert.equal(first.find((row: { sha256: string }) => row.sha256 === eligible.sha256).outcome, 'disposed');
  assert.equal(first.find((row: { sha256: string }) => row.sha256 === held.sha256).outcome, 'retained');
  await assert.rejects(lstat(eligible.path), { code: 'ENOENT' });
  assert.equal(await readFile(held.path, 'utf8'), 'authored held bytes');
  const receipt = join(f.root, eligible.sha256 + '.disposition.json');
  const saved = await readFile(receipt);
  const repeatedRun = f.execute('--run', 0);
  assert.deepEqual(first, repeatedRun.results);
  assert.notEqual(initialRun.check.runId, repeatedRun.check.runId);
  const status = JSON.parse(await readFile(join(f.root, '.custody-last-run.json'), 'utf8'));
  assert.deepEqual(status, repeatedRun.check);
  assert.equal(status.lastSuccessfulCheckAt, status.finishedAt);
  assert.equal(status.outcome, 'checked');
  assert.deepEqual(status.exceptions, []);
  assert.deepEqual(await readFile(receipt), saved);
  assert.deepEqual(await readFile(registered), before);
  assert.equal(await readFile(reservation, 'utf8'), 'retained original accounting');
});

test('custody exceptions stay scoped while a separate eligible object advances', async t => {
  const f = await fixture(t);
  f.execute('--initialize', 0);
  const clean = f.execute('--run', 0);
  const missing = await f.stage('authored externally absent');
  const interrupted = await f.stage('authored interrupted');
  const corrupt = await f.stage('authored substituted');
  const denied = await f.stage('authored denied');
  const unregistered = await f.stage('authored orphan', false);
  const eligible = await f.stage('authored independent');
  await unlink(missing.path);
  await writeFile(join(f.root, interrupted.sha256 + '.disposition-attempt.json'), '');
  await writeFile(corrupt.path, Buffer.alloc(corrupt.bytes));
  await f.select({ deniedDigests: [denied.sha256] });
  const lock = join(f.root, historicalWorkspaceLockName);
  await writeFile(lock, '');
  assert.equal(f.execute('--run', 1).code, 'RESOURCE_LIMIT');
  assert.ok((await lstat(eligible.path)).isFile());
  await unlink(lock);
  const checked = f.execute('--run', 2);
  const status = JSON.parse(await readFile(join(f.root, '.custody-last-run.json'), 'utf8'));
  assert.deepEqual(status, checked.check);
  assert.equal(status.outcome, 'exceptions');
  assert.equal(status.lastSuccessfulCheckAt, clean.check.lastSuccessfulCheckAt);
  assert.equal(status.exceptions.length, 5);
  const outcomes = Object.fromEntries(checked.results.map((row: { sha256: string; outcome: string }) => [row.sha256, row.outcome]));
  assert.deepEqual(outcomes, {
    [missing.sha256]: 'externally-missing', [interrupted.sha256]: 'interrupted', [corrupt.sha256]: 'refused',
    [denied.sha256]: 'denied', [unregistered.sha256]: 'unregistered', [eligible.sha256]: 'disposed',
  });
  for (const item of [missing, interrupted, corrupt, denied, unregistered]) {
    await assert.rejects(lstat(join(f.root, item.sha256 + '.disposition.json')), { code: 'ENOENT' });
  }
  for (const item of [interrupted, corrupt, denied, unregistered]) assert.ok((await lstat(item.path)).isFile());
});

test('custody reporting recovers a complete successor and refuses incomplete or stale reports', async t => {
  const f = await fixture(t);
  f.execute('--initialize', 0);
  const path = join(f.root, '.custody-last-run.json');
  const pending = join(f.root, '.custody-last-run.pending');
  f.execute('--run', 0);
  const prior = await readFile(path);
  const disposed = await f.stage('authored first disposition');
  const completed = f.execute('--run', 0);
  const successor = await readFile(path);
  const receiptPath = join(f.root, disposed.sha256 + '.disposition.json');
  const receipt = await readFile(receiptPath);
  await writeFile(path, prior);
  await writeFile(pending, '');
  const independent = await f.stage('authored next disposition');
  const orphan = await f.stage('authored unregistered object', false);
  assert.equal(f.execute('--run', 1).code, 'INTEGRITY_FAILURE');
  assert.deepEqual(await readFile(path), prior);
  assert.ok((await lstat(independent.path)).isFile());
  const wrongPolicy = Buffer.from(JSON.stringify({ ...JSON.parse(successor.toString('utf8')), policySha256: 'f'.repeat(64) }));
  await writeFile(pending, wrongPolicy);
  assert.equal(f.execute('--run', 1).code, 'INTEGRITY_FAILURE');
  assert.deepEqual(await readFile(path), prior);
  assert.deepEqual(await readFile(pending), wrongPolicy);
  assert.ok((await lstat(independent.path)).isFile());
  await writeFile(pending, successor);
  const recovered = f.execute('--run', 2);
  assert.equal(recovered.check.lastSuccessfulCheckAt, completed.check.finishedAt);
  assert.equal(recovered.results.find((row: { sha256: string }) => row.sha256 === independent.sha256).outcome, 'disposed');
  assert.equal(recovered.results.find((row: { sha256: string }) => row.sha256 === orphan.sha256).outcome, 'unregistered');
  await assert.rejects(lstat(pending), { code: 'ENOENT' });
  assert.deepEqual(await readFile(receiptPath), receipt);
  const current = await readFile(path);
  await writeFile(pending, current);
  assert.equal(f.execute('--run', 1).code, 'INTEGRITY_FAILURE');
  assert.deepEqual(await readFile(path), current);
  assert.deepEqual(await readFile(pending), current);
});

test('managed custody refuses redirected or nonempty roots and rechecks withdrawn authority before unlink', async t => {
  const f = await fixture(t);
  const outside = join(f.dir, 'outside');
  const alias = join(f.dir, 'alias');
  await mkdir(outside);
  await symlink(outside, alias, process.platform === 'win32' ? 'junction' : 'dir');
  await f.select({ root: alias });
  assert.equal(f.execute('--initialize', 1).code, 'INTEGRITY_FAILURE');
  await writeFile(join(outside, 'existing-evidence.json'), 'do not adopt');
  await f.select({ root: outside });
  assert.equal(f.execute('--initialize', 1).code, 'OFFLINE');
  const authority = await f.setPolicy();
  await f.select();
  f.execute('--initialize', 0);
  const artifact = await f.stage('authored policy revocation');
  let checks = 0;
  const revoked = await maintainHistoricalCustody({ mode: 'run' }, authority, sha(authority), f.settings.principal,
    async () => ++checks <= 2 ? authority : Buffer.from('{}'));
  assert.ok('results' in revoked);
  assert.deepEqual(revoked.results, [{ sha256: artifact.sha256, outcome: 'refused', code: 'OFFLINE' }]);
  assert.ok((await lstat(artifact.path)).isFile());
  assert.equal(f.execute('--run', 2).results[0].outcome, 'interrupted');
  const legacy = f.execute('--register', 1, ['98468e49abc8be5413e304f08a21e26558d7dd5ecf56a3863f874dce62bca1a3', '1']);
  assert.equal(legacy.code, 'OFFLINE');
});
