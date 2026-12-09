import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HistoricalLedger } from '../src/historical-ledger.js';

test('production closure entrypoint projects adapter provenance before reconciliation', () => {
  const root = mkdtempSync(join(tmpdir(), 'winbin-b1-entrypoint-'));
  try {
    const ledgerPath = join(root, 'ledger.sqlite'), closurePath = join(root, 'closure.json'), adapterPath = join(root, 'adapter.json');
    const outer = 'a'.repeat(64), evidence = 'b'.repeat(64), member = 'c'.repeat(64), packageId = 'd'.repeat(64);
    const ledger = new HistoricalLedger(ledgerPath);
    const db = (ledger as unknown as { db: DatabaseSync }).db;
    db.prepare('INSERT INTO packages VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(packageId, member, 100, null, null, null, 'https://example.test/package.cab', evidence, outer, 1000, null, evidence, 'payload.cab');
    ledger.close();
    writeFileSync(closurePath, JSON.stringify({ schemaVersion: 1, outerSha256: outer, outerSize: 1000, outerEvidenceSha256: evidence,
      members: [{ name: 'payload.cab', bytes: 100, disposition: 'extracted', sha256: member, reason: null }] }));
    writeFileSync(adapterPath, JSON.stringify({ schemaVersion: 1, adapter: 'retained-adapter', packageSha256: outer, packageBytes: 1000, memberCount: 1,
      aggregateMemberBytes: 100, members: [{ name: 'payload.cab', bytes: 100, sha256: member }], networkRequests: 0, payloadExecution: false }));
    const result = execFileSync(process.execPath, ['dist/scripts/persist-b1-container-closure.js', ledgerPath, member, closurePath, adapterPath, 'test-adapter', '1', 'inventory-only'], { encoding: 'utf8' });
    assert.equal(JSON.parse(result).memberCount, 1);
    const reopened = new HistoricalLedger(ledgerPath, { readOnly: true });
    assert.equal(reopened.containerMembersByProfile('test-adapter', '1')[0]?.name, 'payload.cab');
    reopened.close();
  } finally {
    try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* Windows may release SQLite handles after the test exits. */ }
  }
});
