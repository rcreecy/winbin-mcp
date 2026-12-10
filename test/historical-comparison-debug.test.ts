import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openCore } from '../src/core.js';
import { verifyHistoricalComparisonManifest } from '../src/historical-comparison.js';
import { HistoricalLedger } from '../src/historical-ledger.js';

test('portable comparison binds observed RSDS identity only to its selected observation', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-comparison-debug-')));
  const path = join(root, 'historical.sqlite');
  const ledger = new HistoricalLedger(path);
  const filename = 'version.dll', product = 'Windows 11', branch = '24H2', architecture = 'x64';
  try {
    for (const [packageByte, artifactByte] of [['a', 'b'], ['c', 'd']]) {
      const packageSha256 = packageByte!.repeat(64), artifactSha256 = artifactByte!.repeat(64);
      ledger.commit(ledger.reserve(packageSha256), {
        filename, product, branch, architecture, packageSha256, packageSize: 2048,
        upstreamPackageId: null, upstreamRevision: null, updateId: null, build: null, kb: null,
        sourceUrl: 'https://catalog.update.microsoft.com/package.cab', sourceEvidenceSha256: 'e'.repeat(64),
        artifactSha256, artifactSize: 1024, machine: 34404, timestamp: 1, sizeOfImage: 4096, format: 'PE32+',
        extractorSha256: 'f'.repeat(64), configurationSha256: '1'.repeat(64),
      });
    }
  } finally { ledger.close(); }
  const reader = await openCore(root);
  t.after(async () => {
    reader.close();
    await rm(root, { recursive: true, force: true });
  });
  const query = { filename, product, branch, architecture, limit: 1 };
  async function compare() {
    const value = await reader.execute('historical_compare', query);
    assert.ok(value.ok);
    return value.result as { snapshotId: string; manifest: Record<string, unknown> };
  }
  const initial = await compare();
  assert.equal(initial.manifest.schemaVersion, 3);
  assert.deepEqual(verifyHistoricalComparisonManifest(initial.manifest), initial.manifest);

  const writer = new DatabaseSync(path);
  const guid = '12345678-9abc-4def-8123-456789abcdef', artifactSha256 = 'b'.repeat(64);
  const evidenceSha256 = '2'.repeat(64);
  try {
    const observation = writer.prepare('SELECT id, package_id FROM observations WHERE artifact_sha256=?').get(artifactSha256)!;
    writer.prepare('INSERT INTO structural_members VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run('debug-test', observation.package_id!, artifactSha256, filename, filename, artifactSha256, 1024, 'observed-pe', null, null);
    const add = writer.prepare('INSERT INTO structural_debug VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
    add.run('debug-test', 0, 2, 0, 0, 0, 48, evidenceSha256, guid, 1, '3'.repeat(64), 24);
    add.run('debug-test', 1, 2, 0, 0, 0, 48, evidenceSha256, guid, 1, '3'.repeat(64), 24);
    const updated = await compare();
    assert.notEqual(updated.snapshotId, initial.snapshotId);
    assert.equal(updated.manifest.schemaVersion, 4);
    assert.deepEqual(updated.manifest.debugIdentities, [{ observationId: observation.id, guid, age: 1, evidenceSha256 }]);
    assert.deepEqual(verifyHistoricalComparisonManifest(JSON.parse(JSON.stringify(updated.manifest))), updated.manifest);
    assert.throws(() => verifyHistoricalComparisonManifest({
      ...updated.manifest, debugIdentities: [{ observationId: observation.id, guid, age: 2, evidenceSha256 }],
    }), /digest mismatch/);
    assert.throws(() => verifyHistoricalComparisonManifest({
      ...updated.manifest, debugIdentities: [{ observationId: '4'.repeat(64), guid, age: 1, evidenceSha256 }],
    }), /observation/);
    assert.equal(JSON.stringify(updated.manifest).includes('3'.repeat(64)), false);
    for (let ordinal = 2; ordinal <= 65; ordinal++) {
      add.run('debug-test', ordinal, 2, 0, 0, 0, 48, evidenceSha256, guid, ordinal, '3'.repeat(64), 24);
    }
    const overflow = await reader.execute('historical_compare', query);
    assert.equal(overflow.ok, false);
    if (!overflow.ok) assert.equal(overflow.error.code, 'RESOURCE_LIMIT');
    writer.prepare('DELETE FROM structural_debug WHERE member_id=?').run('debug-test');
    assert.deepEqual(await compare(), initial);
  } finally { writer.close(); }
});
