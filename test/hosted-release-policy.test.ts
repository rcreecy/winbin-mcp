import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readActiveReleasePolicy, releaseClaimDeadline, releaseWorkflowContext } from '../src/hosted-release-policy.js';
import type { HostedRequest } from '../src/hosted-store.js';
import { WinbinError } from '../src/errors.js';

const workflow = {
  GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'schedule', GITHUB_REF_PROTECTED: 'true',
  GITHUB_REPOSITORY: 'rcreecy/winbin-mcp', GITHUB_REF: 'refs/heads/main',
  GITHUB_WORKFLOW_REF: 'rcreecy/winbin-mcp/.github/workflows/maintenance.yml@refs/heads/main',
  GITHUB_RUN_ID: '12345', GITHUB_RUN_ATTEMPT: '1', GITHUB_SHA: 'a'.repeat(40),
};
const now = '2026-12-02T12:00:00.000Z';

test('only a protected default-branch scheduled first attempt supplies release workflow identity', () => {
  assert.deepEqual(releaseWorkflowContext(workflow), { owner: { runId: '12345', attempt: 1 }, sourceRevision: 'a'.repeat(40) });
  for (const invalid of [{ GITHUB_EVENT_NAME: 'workflow_dispatch' }, { GITHUB_RUN_ATTEMPT: '2' },
    { GITHUB_REF_PROTECTED: 'false' }, { GITHUB_WORKFLOW_REF: 'another-workflow-ref' }]) {
    assert.throws(() => releaseWorkflowContext({ ...workflow, ...invalid }), /protected main schedule/);
  }
});

test('policy identity is read only from current main, exact bytes, and an active approved scope', async () => {
  const checkedIn = JSON.parse(await readFile(new URL('../../.github/m3-release-policy.json', import.meta.url), 'utf8'));
  const disabled = Buffer.from(JSON.stringify({ ...checkedIn, enabled: false, notBefore: null, expiresAt: null }));
  const enabled = { ...checkedIn, enabled: true,
    notBefore: '2026-12-02T00:00:00.000Z', expiresAt: '2026-12-03T00:00:00.000Z' };
  let calls = 0;
  const fetch = (bytes: Buffer): HostedRequest => async (method, path) => {
    calls++;
    assert.equal(method, 'GET');
    assert.equal(path, '/repos/rcreecy/winbin-mcp/contents/.github/m3-release-policy.json?ref=main');
    return { status: 200, body: { type: 'file', path: '.github/m3-release-policy.json',
      encoding: 'base64', size: bytes.length, content: bytes.toString('base64') } };
  };
  const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  assert.equal(await readActiveReleasePolicy(fetch(disabled), '', now), null);
  assert.equal(calls, 0);
  assert.equal(await readActiveReleasePolicy(fetch(disabled), digest(disabled), now), null);
  const approved = Buffer.from(JSON.stringify(enabled));
  assert.deepEqual(await readActiveReleasePolicy(fetch(approved), digest(approved), now),
    { sha256: digest(approved), expiresAt: enabled.expiresAt });
  assert.equal(await readActiveReleasePolicy(fetch(disabled), digest(approved), now), null);
  assert.equal(await readActiveReleasePolicy(fetch(approved), digest(approved), enabled.expiresAt), null);
  const broader = Buffer.from(JSON.stringify({ ...enabled, maximumRequestsPerUtcDay: 2 }));
  assert.equal(await readActiveReleasePolicy(fetch(broader), digest(broader), now), null);
  assert.equal(releaseClaimDeadline(now, enabled.expiresAt), '2026-12-02T12:12:00.000Z');
  assert.equal(releaseClaimDeadline(now, '2026-12-02T12:01:00.000Z'), '2026-12-02T12:01:00.000Z');
  assert.equal(releaseClaimDeadline('2026-12-02T23:59:20.000Z', enabled.expiresAt), '2026-12-02T23:59:59.999Z');
});

test('policy read refusal identifies the HTTP status without including the response body', async () => {
  for (const status of [403, 429, 503, 0]) {
    const request: HostedRequest = async () => ({ status, body: { message: 'inert response body' } });
    await assert.rejects(() => readActiveReleasePolicy(request, 'a'.repeat(64), now), (error: unknown) => {
      assert.ok(error instanceof WinbinError);
      assert.deepEqual(error.toJSON(), { code: 'SNAPSHOT_UNAVAILABLE', message: 'Release policy read was not successful.',
        retryable: false, details: { httpStatus: status || null } });
      return true;
    });
  }
});

test('release CLI refuses manual or unpinned activation before GitHub or source requests', () => {
  const script = fileURLToPath(new URL('../scripts/hosted-release.js', import.meta.url));
  const env = { ...process.env, ...workflow, GH_TOKEN: 'inert-test-token', WINBIN_M3_RELEASE_POLICY_SHA256: '',
    WINBIN_M3_RELEASE_WRITER_CLIENT_ID: 'inert-client', WINBIN_M3_RELEASE_WRITER_INSTALLATION_ID: '123',
    RELEASE_ACTUAL_INSTALLATION_ID: '123' };
  for (const [event, actualInstallation, expected] of [
    ['workflow_dispatch', '123', 'INVALID_INPUT'], ['schedule', '321', 'INVALID_INPUT'], ['schedule', '123', 'SNAPSHOT_UNAVAILABLE'],
  ]) {
    const result = spawnSync(process.execPath, [script, 'claim', '--live'], {
      env: { ...env, GITHUB_EVENT_NAME: event, RELEASE_ACTUAL_INSTALLATION_ID: actualInstallation }, timeout: 5000, maxBuffer: 16_384, encoding: 'utf8',
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal((JSON.parse(result.stderr) as { code: string }).code, expected);
    assert.equal(result.stderr.includes('inert-test-token'), false);
  }
});

test('App verification refuses the wrong workflow source before using credential inputs', () => {
  const script = fileURLToPath(new URL('../scripts/verify-m3-app-installation.js', import.meta.url));
  const env = { ...process.env, ...workflow, GITHUB_EVENT_NAME: 'workflow_dispatch',
    EXPECTED_SOURCE: 'b'.repeat(40), RELEASE_APP_KEY: 'inert-test-key', RELEASE_METADATA_TOKEN: '' };
  const result = spawnSync(process.execPath, [script, 'app'], {
    env, timeout: 5000, maxBuffer: 16_384, encoding: 'utf8',
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal((JSON.parse(result.stderr) as { code: string }).code, 'INTEGRITY_FAILURE');
  assert.equal(result.stderr.includes('inert-test-key'), false);
});
