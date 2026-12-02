import assert from 'node:assert/strict';
import { mkdtemp, open, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseKnownPackage } from '../src/package-source.js';
import { WinbinError } from '../src/errors.js';

test('package worker resource failures remain distinct from integrity failures', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-worker-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  // Sparse, synthetic invalid package: injected executor tests error handling without acquired content.
  const file = await open(join(root, 'package.cab'), 'wx');
  await file.truncate(9333093);
  await file.close();
  for (const [error, code] of [
    [{ killed: true, signal: 'SIGTERM' }, 'RESOURCE_LIMIT'],
    [{ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }, 'RESOURCE_LIMIT'],
    [{ code: 1, stderr: 'secret path and upstream contents must not leak' }, 'INTEGRITY_FAILURE'],
  ] as const) {
    await assert.rejects(parseKnownPackage(root, 'metadata', async () => { throw error; }),
      failure => failure instanceof WinbinError && failure.code === code && !failure.message.includes('secret'));
  }
});
