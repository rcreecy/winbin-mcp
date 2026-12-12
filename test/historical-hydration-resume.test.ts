import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, realpath, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

test('fresh hydration planning process distinguishes pending files, verifies custody, and refuses drift', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-hydration-')));
  const policyPath = join(root, 'policy.json'), batchPath = join(root, 'batch.json');
  const original = join(root, 'authored.bytes');
  const data = Buffer.from('authored inert acquisition regression input');
  const expectedSha256 = sha(data);
  const object = join(root, `${expectedSha256}.bin`);
  const policy = JSON.stringify({
    schemaVersion: 1, id: 'mock-hydration', notBefore: new Date(Date.now() - 10_000).toISOString(),
    expiresAt: new Date(Date.now() + 120_000).toISOString(),
    scopes: [{ source: 'microsoft-update-catalog', format: 'cab', product: 'Windows 11', branch: '24H2', architecture: 'arm64',
      rightsEvidenceSha256: sha('authored rights fixture') }],
    limits: { packages: 1, fileBytes: 100, transferBytes: 100, retainedBytes: 100, scratchBytes: 100, wallMs: 3000, attemptsPerFile: 1 },
    retention: { location: 'private', maxDays: 1, redistribution: 'forbidden', rejection: 'discard-payload' },
  });
  const locator = 'https://catalog.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/11111111-1111-1111-1111-111111111111/public/authored.cab';
  const batch = JSON.stringify({ schemaVersion: 1, items: [{
    updateId: '11111111-1111-1111-1111-111111111111', source: 'microsoft-update-catalog', format: 'cab', product: 'Windows 11',
    branch: '24H2', architecture: 'arm64', privateLocator: locator, size: data.length, expectedSha256,
    declarationSha256: sha('declaration'), fileLengthReceiptSha256: sha('length'), prerequisiteEvidenceSha256: sha('prerequisites'),
    attemptTimeoutMs: 2000,
  }] });
  const journal = join(root, 'historical-acquisition-budget.sqlite');
  const interrupted = join(root, '.historical-payload.part');
  const run = (script: string, args: string[], active = sha(policy)) =>
    spawnSync(process.execPath, [fileURLToPath(new URL(`../scripts/${script}.js`, import.meta.url)), ...args], {
      env: { ...process.env, WINBIN_HISTORICAL_ACTIVE_POLICY_SHA256: active }, encoding: 'utf8', timeout: 10_000,
    });
  const args = ['--resume-offline', policyPath, batchPath, root, root];
  const resume = (active?: string) => run('plan-historical-acquisition', args, active);
  try {
    await writeFile(policyPath, policy);
    await writeFile(batchPath, batch);
    const unreserved = resume();
    assert.equal(unreserved.status, 1);
    assert.equal(JSON.parse(unreserved.stderr).code, 'SNAPSHOT_UNAVAILABLE');
    const reservation = run('plan-historical-acquisition', ['--reserve-offline', policyPath, batchPath, root]);
    assert.equal(reservation.status, 0, reservation.stderr);
    const pending = resume();
    assert.equal(pending.status, 0, pending.stderr);
    assert.equal(JSON.parse(pending.stdout).items[0].state, 'pending');
    const journalDigest = sha(await readFile(journal));
    await writeFile(interrupted, Buffer.from('unreconciled'));
    const uncertain = resume();
    assert.equal(uncertain.status, 1);
    assert.equal(JSON.parse(uncertain.stderr).code, 'INTEGRITY_FAILURE');
    assert.equal((await readFile(interrupted, 'utf8')), 'unreconciled');
    await unlink(interrupted);
    await writeFile(original, data);
    const stage = run('stage-historical-file', ['--offline', root, original, String(data.length), expectedSha256]);
    assert.equal(stage.status, 0, stage.stderr);
    await unlink(original);
    const completed = resume();
    assert.equal(completed.status, 0, completed.stderr);
    assert.equal(JSON.parse(completed.stdout).items[0].state, 'verified');
    assert.equal(completed.stdout, resume().stdout);
    assert.equal(completed.stdout.includes(locator), false);
    const revoked = resume('');
    assert.equal(revoked.status, 1);
    assert.equal(JSON.parse(revoked.stderr).code, 'OFFLINE');
    await writeFile(object, Buffer.alloc(data.length));
    const drifted = resume();
    assert.equal(drifted.status, 1);
    assert.equal(JSON.parse(drifted.stderr).code, 'INTEGRITY_FAILURE');
    assert.equal(sha(await readFile(journal)), journalDigest);
  } finally {
    for (const path of [policyPath, batchPath, object, original, journal, interrupted]) await unlink(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    await rmdir(root);
  }
});
