import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, realpath, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { renderWindowsSandboxProfile, verifyWindowsSandboxProfile } from '../src/windows-sandbox-profile.js';

const plan = {
  schemaVersion: 1,
  sourceRevision: 'a'.repeat(40),
  nodeSha256: 'b'.repeat(64),
  workspaceRoot: 'C:\\Winbin Test\\Sandbox & Fixture',
};
const bytes = Buffer.from(JSON.stringify(plan));
const sha = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const digest = sha(bytes);

test('offline Sandbox preview binds exact roots and configuration without exposing host paths', () => {
  const profile = renderWindowsSandboxProfile(plan);
  const xml = profile.toString();
  assert.match(xml, /<vGPU>Disable<\/vGPU>/);
  assert.match(xml, /<Networking>Disable<\/Networking>/);
  assert.match(xml, /<MemoryInMB>2048<\/MemoryInMB>/);
  assert.match(xml, /<HostFolder>C:\\Winbin Test\\Sandbox &amp; Fixture\\input<\/HostFolder>/);
  assert.equal([...xml.matchAll(/<ReadOnly>(.*?)<\/ReadOnly>/g)].map(match => match[1]).join(','), 'true,true,false');
  const receipt = verifyWindowsSandboxProfile(bytes, digest, profile);
  assert.equal(receipt.operationallyVerified, false);
  assert.equal(receipt.sourceRevision, plan.sourceRevision);
  assert.equal(receipt.profileSha256, sha(profile));
  assert.doesNotMatch(JSON.stringify(receipt), /Fixture|HostFolder/);
});

test('Sandbox profile rejects path aliases and widening before attaching a receipt', () => {
  for (const workspaceRoot of ['C:\\', 'relative\\sandbox', '\\\\server\\share\\sandbox', '\\\\?\\C:\\repo\\sandbox',
    'C:\\repo\\..\\sandbox', 'C:\\repo\\sandbox.', 'C:\\repo\\NUL', 'C:\\repo\\%TEMP%', 'C:\\repo\\other:stream', 'C:\\repo\\<sandbox>']) {
    assert.throws(() => renderWindowsSandboxProfile({ ...plan, workspaceRoot }), { code: 'INVALID_INPUT' });
  }
  const profile = renderWindowsSandboxProfile(plan);
  assert.throws(() => verifyWindowsSandboxProfile(bytes, '0'.repeat(64), profile), { code: 'INTEGRITY_FAILURE' });
  const duplicate = Buffer.from(bytes.toString().replace(',"workspaceRoot"', ',"workspaceRoot":"C:\\\\other\\\\preview","workspaceRoot"'));
  assert.throws(() => verifyWindowsSandboxProfile(duplicate, sha(duplicate), profile), { code: 'INVALID_INPUT' });
  const xml = profile.toString();
  for (const altered of [xml.replace('<Networking>Disable', '<Networking>Enable'),
    xml.replace('<ReadOnly>true', '<ReadOnly>false'),
    xml.replace('<MemoryInMB>2048', '<MemoryInMB>4096'),
    xml.replace('\\input</HostFolder>', '\\..</HostFolder>'),
    xml.replace('</Configuration>', '<LogonCommand><Command>other</Command></LogonCommand></Configuration>'),
    '<!DOCTYPE Configuration>\n' + xml]) {
    assert.throws(() => verifyWindowsSandboxProfile(bytes, digest, Buffer.from(altered)), { code: 'INTEGRITY_FAILURE' });
  }
});

test('Sandbox profile CLI checks only two local files and reports a non-operational result', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-sandbox-profile-')));
  const planPath = join(root, 'plan.json'), previewPath = join(root, 'profile.preview');
  try {
    const profile = renderWindowsSandboxProfile(plan);
    await writeFile(planPath, bytes, { flag: 'wx' });
    await writeFile(previewPath, profile, { flag: 'wx' });
    const cli = fileURLToPath(new URL('../scripts/verify-windows-sandbox-profile.js', import.meta.url));
    const run = (expected: string) => spawnSync(process.execPath, [cli, planPath, expected, previewPath],
      { encoding: 'utf8', timeout: 5000, maxBuffer: 16384, windowsHide: true });
    const good = run(digest);
    assert.equal(good.status, 0);
    assert.deepEqual(JSON.parse(good.stdout), verifyWindowsSandboxProfile(bytes, digest, profile));
    const bad = run('0'.repeat(64));
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout, '');
    assert.doesNotMatch(bad.stderr, /Fixture|plan\.json/);
  } finally {
    await unlink(planPath);
    await unlink(previewPath);
    await rmdir(root);
  }
});
