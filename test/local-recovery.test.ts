import assert from 'node:assert/strict';
import { execFile as execFileCallback } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { LocalIndex } from '../src/index.js';
import { packageIdentity } from '../src/package-source.js';
import { checkpointDigest, claimCheckpoint, finalizeCheckpoint, initialCheckpoint } from '../src/checkpoint.js';
import { restoreHosted } from '../src/hosted-maintenance.js';

const execFile = (file: string, args: string[], root: string) => new Promise<{ code: number; stdout: string }>((resolve, reject) => {
  execFileCallback(process.execPath, [file, ...args], { env: { ...getDefaultEnvironment(), WINBIN_DATA_DIR: root }, timeout: 10000 },
    (error, stdout) => { if (error && typeof error.code !== 'number') reject(error); else resolve({ code: error?.code as number | undefined ?? 0, stdout }); });
});
const cliPath = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const mcpPath = fileURLToPath(new URL('../src/mcp.js', import.meta.url));
async function removeTemporary(path: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try { await rm(path, { recursive: true, force: true }); return; }
    catch (error) { if (attempt >= 8) throw error; await new Promise(resolve => setTimeout(resolve, 250)); }
  }
}
async function closeBounded(action: () => Promise<void>): Promise<void> {
  await Promise.race([action().catch(() => {}), new Promise<void>(resolve => setTimeout(resolve, 1000))]);
}
const expectedKnownSha = '53395103ac4eccd6174c371d8d397233a7fbf1f440cd206807271703bd1f4160';
const expectedKnownPackageSha = packageIdentity.sha256;
const known = { sourceId: packageIdentity.url, recordId: 'compatctrl.dll', packageSha256: expectedKnownPackageSha,
  updateId: packageIdentity.updateId, kb: packageIdentity.kb, filename: 'compatctrl.dll', classification: 'observed' as const,
  content: { sha256: expectedKnownSha, machine: 34404,
    timestamp: 3755329859, sizeOfImage: 188416, format: 'PE32+' as const } };
const alternate = { ...known, recordId: 'compatctrl-alt.dll', packageSha256: 'b'.repeat(64), updateId: 'alternate-update',
  content: { ...known.content, sha256: 'a'.repeat(64) } };

function completedCheckpoint() {
  const initial = initialCheckpoint('a'.repeat(40), { runId: '90201', attempt: 1 });
  const claimed = claimCheckpoint(initial, checkpointDigest(initial), 'a'.repeat(40), { runId: '90201', attempt: 1 }, '2026-12-09T20:00:00.000Z')!;
  return finalizeCheckpoint(claimed, checkpointDigest(claimed), { state: 'processed_partial', observation: known }, '2026-12-09T20:00:01.000Z');
}
function assertKnownResolution(value: unknown, expectedSnapshot: string): void {
  const result = (value as { result: { snapshotId: string; candidate: { id: string; expected: { sha256: string }; observations: Array<{ recordId: string; packageSha256: string }> } } }).result;
  assert.equal(result.snapshotId, expectedSnapshot);
  assert.equal(result.candidate.id, `sha256:${expectedKnownSha}`);
  assert.equal(result.candidate.expected.sha256, expectedKnownSha);
  assert.ok(result.candidate.observations.some(observation => observation.recordId === 'compatctrl.dll' && observation.packageSha256 === expectedKnownPackageSha));
}
function assertSnapshot(value: unknown, expectedSnapshot: string): void {
  const response = value as { result?: { snapshotId?: string }; error?: { details?: { snapshotId?: string } } };
  assert.equal(response.result?.snapshotId ?? response.error?.details?.snapshotId, expectedSnapshot);
}

test('restored inert index preserves CLI/MCP exact, empty and ambiguous outcomes', { timeout: 30000 }, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-recovery-')));
  const completed = completedCheckpoint();
  const restored = await restoreHosted(completed, root);
  assert.equal(restored.snapshotId, completed.processing.snapshotId);
  assert.equal(known.content.sha256, expectedKnownSha);
  assert.equal(known.packageSha256, expectedKnownPackageSha);
  const index = new LocalIndex(join(root, 'index.sqlite'));
  const expectedQuerySnapshot = index.ingest(alternate).snapshotId;
  index.close();

  const transport = new StdioClientTransport({ command: process.execPath, args: [mcpPath], env: { ...getDefaultEnvironment(), WINBIN_DATA_DIR: root }, stderr: 'pipe', maxBufferSize: 65536 });
  const client = new Client({ name: 'winbin-recovery-test', version: '0.0.0' });
  t.after(async () => { await closeBounded(() => transport.close()); await closeBounded(() => client.close()); await removeTemporary(root); });
  await client.connect(transport, { timeout: 5000 });
  const cases = [
    { name: 'resolve_artifact', args: { filename: 'compatctrl.dll', sha256: known.content.sha256 }, code: 0 },
    { name: 'search_artifacts', args: { filename: 'missing.dll' }, code: 0 },
    { name: 'resolve_artifact', args: { filename: 'compatctrl.dll' }, code: 1 },
  ] as const;
  for (const item of cases) {
    const cli = await execFile(cliPath, [item.name, JSON.stringify(item.args)], root);
    const parsed = JSON.parse(cli.stdout) as { ok: boolean; result?: { snapshotId?: string }; error?: { code: string } };
    t.diagnostic(JSON.stringify({ item, cliCode: cli.code, cliOk: parsed.ok, snapshotId: parsed.result?.snapshotId, errorCode: parsed.error?.code }));
    assert.equal(cli.code, item.code);
    if (item.name === 'resolve_artifact' && item.code === 0) assertKnownResolution(parsed, expectedQuerySnapshot);
    else assertSnapshot(parsed, expectedQuerySnapshot);
    const mcp = await client.callTool({ name: item.name, arguments: item.args });
    const mcpResult = mcp.structuredContent as { ok: boolean; result?: { snapshotId?: string }; error?: { code: string } };
    t.diagnostic(JSON.stringify({ mcpOk: mcpResult.ok, snapshotId: mcpResult.result?.snapshotId, errorCode: mcpResult.error?.code }));
    if (item.name === 'resolve_artifact' && item.code === 0) assertKnownResolution(mcp.structuredContent, expectedQuerySnapshot);
    else assertSnapshot(mcp.structuredContent, expectedQuerySnapshot);
    assert.deepEqual(mcp.structuredContent, parsed);
    assert.equal(mcp.isError ?? false, item.code !== 0);
    if (item.code !== 0) assert.equal((parsed as { error: { code: string } }).error.code, 'AMBIGUOUS');
    else if (item.name === 'search_artifacts') assert.equal((parsed as unknown as { result: { candidates: unknown[] } }).result.candidates.length, 0);
  }
});

test('restore rejects mismatched destination without changing existing local state', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-recovery-preserve-')));
  t.after(() => removeTemporary(root));
  const index = new LocalIndex(join(root, 'index.sqlite'));
  const before = index.ingest(alternate).snapshotId;
  index.close();
  await assert.rejects(restoreHosted(completedCheckpoint(), root), error => error instanceof Error && error.message.includes('Local observations differ'));
  const reopened = new LocalIndex(join(root, 'index.sqlite'));
  assert.equal(reopened.status().snapshotId, before);
  assert.equal(reopened.status().observationCount, 1);
  reopened.close();
});
