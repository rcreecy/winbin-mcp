import assert from 'node:assert/strict';
import { execFile as execFileCallback } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { assertPackedArtifactDigest, inspectPackedArtifact, type PackedArtifactRecord } from '../scripts/packed-artifact.js';

const execFile = promisify(execFileCallback);
const repository = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const quoteWindows = (value: string) => `"${value.replaceAll('"', '\\"')}"`;
async function removeTemporary(path: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try { await rm(path, { recursive: true, force: true }); return; }
    catch (error) { if (attempt >= 5) throw error; await new Promise(resolve => setTimeout(resolve, 250)); }
  }
}
async function runNpm(args: string[], cwd: string, env?: NodeJS.ProcessEnv) {
  const command = process.platform === 'win32' ? process.env.ComSpec ?? 'cmd.exe' : npm;
  const commandArgs = process.platform === 'win32' ? ['/d', '/s', '/c', ['npm.cmd', ...args.map(value => /[ &()]/.test(value) ? quoteWindows(value) : value)].join(' ')] : args;
  try {
    // Windows hosted runners can spend over a minute unpacking the bundled
    // production closure while the install remains fully offline.
    return await execFile(command, commandArgs, { cwd, env: { ...process.env, ...env }, timeout: 120000, maxBuffer: 256 * 1024 });
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
    throw new Error(`${failure.message}\nstdout: ${failure.stdout ?? ''}\nstderr: ${failure.stderr ?? ''}`, { cause: error });
  }
}

test('packed artifact installs offline and exposes CLI/MCP entry points', { timeout: 150000 }, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-packed-')));
  const packRoot = join(root, 'pack');
  const project = join(root, 'project');
  const emptyCache = join(root, 'empty-cache');
  await mkdir(packRoot);
  await mkdir(project);
  await mkdir(emptyCache);
  await writeFile(join(project, 'package.json'), JSON.stringify({ private: true }));
  const cleanup: { client?: Client; transport?: StdioClientTransport } = {};
  t.after(async () => {
    await cleanup.client?.close();
    await cleanup.transport?.close();
    await removeTemporary(root);
  });

  const packed = JSON.parse((await runNpm(['pack', '--ignore-scripts', '--json', '--pack-destination', packRoot], repository)).stdout) as Array<{ filename: string; files: Array<{ path: string }> }>;
  assert.equal(packed.length, 1);
  const files = new Set(packed[0]!.files.map(item => item.path));
  assert.ok(files.has('dist/src/cli.js'));
  assert.ok(files.has('dist/src/mcp.js'));
  assert.ok(files.has('README.md'));
  const record = packed[0]! as PackedArtifactRecord;
  const archive = join(packRoot, record.filename);
  const evidence = await inspectPackedArtifact(packRoot, archive, record);
  assertPackedArtifactDigest(evidence.archiveSha256, evidence.archiveSha256);
  assert.throws(() => assertPackedArtifactDigest(evidence.archiveSha256, '0'.repeat(64)), /digest mismatch/);
  t.diagnostic(JSON.stringify({ ...evidence, paths: undefined, requiredPaths: ['dist/src/cli.js', 'dist/src/mcp.js', 'package.json', 'NOTICE', 'THIRD-PARTY.md'] }));
  await runNpm(['install', '--offline', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--no-save', '--no-package-lock', archive], project, { npm_config_cache: emptyCache });

  const installed = join(project, 'node_modules', 'winbin-mcp');
  const cli = join(installed, 'dist', 'src', 'cli.js');
  const mcp = join(installed, 'dist', 'src', 'mcp.js');
  assert.match(await readFile(cli, 'utf8'), /^#!\/usr\/bin\/env node/);
  const data = join(project, 'data');
  const environment = { ...getDefaultEnvironment(), WINBIN_DATA_DIR: data };
  const cliResult = await execFile(process.execPath, [cli, 'citation'], { cwd: project, env: environment, timeout: 5000, maxBuffer: 64 * 1024 });
  assert.equal(JSON.parse(cliResult.stdout).ok, true);

  const client = new Client({ name: 'winbin-packed-smoke', version: '0.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [mcp], cwd: project, env: environment, stderr: 'pipe', maxBufferSize: 65536 });
  cleanup.client = client;
  cleanup.transport = transport;
  let diagnostics = '';
  transport.stderr?.on('data', bytes => { diagnostics += bytes.toString('utf8'); });
  await client.connect(transport, { timeout: 5000 });
  const status = await client.callTool({ name: 'get_index_status', arguments: {} }, { timeout: 3000 });
  assert.equal(status.isError ?? false, false);
  assert.equal((status.structuredContent as { ok: boolean }).ok, true);
  assert.equal(diagnostics, '');
});
