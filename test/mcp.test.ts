import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { link, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { toolNames } from '../src/core.js';
import { LocalIndex } from '../src/index.js';
import { researchContextUri, software } from '../src/research.js';

const cliPath = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const serverPath = fileURLToPath(new URL('../src/mcp.js', import.meta.url));

async function cli(root: string, args: string[], timeout = 4000) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
    execFile(process.execPath, [cliPath, ...args], {
      env: { ...getDefaultEnvironment(), WINBIN_DATA_DIR: root }, timeout, maxBuffer: 65536, windowsHide: true,
    }, (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') { reject(error); return; }
      resolve({ code: error?.code as number | undefined ?? 0, stdout, stderr });
    });
  });
}

// This fixture starts eleven CLI subprocesses in sequence on shared CI hosts.
// Keep the individual subprocess and MCP request deadlines when budgeting the full fixture.
test('official stdio MCP handshake and five tools preserve CLI parity and stdout isolation', { timeout: 30_000 }, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-mcp-')));
  const client = new Client({ name: 'winbin-local-test', version: '0.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [serverPath],
    env: { ...getDefaultEnvironment(), WINBIN_DATA_DIR: root }, stderr: 'pipe', maxBufferSize: 65536 });
  let diagnostics = '';
  transport.stderr?.on('data', (bytes: Buffer) => { diagnostics += bytes.toString('utf8'); });
  const protocolErrors: Error[] = [];
  client.onerror = error => { protocolErrors.push(error); };
  t.after(async () => {
    await client.close();
    await transport.close();
    await rm(root, { recursive: true, force: true });
  });
  await client.connect(transport, { timeout: 3000 });
  assert.equal(client.getServerVersion()?.name, 'winbin-mcp');
  assert.equal(client.getServerVersion()?.version, software.version);
  assert.ok(client.getInstructions()?.includes(researchContextUri));
  const resources = await client.listResources();
  assert.deepEqual(resources.resources.map(resource => resource.uri), [researchContextUri]);
  const resource = await client.readResource({ uri: researchContextUri });
  const commandCitation = await cli(root, ['citation']);
  assert.equal(commandCitation.code, 0);
  const text = resource.contents[0]!;
  assert.ok('text' in text);
  const context = JSON.parse(text.text as string) as { catalog: { release: null; license: null; snapshotId: string } };
  assert.deepEqual(context, (JSON.parse(commandCitation.stdout) as { result: unknown }).result);
  assert.equal(context.catalog.release, null);
  assert.equal(context.catalog.license, null);
  assert.equal(context.catalog.snapshotId, ((await client.callTool({ name: 'get_index_status', arguments: {} })).structuredContent as { result: { snapshotId: string } }).result.snapshotId);
  await assert.rejects(client.readResource({ uri: 'winbin://not-a-resource' }));
  const listed = await client.listTools();
  assert.deepEqual(listed.tools.map(tool => tool.name).sort(), [...toolNames].sort());
  for (const [name, args, expectedCode] of [
    ['get_index_status', {}, 0],
    ['get_index_coverage', {}, 0],
    ['search_artifacts', {}, 0],
    ['resolve_artifact', {}, 1],
    ['search_artifacts', { build: '26100' }, 1],
    ['search_artifacts', { architecture: 'x64' }, 1],
    ['historical_compare', { filename: 'compatctrl.dll', product: 'Windows 11', architecture: 'x64', branch: null }, 1],
    ['historical_compare', { filename: 'compatctrl.dll', product: 'Windows 11', architecture: 'x64' }, 1],
    ['acquire_artifact', {}, 1],
    ['acquire_artifact', { candidateId: `sha256:${'a'.repeat(64)}`, url: 'https://example.com/unsafe' }, 1],
  ] as const) {
    const mcp = await client.callTool({ name, arguments: args }, { timeout: 3000 });
    // The invalid-input acquisition parity case can pay a cold-start cost on hosted macOS.
    // Keep the normal CLI deadline for every case and extend only this bounded child launch.
    const command = await cli(root, [name, JSON.stringify(args)], name === 'acquire_artifact' && 'url' in args ? 15_000 : undefined);
    assert.equal(command.code, expectedCode);
    const parsed: unknown = JSON.parse(command.stdout);
    assert.deepEqual(mcp.structuredContent, parsed);
    assert.equal(mcp.isError ?? false, expectedCode !== 0);
    assert.equal(mcp.content.length, 1);
    const content = mcp.content[0]!;
    assert.equal(content.type, 'text');
    if (content.type === 'text') {
      const value = parsed as { ok: boolean; error?: { message: string } };
      assert.equal(content.text, value.ok ? 'Completed.' : value.error?.message);
    }
    assert.ok(Buffer.byteLength(JSON.stringify(mcp)) < 65536);
    assert.ok(Buffer.byteLength(command.stdout) < 65536);
    assert.ok(!command.stdout.includes('ExperimentalWarning'));
  }
  const oversized = await client.callTool({ name: 'search_artifacts', arguments: { filename: 'x'.repeat(9000) } }, { timeout: 3000 });
  assert.equal(oversized.isError, true);
  assert.deepEqual((oversized.structuredContent as { error: { code: string } }).error.code, 'INVALID_INPUT');
  assert.deepEqual(protocolErrors, []);
  assert.ok(diagnostics.length < 8192);
  assert.ok(!diagnostics.includes('local startup failed'));
});

