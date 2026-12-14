import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, linkSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HistoricalLedger } from '../src/historical-ledger.js';

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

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
      members: [{ name: 'payload.cab', bytes: 100, disposition: 'extracted', sha256: member, reason: null },
        { name: 'deferred.cab', bytes: 10, disposition: 'deferred', sha256: null, reason: 'Déferred' }] }));
    writeFileSync(adapterPath, JSON.stringify({ schemaVersion: 1, adapter: 'retained-adapter', packageSha256: outer, packageBytes: 1000, memberCount: 1,
      aggregateMemberBytes: 100, members: [{ name: 'payload.cab', bytes: 100, sha256: member }], networkRequests: 0, payloadExecution: false }));
    const ledgerBeforeAdmission = readFileSync(ledgerPath);
    const unpinned = spawnSync(process.execPath, ['dist/scripts/persist-b1-container-closure.js', ledgerPath, member,
      closurePath, adapterPath, 'test-adapter', '1', 'inventory-only'], { encoding: 'utf8', timeout: 5000, maxBuffer: 16384 });
    assert.equal(unpinned.error, undefined);
    assert.equal(unpinned.status, 1);
    assert.equal(unpinned.stdout, '');
    assert.deepEqual(readFileSync(ledgerPath), ledgerBeforeAdmission);
    const script = 'dist/scripts/persist-b1-container-closure.js';
    const closureSha256 = sha256(readFileSync(closurePath)), adapterSha256 = sha256(readFileSync(adapterPath));
    for (const [closurePin, adapterPin] of [[evidence, adapterSha256], [closureSha256, evidence]] as const) {
      const run = spawnSync(process.execPath, [script, ledgerPath, member, closurePath, closurePin,
        adapterPath, adapterPin, 'test-adapter', '1', 'inventory-only'], { encoding: 'utf8', timeout: 5000, maxBuffer: 16384 });
      assert.equal(run.error, undefined);
      assert.equal(run.status, 1);
      assert.equal(run.stdout, '');
      assert.match(run.stderr, /INTEGRITY_FAILURE/);
      assert.deepEqual(readFileSync(ledgerPath), ledgerBeforeAdmission);
    }
    const result = execFileSync(process.execPath, [script, ledgerPath, member,
      closurePath, closureSha256, adapterPath, adapterSha256, 'test-adapter', '1', 'inventory-only'], { encoding: 'utf8' });
    assert.equal(JSON.parse(result).memberCount, 2);
    const reopened = new HistoricalLedger(ledgerPath, { readOnly: true });
    assert.deepEqual(reopened.containerMembersByProfile('test-adapter', '1').map(row => row.name).sort(), ['deferred.cab', 'payload.cab']);
    reopened.close();

    const ledgerBefore = readFileSync(ledgerPath);
    for (const [path, marker] of [[adapterPath, 'retained-adapter'], [closurePath, 'Déferred']] as const) {
      const valid = readFileSync(path), offset = valid.indexOf(marker);
      assert(offset >= 0);
      const malformed = Buffer.from(valid);
      malformed[offset] = 0xff;
      writeFileSync(path, malformed);
      const run = spawnSync(process.execPath, ['dist/scripts/persist-b1-container-closure.js', ledgerPath, member,
        closurePath, path === closurePath ? sha256(malformed) : closureSha256,
        adapterPath, path === adapterPath ? sha256(malformed) : adapterSha256, 'test-adapter', '1', 'inventory-only'],
        { encoding: 'utf8', timeout: 5000, maxBuffer: 16384 });
      assert.equal(run.error, undefined);
      assert.equal(run.status, 1);
      assert.equal(run.stdout, '');
      assert.match(run.stderr, /Historical container receipt is not valid UTF-8/);
      assert(!run.stderr.includes(path));
      assert.deepEqual(readFileSync(ledgerPath), ledgerBefore);
      writeFileSync(path, valid);
    }
  } finally {
    try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* Windows may release SQLite handles after the test exits. */ }
  }
});


test('closure commands reject unavailable and unsafe receipts before output or ledger creation', () => {
  const root = mkdtempSync(join(tmpdir(), 'winbin-b1-receipts-'));
  try {
    const ledger = join(root, 'ledger.sqlite'), output = join(root, 'summary.json'), placeholder = join(root, 'input.json');
    const missing = join(root, 'private-unavailable.json'), oversize = join(root, 'private-oversize.json');
    const malformed = join(root, 'private-malformed.json'), linked = join(root, 'private-hardlink.json');
    writeFileSync(placeholder, '{}');
    writeFileSync(oversize, Buffer.alloc(128 * 1024 + 1, 32));
    writeFileSync(malformed, '{ malformed');
    linkSync(placeholder, linked);
    const cases = [
      [missing, 'SNAPSHOT_UNAVAILABLE'],
      [oversize, 'RESOURCE_LIMIT'],
      [malformed, 'INVALID_INPUT'],
      [linked, 'INTEGRITY_FAILURE'],
    ] as const;
    for (const [input, code] of cases) {
      for (const [script, args] of [
        ['reconcile-b1-container', [input, placeholder, output]],
        ['persist-b1-container-closure', [ledger, 'a'.repeat(64), input,
          code === 'INVALID_INPUT' ? sha256(readFileSync(malformed)) : 'a'.repeat(64),
          placeholder, sha256(readFileSync(placeholder)), 'test-adapter', '1', 'inventory-only']],
      ] as const) {
        const run = spawnSync(process.execPath, [join('dist', 'scripts', script + '.js'), ...args],
          { encoding: 'utf8', timeout: 5000, maxBuffer: 16384 });
        assert.equal(run.error, undefined);
        assert.equal(run.status, 1);
        assert.equal(run.stdout, '');
        assert.match(run.stderr, new RegExp(code));
        assert(!run.stderr.includes(input));
        assert(!existsSync(ledger));
        assert(!existsSync(output));
      }
    }
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
