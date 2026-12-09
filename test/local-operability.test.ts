import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { LocalIndex } from '../src/index.js';

const cliPath = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const serverPath = fileURLToPath(new URL('../src/mcp.js', import.meta.url));
const firstObservation = {
  sourceId: 'synthetic-local-source', recordId: 'record-one', packageSha256: 'a'.repeat(64), updateId: 'synthetic-update-one', kb: 'KB-SYNTHETIC-1',
  filename: 'sample.dll', content: { sha256: 'b'.repeat(64), machine: 34404, timestamp: 1, sizeOfImage: 4096, format: 'PE32+' as const }, classification: 'observed' as const,
};
const secondObservation = { ...firstObservation, recordId: 'record-two', packageSha256: 'c'.repeat(64), updateId: 'synthetic-update-two', kb: 'KB-SYNTHETIC-2', content: { ...firstObservation.content, sha256: 'd'.repeat(64) } };

async function cli(root: string, args: string[]) {
  return new Promise<{ code: number; value: unknown }>((resolve, reject) => execFile(process.execPath, [cliPath, ...args], {
    env: { ...getDefaultEnvironment(), WINBIN_DATA_DIR: root }, timeout: 5000, maxBuffer: 65536, windowsHide: true,
  }, (error, stdout, stderr) => {
    if (stderr) reject(new Error(`CLI wrote diagnostics: ${stderr}`));
    if (error && typeof error.code !== 'number') { reject(error); return; }
    resolve({ code: error?.code as number | undefined ?? 0, value: JSON.parse(stdout) });
  }));
}

async function mcp(root: string, calls: Array<{ name: string; args: Record<string, unknown> }>) {
  const client = new Client({ name: 'winbin-local-operability', version: '0.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [serverPath],
    env: { ...getDefaultEnvironment(), WINBIN_DATA_DIR: root }, stderr: 'pipe', maxBufferSize: 65536 });
  await client.connect(transport, { timeout: 4000 });
  try {
    return await Promise.all(calls.map(async call => ({ name: call.name, response: await client.callTool({ name: call.name, arguments: call.args }) })));
  } finally { await client.close(); await transport.close(); }
}

test('offline operator path keeps empty, resolved, ambiguous and reopened CLI/MCP results aligned', { timeout: 20000 }, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-operability-')));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  const emptyCalls = [
    { name: 'get_index_status', args: {} }, { name: 'get_index_coverage', args: {} },
    { name: 'search_artifacts', args: { filename: 'sample.dll' } }, { name: 'resolve_artifact', args: { filename: 'sample.dll' } },
  ];
  const emptyCli = [];
  for (const call of emptyCalls) emptyCli.push({ ...call, cli: await cli(root, [call.name, JSON.stringify(call.args)]) });
  assert.equal(emptyCli[0]!.cli.code, 0); assert.equal(emptyCli[1]!.cli.code, 0); assert.equal(emptyCli[2]!.cli.code, 0); assert.equal(emptyCli[3]!.cli.code, 1);
  assert.equal((emptyCli[3]!.cli.value as { error: { code: string } }).error.code, 'NO_MATCH');
  const emptyMcp = await mcp(root, emptyCalls);
  for (const call of emptyCli) assert.deepEqual(emptyMcp.find(item => item.name === call.name)!.response.structuredContent, call.cli.value);

  const index = new LocalIndex(join(root, 'index.sqlite'));
  const seeded = index.ingest(firstObservation);
  index.close();
  const reopened = new LocalIndex(join(root, 'index.sqlite'), { readOnly: true });
  assert.deepEqual(reopened.search({ filename: 'sample.dll' }).candidates[0]!.id, `sha256:${firstObservation.content.sha256}`);
  assert.equal(reopened.status().snapshotId, seeded.snapshotId);
  reopened.close();

  const resolvedCalls = [{ name: 'get_index_status', args: {} }, { name: 'search_artifacts', args: { filename: 'sample.dll' } }, { name: 'resolve_artifact', args: { filename: 'sample.dll' } }];
  const resolvedCli = await Promise.all(resolvedCalls.map(async call => ({ ...call, cli: await cli(root, [call.name, JSON.stringify(call.args)]) })));
  assert.ok(resolvedCli.every(call => call.cli.code === 0));
  const resolvedMcp = await mcp(root, resolvedCalls);
  for (const call of resolvedCli) assert.deepEqual(resolvedMcp.find(item => item.name === call.name)!.response.structuredContent, call.cli.value);

  const ambiguous = new LocalIndex(join(root, 'index.sqlite'));
  ambiguous.ingest(secondObservation); ambiguous.close();
  const ambiguousCli = await cli(root, ['resolve_artifact', JSON.stringify({ filename: 'sample.dll' })]);
  assert.equal(ambiguousCli.code, 1);
  assert.equal((ambiguousCli.value as { error: { code: string } }).error.code, 'AMBIGUOUS');
  const ambiguousMcp = await mcp(root, [{ name: 'resolve_artifact', args: { filename: 'sample.dll' } }]);
  assert.equal(ambiguousMcp[0]!.response.isError, true);
  assert.equal((ambiguousMcp[0]!.response.structuredContent as { error: { code: string } }).error.code, 'AMBIGUOUS');
});
