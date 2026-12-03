import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import { WinbinError } from '../src/errors.js';
import { checkV2SigningInputs, requireV2SigningWorkflow } from '../src/v2-signing.js';

const revision = 'a'.repeat(40);
const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
const code = (expected: string) => (error: unknown) => error instanceof WinbinError && error.code === expected;
function inputs(reviewJson = JSON.stringify({ indexerRevision: revision }) + '\n') {
  // This is parser evidence only. A matching digest is not a completed rights review or signing authority.
  return { reviewJson, approvedReviewSha256: digest(reviewJson), releaseId: '101', shardAssetId: '202' };
}
function environment() {
  return { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REPOSITORY: 'rcreecy/winbin-mcp',
    GITHUB_REPOSITORY_ID: '1480954989', GITHUB_REF: 'refs/heads/main', GITHUB_SHA: revision, GITHUB_WORKFLOW_SHA: revision,
    GITHUB_WORKFLOW_REF: 'rcreecy/winbin-mcp/.github/workflows/publish-data.yml@refs/heads/main',
    WINBIN_REPOSITORY_PRIVATE: 'false', WINBIN_SIGNING_PROFILE: 'v2-reviewed-candidate', GITHUB_OUTPUT: 'synthetic-output-file' };
}

test('v2 dispatch parser preserves exact approved UTF-8 bytes without trimming or interpreting shell text', () => {
  const request = inputs(JSON.stringify({ indexerRevision: revision, note: '$(never-run) `never-run` α' }) + '\n');
  const checked = checkV2SigningInputs(request, revision);
  assert.deepEqual(checked.reviewBytes, Buffer.from(request.reviewJson));
  assert.equal(checked.approvedReviewSha256, request.approvedReviewSha256);
  assert.deepEqual(checked.binding, { releaseId: '101', shardAssetId: '202' });
  assert.throws(() => checkV2SigningInputs({ ...request, reviewJson: request.reviewJson.trim() }, revision), code('INTEGRITY_FAILURE'));
});

test('v2 dispatch parser rejects malformed, extra, absent and changed-source inputs', () => {
  const request = inputs();
  for (const value of [null, [], {}, { ...request, extra: true }, { ...request, releaseId: '../1' },
    { ...request, shardAssetId: '0' }, { ...request, approvedReviewSha256: 'not-a-hash' }, { ...request, reviewJson: undefined }]) {
    assert.throws(() => checkV2SigningInputs(value, revision), code('INVALID_INPUT'));
  }
  assert.throws(() => checkV2SigningInputs(inputs('not-json'), revision), code('INVALID_INPUT'));
  assert.throws(() => checkV2SigningInputs(inputs('[]'), revision), code('INTEGRITY_FAILURE'));
  assert.throws(() => checkV2SigningInputs(inputs(), 'b'.repeat(40)), code('INTEGRITY_FAILURE'));
});

test('v2 input bounds reject oversized UTF-8 and encoded aggregate before parsing', () => {
  assert.throws(() => checkV2SigningInputs(inputs('x'.repeat(32769)), revision), code('RESOURCE_LIMIT'));
  assert.throws(() => checkV2SigningInputs(inputs('α'.repeat(16385)), revision), code('RESOURCE_LIMIT'));
  assert.throws(() => checkV2SigningInputs(inputs('\u0000'.repeat(9000)), revision), code('RESOURCE_LIMIT'));
});

test('v2 input parser does not reread an accessor after its bounded value was captured', () => {
  const request = inputs(); let reads = 0;
  Object.defineProperty(request, 'reviewJson', { enumerable: true, get: () => {
    reads++; return reads === 1 ? JSON.stringify({ indexerRevision: revision }) + '\n' : 'x'.repeat(32769);
  } });
  assert.equal(checkV2SigningInputs(request, revision).reviewBytes.length, 63);
  assert.equal(reads, 1);
});

test('v2 workflow guard accepts only the fixed public manual main context with exact workflow/source revision', () => {
  assert.doesNotThrow(() => requireV2SigningWorkflow(environment(), revision));
  for (const field of Object.keys(environment())) {
    assert.throws(() => requireV2SigningWorkflow({ ...environment(), [field]: undefined }, revision), code('INTEGRITY_FAILURE'));
  }
  for (const [field, value] of [['GITHUB_EVENT_NAME', 'pull_request'], ['GITHUB_REF', 'refs/pull/1/merge'],
    ['GITHUB_REPOSITORY_ID', '1'], ['GITHUB_WORKFLOW_SHA', 'b'.repeat(40)], ['WINBIN_REPOSITORY_PRIVATE', 'true'],
    ['WINBIN_SIGNING_PROFILE', 'v1-unpublished-build']]) {
    assert.throws(() => requireV2SigningWorkflow({ ...environment(), [field!]: value }, revision), code('INTEGRITY_FAILURE'));
  }
});

test('actual unresolved review draft cannot pass exact source binding by supplying its own digest', async () => {
  const draft = (await readFile(new URL('../../docs/development/evidence/m4-rights-review.draft.json', import.meta.url))).toString('utf8');
  assert.throws(() => checkV2SigningInputs(inputs(draft), revision), code('INTEGRITY_FAILURE'));
});

test('v2 subject entry point requires opt-in and refuses local context without emitting signing output', async t => {
  const root = await mkdtemp(join(tmpdir(), 'winbin-v2-signing-test-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  const output = join(root, 'output');
  const script = fileURLToPath(new URL('../scripts/m4-v2-subject.js', import.meta.url));
  const run = promisify(execFile);
  await assert.rejects(run(process.execPath, [script], { timeout: 10000, maxBuffer: 16384 }), (error: unknown) => {
    const result = error as { code: number; stderr: string }; return result.code === 2 && result.stderr.includes('Opt-in required');
  });
  await assert.rejects(run(process.execPath, [script, '--github-actions'], {
    env: { ...process.env, GITHUB_ACTIONS: 'false', GITHUB_OUTPUT: output }, timeout: 10000, maxBuffer: 16384,
  }), (error: unknown) => {
    const result = error as { code: number; stderr: string };
    return result.code === 1 && result.stderr.includes('INTEGRITY_FAILURE') && !result.stderr.includes(output);
  });
  await assert.rejects(readFile(output), (error: NodeJS.ErrnoException) => error.code === 'ENOENT');
});
