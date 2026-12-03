import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

test('live experiment refuses missing or unknown opt-in before filesystem or network work', async () => {
  const temporary = await realpath(await mkdtemp(join(tmpdir(), 'winbin-optin-')));
  try {
    for (const script of ['m1', 'm2', 'm4', 'm4-trust', 'm4-attestation', 'maintain']) {
      for (const args of [[], ['--live', '--extra'], [script.startsWith('m4') ? '--live' : '--offline']]) {
        const result = spawnSync(process.execPath, [resolve(`dist/scripts/${script}.js`), ...args], {
          cwd: temporary, encoding: 'utf8', timeout: 5000, windowsHide: true,
        });
        assert.equal(result.status, 2);
        assert.match(result.stderr, /Opt-in required/);
        assert.equal(result.stdout, '');
        assert.deepEqual(await readdir(temporary), []);
      }
    }
  } finally { await rm(temporary, { recursive: true, force: true }); }
});

test('hosted entry point refuses desktop, wrong-repository and credential-bearing worker contexts before work', async () => {
  const temporary = await realpath(await mkdtemp(join(tmpdir(), 'winbin-hosted-guard-')));
  try {
    const trusted = { ...process.env, GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_REPOSITORY: 'rcreecy/winbin-mcp', GITHUB_REF: 'refs/heads/main', GITHUB_SHA: 'a'.repeat(40),
      GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1', GH_TOKEN: '' };
    for (const [phase, replacement] of [
      ['claim', { GITHUB_ACTIONS: 'false' }], ['claim', { GITHUB_REPOSITORY: 'other/repo' }],
      ['claim', { GITHUB_REF: 'refs/heads/maintenance-state' }], ['claim', { GH_TOKEN: '' }],
      ['worker', { GH_TOKEN: 'synthetic-token' }], ['finalize', { GH_TOKEN: '' }],
    ] as const) {
      const command = spawnSync(process.execPath, [resolve('dist/scripts/hosted.js'), phase, '--live'], {
        cwd: temporary, env: { ...trusted, ...replacement }, encoding: 'utf8', timeout: 5000, windowsHide: true,
      });
      assert.equal(command.status, 1);
      assert.equal(JSON.parse(command.stderr).code, 'INVALID_INPUT');
      assert.equal(command.stdout, '');
      assert.ok(!command.stderr.includes('synthetic-token'));
      assert.deepEqual(await readdir(temporary), []);
    }
  } finally { await rm(temporary, { recursive: true, force: true }); }
});
