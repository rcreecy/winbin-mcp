import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/client/stdio';
import { openCore } from '../src/core.js';
import { inspectPe } from '../src/pe.js';

if (process.argv.slice(2).join(' ') !== '--live') {
  console.error('Opt-in required: npm run experiment:m2 -- --live (prepared M1 package, no network)');
  process.exitCode = 2;
} else {
  const root = resolve(process.env.WINBIN_DATA_DIR ?? '.local/m1');
  const core = await openCore(root);
  let seed;
  try { seed = await core.seed(); } finally { core.index.close(); }
  const client = new Client({ name: 'winbin-m2-proof', version: '0.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath,
    args: [fileURLToPath(new URL('../src/mcp.js', import.meta.url))],
    env: { ...getDefaultEnvironment(), WINBIN_DATA_DIR: root }, stderr: 'pipe', maxBufferSize: 192 * 1024 });
  let diagnostics = 0;
  transport.stderr?.on('data', (bytes: Buffer) => { diagnostics += bytes.length; });
  try {
    await client.connect(transport, { timeout: 5000 });
    const tools = await client.listTools();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await client.callTool({ name, arguments: args }, { timeout: 20_000 });
      assert.equal(response.isError ?? false, false);
      assert.ok(Buffer.byteLength(JSON.stringify(response)) < 65536);
      const structured = response.structuredContent as { ok: boolean; result: Record<string, unknown> };
      assert.equal(structured.ok, true);
      return structured.result;
    };
    const search = await call('search_artifacts', { filename: 'compatctrl.dll' });
    const resolution = await call('resolve_artifact', { filename: 'compatctrl.dll', snapshot: search.snapshotId });
    const selected = resolution.candidate as { id: string };
    const first = await call('acquire_artifact', { candidateId: selected.id, snapshot: search.snapshotId });
    const repeat = await call('acquire_artifact', { candidateId: selected.id, snapshot: search.snapshotId });
    assert.equal(repeat.cacheHit, true);
    assert.equal(first.sha256, '53395103ac4eccd6174c371d8d397233a7fbf1f440cd206807271703bd1f4160');
    assert.equal(first.path, join(root, 'artifacts-v1', first.sha256 as string));
    assert.equal((await stat(first.path as string)).size, 198088);
    const actual = inspectPe(await readFile(first.path as string));
    assert.equal(actual.sha256, first.sha256);
    const { path: _privatePath, ...acquisition } = first;
    const proof = { experiment: 'E-M2-01', observedAt: new Date().toISOString(), node: process.version,
      generatorRevision: (await promisify(execFile)('git', ['rev-parse', 'HEAD'], { windowsHide: true })).stdout.trim(),
      seed, server: client.getServerVersion(), tools: tools.tools.map(tool => tool.name),
      snapshotId: search.snapshotId, candidateId: selected.id, acquisition,
      repeatCacheHit: repeat.cacheHit, localReferenceReturned: true, independentlyInspected: actual,
      stderrBytes: diagnostics, networkRequests: 0,
      networkEvidence: 'Local parser and stdio code path; no OS network trace recorded.',
      limitations: ['one_prepared_package', 'no_remote_sync', 'no_complete_Windows_coverage', 'signatures_not_checked'] };
    await writeFile(join(root, 'm2-proof.json'), JSON.stringify(proof, null, 2) + '\n');
    console.log(JSON.stringify(proof, null, 2));
  } finally { await client.close(); await transport.close(); }
}
