import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, realpath, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { planHistoricalAcquisition } from '../src/historical-acquisition-policy.js';

const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));
const sha = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const time = '2026-12-12T06:00:00.000Z';
const policy = {
  schemaVersion: 1, id: 'mock-approval', notBefore: time, expiresAt: '2026-12-13T06:00:00.000Z',
  scopes: [{ source: 'microsoft-update-catalog', format: 'cab', product: 'Windows 11', branch: '24H2', architecture: 'arm64',
    rightsEvidenceSha256: 'a'.repeat(64) }],
  limits: { packages: 2, fileBytes: 10, transferBytes: 40, retainedBytes: 20, scratchBytes: 30, wallMs: 3000, attemptsPerFile: 2 },
  retention: { location: 'private', maxDays: 7, redistribution: 'forbidden', rejection: 'discard-payload' },
};
const cab = {
  updateId: '11111111-1111-1111-1111-111111111111', source: 'microsoft-update-catalog', format: 'cab', product: 'Windows 11',
  branch: '24H2', architecture: 'arm64', privateLocator: 'https://catalog.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/11111111-1111-1111-1111-111111111111/public/sample.cab',
  size: 10, expectedSha256: 'b'.repeat(64), declarationSha256: 'c'.repeat(64), fileLengthReceiptSha256: 'd'.repeat(64),
  prerequisiteEvidenceSha256: 'e'.repeat(64), attemptTimeoutMs: 500,
};
const plan = (items: unknown[], active: string | null = sha(bytes(policy)), now = time, grant = policy) =>
  planHistoricalAcquisition(bytes(grant), active, bytes({ schemaVersion: 1, items }), now);

test('validates standing authority and omits locators from a reproducible plan', () => {
  const result = plan([cab]);
  assert.equal(result.policySha256, sha(bytes(policy)));
  assert.equal(result.items[0]?.rightsEvidenceSha256, 'a'.repeat(64));
  assert.equal(result.reservation.transferBytes, 20);
  assert.equal(result.reservation.wallMs, 1000);
  assert.equal(result.reservation.retainedBytes, 10);
  assert.equal(JSON.stringify(result).includes(cab.privateLocator), false);
  assert.deepEqual(plan([{ ...cab }]), result);
});

test('fails closed on absent, replaced or expired authority and on out-of-scope requests', () => {
  for (const run of [() => plan([cab], null), () => plan([cab], 'f'.repeat(64)),
    () => plan([cab], undefined, policy.expiresAt), () => plan([{ ...cab, architecture: 'x64' }]),
    () => plan([{ ...cab, privateLocator: cab.privateLocator + '?secret=x' }]),
    () => plan([{ ...cab, declarationSha256: null }])]) assert.throws(run);
});

test('refuses a missing or partial window outside the exact KB5041585 packet', () => {
  const syntheticBatch = bytes({ schemaVersion: 1, items: [cab] });
  for (const grant of [
    { ...policy, notBefore: null, expiresAt: null },
    { ...policy, notBefore: null },
    { ...policy, expiresAt: null },
    { ...policy, id: 'kb5041585-one-shot-no-window-draft', notBefore: null, expiresAt: null },
  ]) {
    const policyBytes = bytes(grant);
    assert.throws(() => planHistoricalAcquisition(policyBytes, sha(policyBytes), syntheticBatch, time),
      { code: 'OFFLINE' });
  }
});

test('rejects duplicate work and charges the worst-case attempt budget', () => {
  assert.throws(() => plan([cab, cab]), { code: 'INVALID_INPUT' });
  const other = { ...cab, expectedSha256: 'f'.repeat(64), updateId: '22222222-2222-2222-2222-222222222222',
    privateLocator: cab.privateLocator.replace('sample.cab', 'another.cab') };
  assert.equal(plan([other, cab]).reservation.transferBytes, 40);
  assert.deepEqual(plan([other, cab]), plan([cab, other]));
  const tighter = { ...policy, limits: { ...policy.limits, transferBytes: 39 } };
  assert.throws(() => plan([cab, other], sha(bytes(tighter)), time, tighter), { code: 'RESOURCE_LIMIT' });
});

test('large MSU planning reserves exact bytes and rejects insufficient scratch or prerequisites', () => {
  const size = 768_099_976;
  const msu = { ...cab, size, format: 'msu', branch: '23H2', architecture: 'x64',
    privateLocator: cab.privateLocator.replace('sample.cab', 'earlier-servicing.msu') };
  const grant = { ...policy,
    scopes: [{ source: msu.source, format: msu.format, product: msu.product, branch: msu.branch, architecture: msu.architecture,
      rightsEvidenceSha256: 'a'.repeat(64) }],
    limits: { ...policy.limits, fileBytes: size, transferBytes: size * 2, retainedBytes: size, scratchBytes: size },
  };
  const accepted = plan([msu], sha(bytes(grant)), time, grant);
  assert.equal(accepted.mode, 'planning-only');
  assert.deepEqual(accepted.reservation, { packages: 1, requests: 2, transferBytes: size * 2, retainedBytes: size,
    scratchBytes: size, wallMs: 1000 });
  const tighter = { ...grant, limits: { ...grant.limits, scratchBytes: size - 1 } };
  assert.throws(() => plan([msu], sha(bytes(tighter)), time, tighter), { code: 'RESOURCE_LIMIT' });
  assert.throws(() => plan([{ ...msu, prerequisiteEvidenceSha256: null }], sha(bytes(grant)), time, grant), { code: 'INVALID_INPUT' });
});

