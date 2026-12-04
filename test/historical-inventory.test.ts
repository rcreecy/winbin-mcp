import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHistoricalInventory, reconcileHistoricalInventory } from '../src/historical-inventory.js';
import type { HistoricalInventory, HistoricalUpdate } from '../src/historical-inventory.js';
import { WinbinError } from '../src/errors.js';

const firstId = '00000000-0000-0000-0000-000000000001';
const secondId = '00000000-0000-0000-0000-000000000002';
function fixture(): HistoricalInventory {
  return { schemaVersion: 1, evidence: [{ id: 'source-a',
    url: 'https://www.catalog.update.microsoft.com/Search.aspx?q=KB5043080', sha256: 'a'.repeat(64), bytes: 1024,
    retrievedAt: '2026-12-04T00:00:00.000Z', parserRevision: 'h0-v1', extraction: 'parsed', pagination: 'terminal' }],
  releases: [{ evidenceId: 'source-a', recordId: 'release-1', product: 'Windows 11', branch: '24H2',
    build: '26100.1742', kb: 'KB5043080', releaseDate: '2024-09-10' }],
  updates: [{ evidenceId: 'source-a', recordId: 'update-1', updateId: firstId, revision: null,
    kbs: ['KB5043080'], title: 'Synthetic cumulative update', products: ['Windows 11'], architecture: null, packageFiles: null }] };
}
function invalid(value: unknown): boolean { return value instanceof WinbinError && value.code === 'INVALID_INPUT'; }

test('historical inventory keeps same-KB distinct Catalog identities and unresolved file sets', () => {
  const data = fixture();
  data.updates.push({ ...data.updates[0]!, updateId: secondId, recordId: 'update-2', architecture: 'ARM64' });
  const result = reconcileHistoricalInventory(data);
  assert.equal(result.updates.length, 2);
  assert.equal(result.links[0]!.updateIdentities.length, 2);
  assert.equal(result.coverage.packageFilesUnobservedUpdates, 2);
  assert.equal(result.coverage.historicalPackageDenominator, null);
  assert.equal(result.packageFileAssertions.length, 0);
  assert.equal(result.updates[0]!.revision, null);
  assert.equal(result.updates[0]!.assertions[0]!.architecture, null);
});

test('evidence changes retain conflicting declarations while unknowns are not conflicts', () => {
  const data = fixture();
  data.evidence.push({ ...data.evidence[0]!, id: 'source-b', sha256: 'b'.repeat(64), retrievedAt: '2026-12-04T01:00:00.000Z' });
  data.updates.push({ ...data.updates[0]!, evidenceId: 'source-b', title: 'Changed declaration', architecture: 'x64' });
  const result = reconcileHistoricalInventory(data);
  assert.equal(result.evidence.length, 2);
  assert.equal(result.updates[0]!.assertions.length, 2);
  assert.deepEqual(result.updates[0]!.conflicts, ['title']);
  data.updates.push({ ...data.updates[1]!, architecture: 'ARM64' });
  assert.deepEqual(reconcileHistoricalInventory(data).updates[0]!.conflicts, ['title', 'architecture']);
});

test('unknown and known upstream revisions never merge or select latest implicitly', () => {
  const data = fixture();
  data.updates.push({ ...data.updates[0]!, revision: 3, recordId: 'revision-3' });
  assert.equal(reconcileHistoricalInventory(data).updates.length, 2);
});

test('reconciliation is deterministic and idempotent under repeated unordered input', () => {
  const data = fixture();
  data.evidence.push({ ...data.evidence[0]!, id: 'source-b', sha256: 'b'.repeat(64) });
  data.updates.push({ ...data.updates[0]!, updateId: secondId, recordId: 'update-2',
    products: ['Server', 'Windows 11', 'Server'], kbs: ['KB5048667', 'KB5043080', 'KB5048667'] });
  const expected = reconcileHistoricalInventory(data);
  data.evidence.reverse(); data.updates.reverse(); data.updates.push({ ...data.updates[0]! });
  data.releases.push({ ...data.releases[0]! });
  assert.deepEqual(reconcileHistoricalInventory(data), expected);
  assert.deepEqual(parseHistoricalInventory(parseHistoricalInventory(data)), parseHistoricalInventory(data));
});