test('CLI errors remain one bounded JSON response with nonzero exit status', { timeout: 10000 }, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-cli-')));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  for (const args of [[], ['search_artifacts', '{'], ['get_index_status', '{}', 'extra'], ['citation', '{}'], ['seed', '{}']]) {
    const command = await cli(root, args);
    assert.equal(command.code, 1);
    const result = JSON.parse(command.stdout) as { ok: boolean; error: { code: string } };
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'INVALID_INPUT');
    assert.equal(command.stdout.trim().split('\n').length, 1);
    assert.ok(command.stdout.length < 1024);
    assert.deepEqual(await readdir(root), []);
    assert.ok(!command.stdout.includes('ExperimentalWarning'));
  }
});

test('CLI and MCP refuse the same near-limit structured response', { timeout: 30_000 }, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-response-budget-')));
  const client = new Client({ name: 'winbin-budget-test', version: '0.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [serverPath],
    env: { ...getDefaultEnvironment(), WINBIN_DATA_DIR: root }, stderr: 'pipe', maxBufferSize: 65536 });
  t.after(async () => {
    await client.close();
    await transport.close();
    await rm(root, { recursive: true, force: true });
  });
  const index = new LocalIndex(join(root, 'index.sqlite'));
  try {
    for (let i = 0; i < 39; i++) {
      const width = i === 38 ? 10 : 255;
      index.ingest({ sourceId: 'fixture'.padEnd(width, 'x'), recordId: String(i).padEnd(width, 'x'),
        packageSha256: 'a'.repeat(64), updateId: 'fixture'.padEnd(width, 'x'), kb: 'fixture'.padEnd(width, 'x'),
        filename: 'synthetic.dll', content: { sha256: 'b'.repeat(64), machine: 0x8664, timestamp: 0, sizeOfImage: 4096, format: 'PE32+' },
        classification: 'observed' });
    }
    const bytes = Buffer.byteLength(JSON.stringify({ ok: true, result: index.search({ limit: 1 }) }));
    assert.ok(bytes > 65000 && bytes < 65536);
  } finally { index.close(); }
  await client.connect(transport, { timeout: 3000 });
  const args = { limit: 1 };
  const mcp = await client.callTool({ name: 'search_artifacts', arguments: args }, { timeout: 3000 });
  const command = await cli(root, ['search_artifacts', JSON.stringify(args)]);
  assert.equal(command.code, 1);
  const refusal = JSON.parse(command.stdout);
  assert.equal(refusal.error.code, 'RESOURCE_LIMIT');
  assert.deepEqual(mcp.structuredContent, refusal);
  assert.equal(mcp.isError, true);
  assert.ok(Buffer.byteLength(command.stdout) < 1024);
});

test('invalid optional historical ledger does not disable local index tools', { timeout: 30_000 }, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-domain-isolation-')));
  const client = new Client({ name: 'winbin-domain-test', version: '0.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [serverPath],
    env: { ...getDefaultEnvironment(), WINBIN_DATA_DIR: root }, stderr: 'pipe', maxBufferSize: 65536 });
  t.after(async () => {
    await client.close();
    await transport.close();
    await rm(root, { recursive: true, force: true });
  });
  const baseline = await cli(root, ['get_index_status']);
  assert.equal(baseline.code, 0);
  const path = join(root, 'historical.sqlite');
  const invalid = Buffer.from('authored invalid historical database');
  await writeFile(path, invalid);
  const local = await cli(root, ['get_index_status']);
  assert.equal(local.code, 0);
  assert.deepEqual(JSON.parse(local.stdout), JSON.parse(baseline.stdout));
  await client.connect(transport, { timeout: 3000 });
  const mcpLocal = await client.callTool({ name: 'get_index_status', arguments: {} }, { timeout: 3000 });
  assert.deepEqual(mcpLocal.structuredContent, JSON.parse(local.stdout));
  for (const [name, args] of [
    ['historical_compare', { filename: 'synthetic.dll', product: 'fixture', architecture: 'x64', branch: null }],
    ['historical_reconstruction', { pairId: 'a'.repeat(64) }],
  ] as const) {
    const command = await cli(root, [name, JSON.stringify(args)]);
    const mcp = await client.callTool({ name, arguments: args }, { timeout: 3000 });
    assert.equal(command.code, 1);
    const refusal = JSON.parse(command.stdout);
    assert.equal(refusal.error.code, 'INCOMPATIBLE_SCHEMA');
    assert.deepEqual(mcp.structuredContent, refusal);
    assert.equal(mcp.isError, true);
  }
  assert.deepEqual(await readFile(path), invalid);
  assert.deepEqual((await readdir(root)).filter(name => name.startsWith('historical.sqlite')), ['historical.sqlite']);
  const linked = join(root, 'authored-linked-evidence');
  await link(path, linked);
  const linkedRefusal = await cli(root, ['historical_reconstruction', JSON.stringify({ pairId: 'a'.repeat(64) })]);
  assert.equal(linkedRefusal.code, 1);
  assert.equal(JSON.parse(linkedRefusal.stdout).error.code, 'INTEGRITY_FAILURE');
  assert.equal((await cli(root, ['get_index_status'])).code, 0);
  assert.deepEqual(await readFile(linked), invalid);
});