test('compiled offline planner reads authority separately and emits redacted output', async () => {
  const root = await mkdtemp(join(tmpdir(), 'winbin-policy-'));
  const approvedPath = join(root, 'approved.json');
  const batchPath = join(root, 'batch.json');
  const now = Date.now();
  const approved = bytes({ ...policy, notBefore: new Date(now - 10_000).toISOString(),
    expiresAt: new Date(now + 60_000).toISOString() });
  const entry = fileURLToPath(new URL('../scripts/plan-historical-acquisition.js', import.meta.url));
  const invoke = (active: string) => spawnSync(process.execPath, [entry, '--offline', approvedPath, batchPath], {
    env: { ...process.env, WINBIN_HISTORICAL_ACTIVE_POLICY_SHA256: active }, encoding: 'utf8', timeout: 10_000,
  });
  try {
    await writeFile(approvedPath, approved);
    await writeFile(batchPath, bytes({ schemaVersion: 1, items: [cab] }));
    const refused = invoke('');
    assert.equal(refused.status, 1);
    assert.equal(JSON.parse(refused.stderr).code, 'OFFLINE');
    const accepted = invoke(sha(approved));
    assert.equal(accepted.status, 0, accepted.stderr);
    assert.equal(JSON.parse(accepted.stdout).mode, 'planning-only');
    assert.equal(accepted.stdout.includes(cab.privateLocator), false);
    await writeFile(batchPath, Buffer.alloc(256 * 1024 + 1));
    assert.equal(invoke(sha(approved)).status, 1);
  } finally {
    for (const path of [approvedPath, batchPath]) await unlink(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    await rmdir(root);
  }
});

test('compiled reservation reopens exact work and enforces a cumulative budget across batches', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-reserve-')));
  const approvedPath = join(root, 'approved.json');
  const batchPath = join(root, 'batch.json');
  const journalPath = join(root, 'historical-acquisition-budget.sqlite');
  const now = Date.now();
  const grant = { ...policy, notBefore: new Date(now - 10_000).toISOString(),
    expiresAt: new Date(now + 90_000).toISOString(), limits: { ...policy.limits, transferBytes: 30 } };
  const entry = fileURLToPath(new URL('../scripts/plan-historical-acquisition.js', import.meta.url));
  const invoke = (approval: Buffer) => spawnSync(process.execPath, [entry, '--reserve-offline', approvedPath, batchPath, root], {
    env: { ...process.env, WINBIN_HISTORICAL_ACTIVE_POLICY_SHA256: sha(approval) }, encoding: 'utf8', timeout: 10_000,
  });
  try {
    const approval = bytes(grant);
    await writeFile(approvedPath, approval);
    await writeFile(batchPath, bytes({ schemaVersion: 1, items: [cab] }));
    const run = promisify(execFile);
    const parallel = () => run(process.execPath, [entry, '--reserve-offline', approvedPath, batchPath, root], {
      env: { ...process.env, WINBIN_HISTORICAL_ACTIVE_POLICY_SHA256: sha(approval) }, encoding: 'utf8', timeout: 10_000,
    });
    const receipts = (await Promise.all([parallel(), parallel()])).map(({ stdout }) => JSON.parse(stdout));
    const initial = receipts.find(receipt => receipt.reused === false);
    assert.ok(initial);
    assert.deepEqual(receipts.find(receipt => receipt.reused === true), { ...initial, reused: true });
    const replay = invoke(approval);
    assert.equal(replay.status, 0, replay.stderr);
    assert.deepEqual(JSON.parse(replay.stdout), { ...initial, reused: true });
    // A different plan for the same bytes cannot reserve them under a new locator.
    const alternate = { ...cab, privateLocator: cab.privateLocator.replace('sample.cab', 'alternate.cab') };
    await writeFile(batchPath, bytes({ schemaVersion: 1, items: [alternate] }));
    assert.equal(JSON.parse(invoke(approval).stderr).code, 'INTEGRITY_FAILURE');
    const another = { ...alternate, expectedSha256: 'f'.repeat(64) };
    await writeFile(batchPath, bytes({ schemaVersion: 1, items: [another] }));
    const revision = bytes({ ...grant, expiresAt: new Date(now + 120_000).toISOString() });
    await writeFile(approvedPath, revision);
    const rejected = invoke(revision);
    assert.equal(rejected.status, 1);
    assert.equal(JSON.parse(rejected.stderr).code, 'RESOURCE_LIMIT');
  } finally {
    for (const path of [approvedPath, batchPath, journalPath]) await unlink(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    await rmdir(root);
  }
});