test('unsupported/truncated/paginated evidence cannot turn into complete empty coverage', () => {
  const data = fixture();
  data.releases = []; data.updates = [];
  data.evidence[0]!.extraction = 'unsupported'; data.evidence[0]!.pagination = 'unknown';
  assert.deepEqual(reconcileHistoricalInventory(data).coverage.queries, [
    { evidenceId: 'source-a', extraction: 'unsupported', pagination: 'unknown' },
  ]);
  data.evidence[0]!.extraction = 'truncated'; data.evidence[0]!.pagination = 'more';
  assert.equal(reconcileHistoricalInventory(data).coverage.queries[0]!.extraction, 'truncated');
  data.updates = fixture().updates; data.evidence[0]!.extraction = 'unsupported';
  assert.throws(() => parseHistoricalInventory(data), invalid);
});

test('file assertions preserve declared digest semantics without creating raw artifact identities', () => {
  const data = fixture();
  data.updates[0]!.packageFiles = [{ id: 'declared-file-1', filename: 'example.msu',
    url: 'https://download.windowsupdate.com/example.msu', bytes: 12345,
    digest: { algorithm: 'sha256', value: 'd'.repeat(64), semantics: 'unknown' } }];
  const result = reconcileHistoricalInventory(data);
  assert.equal(result.packageFileAssertions[0]!.file.digest!.semantics, 'unknown');
  assert.equal(result.coverage.packageFilesUnobservedUpdates, 0);
  assert.equal(result.coverage.historicalPackageDenominator, null);
  assert.equal('artifacts' in result, false);
});

test('strict validation rejects invalid references, conflicting evidence IDs and unsafe metadata URLs', () => {
  const mutations = [
    (data: HistoricalInventory) => { data.updates[0]!.evidenceId = 'absent'; },
    (data: HistoricalInventory) => { data.evidence.push({ ...data.evidence[0]!, sha256: 'b'.repeat(64) }); },
    (data: HistoricalInventory) => { data.evidence[0]!.url = 'https://localhost/Search.aspx?q=KB5043080'; },
    (data: HistoricalInventory) => { data.evidence[0]!.url = 'https://www.catalog.update.microsoft.com/Search.aspx?q=KB5043080&token=private'; },
    (data: HistoricalInventory) => { data.evidence[0]!.url = 'https://user:secret@learn.microsoft.com/en-us/windows/example'; },
    (data: HistoricalInventory) => { data.evidence[0]!.retrievedAt = '2026-02-30T00:00:00.000Z'; },
    (data: HistoricalInventory) => { data.evidence[0]!.bytes = 2 * 1024 * 1024 + 1; },
    (data: HistoricalInventory) => { data.updates[0]!.updateId = 'KB5043080'; },
  ];
  for (const mutation of mutations) { const data = fixture(); mutation(data); assert.throws(() => parseHistoricalInventory(data), invalid); }
  assert.throws(() => parseHistoricalInventory({ ...fixture(), privatePath: 'C:/private' }), invalid);
  assert.throws(() => parseHistoricalInventory({ ...fixture(), updates: Array.from({ length: 1001 }, () => fixture().updates[0]) }), invalid);
});

test('invalid package descriptors cannot smuggle paths, unsafe providers or malformed digests', () => {
  const data = fixture();
  const file: NonNullable<HistoricalUpdate['packageFiles']>[number] = {
    id: 'file', filename: 'example.msu', url: null, bytes: null, digest: null,
  };
  for (const changed of [ { filename: '../example.msu' }, { url: 'https://example.org/example.msu' },
    { bytes: -1 }, { digest: { algorithm: 'sha256', value: 'a'.repeat(40), semantics: 'raw-package' } } ]) {
    data.updates[0]!.packageFiles = [{ ...file, ...changed } as typeof file];
    assert.throws(() => parseHistoricalInventory(data), invalid);
  }
});
