import assert from 'node:assert/strict';
import { mkdtemp, open, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseKnownPackage } from '../src/package-source.js';
import { WinbinError } from '../src/errors.js';
import { parserWorkerEnvironment } from '../src/worker-environment.js';

test('parser worker environment preserves only launch requirements', t => {
  const pathName = Object.keys(process.env).find(name => name.toLowerCase() === 'path') ?? 'PATH';
  const systemRootName = Object.keys(process.env).find(name => name.toLowerCase() === 'systemroot') ?? 'SystemRoot';
  const names = ['WINBIN_TEST_SENTINEL', 'NODE_OPTIONS', pathName, systemRootName];
  const previous = new Map(names.map(name => [name, process.env[name]]));
  t.after(() => {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
  process.env.WINBIN_TEST_SENTINEL = 'synthetic-secret-marker';
  process.env.NODE_OPTIONS = '--require synthetic-untrusted-hook';
  process.env[pathName] = 'synthetic-path';
  process.env[systemRootName] = 'synthetic-system-root';
  const environment = parserWorkerEnvironment();
  assert.equal(environment.WINBIN_TEST_SENTINEL, undefined);
  assert.equal(environment.NODE_OPTIONS, '');
  assert.equal(environment[pathName], 'synthetic-path');
  if (process.platform === 'win32') assert.equal(environment[systemRootName], 'synthetic-system-root');
  else assert.equal(environment[systemRootName], undefined);
});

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

test('package parser launch uses the explicit platform environment allowlist', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-worker-env-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = await open(join(root, 'package.cab'), 'wx');
  await file.truncate(9333093);
  await file.close();
  const previous = process.env.WINBIN_TEST_SENTINEL;
  t.after(() => {
    if (previous === undefined) delete process.env.WINBIN_TEST_SENTINEL;
    else process.env.WINBIN_TEST_SENTINEL = previous;
  });
  process.env.WINBIN_TEST_SENTINEL = 'synthetic-secret-marker';
  let receivedEnvironment: NodeJS.ProcessEnv | undefined;
  const output = await parseKnownPackage(root, 'metadata', async (command, args, options) => {
    assert.equal(command, process.execPath);
    assert.ok(args.includes('--permission'));
    receivedEnvironment = options.env;
    return { stdout: Buffer.from('synthetic-worker-response') };
  });
  assert.equal(output.toString(), 'synthetic-worker-response');
  assert.equal(receivedEnvironment?.WINBIN_TEST_SENTINEL, undefined);
  assert.equal(receivedEnvironment?.NODE_OPTIONS, '');
  const pathName = Object.keys(process.env).find(name => name.toLowerCase() === 'path');
  if (pathName && process.env[pathName] !== undefined) assert.equal(receivedEnvironment?.[pathName], process.env[pathName]);
  if (process.platform === 'win32') {
    const systemRootName = Object.keys(process.env).find(name => name.toLowerCase() === 'systemroot');
    if (systemRootName && process.env[systemRootName] !== undefined) {
      assert.equal(receivedEnvironment?.[systemRootName], process.env[systemRootName]);
    }
  }
});
