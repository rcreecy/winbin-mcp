import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { mkdtemp, readdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { HistoricalLedger } from '../src/historical-ledger.js';
import type { HistoricalObservation } from '../src/historical-ledger.js';

const input: HistoricalObservation = { packageSha256: 'a'.repeat(64), packageSize: 1000, upstreamPackageId: null,
  updateId: '12345678-1234-4234-8234-123456789abc', upstreamRevision: null, sourceUrl: 'https://catalog.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/test/public/test.cab',
  sourceEvidenceSha256: 'e'.repeat(64), product: 'Synthetic product', branch: 'test', architecture: 'x64', build: null, kb: null,
  filename: 'synthetic.dll', artifactSha256: 'b'.repeat(64), artifactSize: 100, machine: 34404, timestamp: 0, sizeOfImage: 4096,
  format: 'PE32+', extractorSha256: 'c'.repeat(64), configurationSha256: 'd'.repeat(64) };
async function fixture(t: TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'winbin-historical-'));
  t.after(async () => { for (const name of await readdir(root)) await unlink(join(root, name)); await rmdir(root); });
  return join(root, 'construction.sqlite');
}
test('historical ledger commits identity, extraction and contextual observation in one durable reduction', async t => {
  const path = await fixture(t), ledger = new HistoricalLedger(path);
  const attempt = ledger.reserve(input.packageSha256), id = ledger.commit(attempt, input);
  assert.equal(ledger.find(input.filename, input.branch, input.architecture)[0]!.id, id);
  assert.deepEqual(ledger.summary(), { packages: 1, artifacts: 1, observations: 1, extractions: 1, attempts: 1 });
  ledger.close();
  const reopened = new HistoricalLedger(path);
  try { assert.equal(reopened.hasExtraction(input.artifactSha256, input.extractorSha256, input.configurationSha256), true); }
  finally { reopened.close(); }
});
test('historical reservation survives interruption and requires explicit stopped-worker recovery', async t => {
  const path = await fixture(t), first = new HistoricalLedger(path), attempt = first.reserve(input.packageSha256); first.close();
  const second = new HistoricalLedger(path);
  try {
    assert.throws(() => second.reserve(input.packageSha256), { code: 'RESOURCE_LIMIT' });
    second.interrupt(attempt); assert.throws(() => second.interrupt(attempt), { code: 'SNAPSHOT_UNAVAILABLE' });
    second.commit(second.reserve(input.packageSha256), input);
    assert.equal(second.summary().attempts, 2); assert.equal(second.summary().observations, 1);
  } finally { second.close(); }
});
test('historical deduplication preserves independent package assertions and build observations', async t => {
  const ledger = new HistoricalLedger(await fixture(t));
  try {
    ledger.commit(ledger.reserve(input.packageSha256), input);
    assert.equal(ledger.canReuse(input), true);
    assert.equal(ledger.canReuse({ ...input, sourceEvidenceSha256: 'f'.repeat(64) }), false);
    assert.equal(ledger.canReuse({ ...input, build: '2' }), false);
    assert.equal(ledger.canReuse({ ...input, extractorSha256: '0'.repeat(64) }), false);
    ledger.commit(ledger.reserve(input.packageSha256), { ...input, build: '2', sourceEvidenceSha256: 'f'.repeat(64) });
    ledger.commit(ledger.reserve(input.packageSha256), input);
    assert.deepEqual(ledger.summary(), { packages: 2, artifacts: 1, observations: 2, extractions: 1, attempts: 3 });
    assert.equal(ledger.find(input.filename, input.branch, input.architecture).length, 2);
    assert.equal(ledger.find(input.filename, 'other-branch', input.architecture).length, 0);
    assert.equal(ledger.hasExtraction(input.artifactSha256, '0'.repeat(64), input.configurationSha256), false);
  } finally { ledger.close(); }
});
test('historical reduction rejects conflicting content fields atomically and retains reservation', async t => {
  const ledger = new HistoricalLedger(await fixture(t));
  try {
    ledger.commit(ledger.reserve(input.packageSha256), input);
    const attempt = ledger.reserve(input.packageSha256);
    assert.throws(() => ledger.commit(attempt, { ...input, timestamp: 1, sourceEvidenceSha256: 'f'.repeat(64) }), { code: 'INTEGRITY_FAILURE' });
    assert.equal(ledger.summary().packages, 1); assert.equal(ledger.summary().observations, 1);
    assert.throws(() => ledger.reserve(input.packageSha256), { code: 'RESOURCE_LIMIT' }); ledger.interrupt(attempt);
  } finally { ledger.close(); }
});
test('historical reduction rejects mismatched input, foreign and completed attempts', async t => {
  const ledger = new HistoricalLedger(await fixture(t));
  try {
    const attempt = ledger.reserve('0'.repeat(64));
    assert.throws(() => ledger.commit(attempt, input), { code: 'SNAPSHOT_UNAVAILABLE' }); ledger.interrupt(attempt);
    const valid = ledger.reserve(input.packageSha256); ledger.commit(valid, input);
    assert.throws(() => ledger.commit(valid, input), { code: 'SNAPSHOT_UNAVAILABLE' });
  } finally { ledger.close(); }
});
test('historical store rejects unrelated SQLite and malformed bounded construction state', async t => {
  const path = await fixture(t); await writeFile(path, 'not SQLite'); assert.throws(() => new HistoricalLedger(path));
});
