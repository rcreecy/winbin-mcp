import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { LocalIndex } from '../src/index.js';
import type { IndexObservation, SearchQuery } from '../src/index.js';
import { WinbinError } from '../src/errors.js';

function observation(recordId = 'one', sha256 = 'a'.repeat(64)): IndexObservation {
  return { sourceId: 'microsoft-package', recordId, packageSha256: 'b'.repeat(64),
    updateId: 'update-one', kb: 'KB5045520', filename: 'example.dll',
    content: { sha256, machine: 0x8664, timestamp: 1, sizeOfImage: 4096, format: 'PE32+' }, classification: 'observed' };
}
function error(code: string) {
  return (value: unknown) => value instanceof WinbinError && value.code === code;
}
function memory(run: (index: LocalIndex) => void): void {
  const index = new LocalIndex(':memory:');
  try { run(index); } finally { index.close(); }
}
function removeTemporary(path: string): void {
  const target = resolve(path);
  assert.equal(dirname(target), realpathSync(tmpdir()));
  assert.ok(basename(target).startsWith('winbin-index-'));
  rmSync(target, { recursive: true });
}

test('explicit read-only local snapshots reject writes and preserve exact bytes', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'winbin-index-')));
  const path = join(root, 'snapshot.sqlite');
  try {
    const producer = new LocalIndex(path);
    producer.ingest(observation());
    const snapshotId = producer.status().snapshotId;
    producer.close();
    const original = readFileSync(path);
    const reader = new LocalIndex(path, { readOnly: true });
    try {
      assert.equal(reader.resolve({ filename: 'example.dll' }).snapshotId, snapshotId);
      assert.throws(() => reader.ingest(observation('another')), error('UNSUPPORTED'));
    } finally { reader.close(); }
    assert.deepEqual(readFileSync(path), original);
    const empty = join(root, 'empty.sqlite');
    writeFileSync(empty, Buffer.alloc(0));
    assert.throws(() => new LocalIndex(empty, { readOnly: true }), error('INCOMPATIBLE_SCHEMA'));
    assert.equal(readFileSync(empty).length, 0);
  } finally { removeTemporary(root); }
});

test('malformed hash types fail before SQLite binding or identity promotion', () => memory(index => {
  for (const sha256 of [['a'.repeat(64)], { toString: () => 'a'.repeat(64) }, null, 1]) {
    for (const classification of ['observed', 'declared', 'unresolved'] as const) {
      const input = observation();
      input.classification = classification;
      input.content!.sha256 = sha256 as unknown as string;
      assert.throws(() => index.ingest(input), error('INVALID_INPUT'));
      assert.equal(index.status().observationCount, 0);
    }
  }
}));

test('content deduplication retains every independent package observation and idempotent evidence', () => memory(index => {
  const first = index.ingest(observation());
  assert.equal(first.inserted, true);
  assert.equal(index.ingest(observation()).inserted, false);
  assert.equal(index.status().snapshotId, first.snapshotId);
  index.ingest({ ...observation('two'), packageSha256: 'c'.repeat(64), updateId: 'update-two', kb: 'KB9999999' });
  const result = index.resolve({ sha256: 'a'.repeat(64) });
  assert.equal(result.candidate.observations.length, 2);
  assert.equal(result.candidate.id, `sha256:${'a'.repeat(64)}`);
  assert.equal(index.status().artifactCount, 1);
  assert.equal(index.status().observationCount, 2);
  assert.equal(index.coverage().packages, 2);
}));

test('provisional identity is scoped to source and record, never filename or PE locator', () => memory(index => {
  index.ingest({ ...observation(), content: null, classification: 'unresolved' });
  index.ingest({ ...observation('two'), content: null, classification: 'declared' });
  const result = index.search({ filename: 'example.dll' });
  assert.equal(result.candidates.length, 2);
  assert.equal(new Set(result.candidates.map(candidate => candidate.id)).size, 2);
  assert.ok(result.candidates.every(candidate => candidate.id.startsWith('provisional:') && candidate.expected === null));
  assert.equal(index.status().artifactCount, 0);
  assert.equal(index.status().provisionalCount, 2);
  assert.throws(() => index.resolve({ filename: 'example.dll' }), value => {
    assert.ok(value instanceof WinbinError);
    assert.equal(value.code, 'AMBIGUOUS');
    assert.equal((value.details?.candidates as unknown[]).length, 2);
    assert.ok(Buffer.byteLength(JSON.stringify(value.toJSON())) < 2048);
    return true;
  });
}));

test('declared content hashes remain provisional until raw-byte observations exist', () => memory(index => {
  index.ingest({ ...observation(), classification: 'declared' });
  const declared = index.search({ sha256: 'a'.repeat(64) }).candidates[0]!;
  assert.ok(declared.id.startsWith('provisional:'));
  assert.equal(declared.expected, null);
  assert.equal(index.status().artifactCount, 0);
  assert.equal(declared.observations[0]!.fieldEvidence['content.sha256'], 'declared');
  assert.throws(() => index.resolve({ sha256: 'a'.repeat(64) }), error('INCOMPLETE_IDENTITY'));
  index.ingest(observation());
  const all = index.search();
  assert.equal(all.candidates.length, 2);
  assert.ok(all.candidates.some(candidate => candidate.id === declared.id));
  const observed = all.candidates.find(candidate => candidate.id.startsWith('sha256:'))!;
  assert.equal(index.status().artifactCount, 1);
  assert.equal(observed.observations[0]!.fieldEvidence['content.sha256'], 'observed');
  assert.equal(observed.observations[0]!.fieldEvidence.kb, 'declared');
  assert.equal(observed.observations[0]!.fieldEvidence.packageSha256, 'declared');
  assert.equal(observed.observations[0]!.evidenceObservedAt, null);
  assert.equal(observed.observations[0]!.evidenceRetrievedAt, null);
}));

test('same provisional observation resolves as incomplete and empty search does not assert nonexistence', () => memory(index => {
  assert.equal(index.search({ filename: 'missing.dll' }).candidates.length, 0);
  assert.throws(() => index.resolve({ filename: 'missing.dll' }), error('NO_MATCH'));
  index.ingest({ ...observation(), content: null });
  assert.throws(() => index.resolve({ filename: 'example.dll' }), error('INCOMPLETE_IDENTITY'));
  assert.equal(index.coverage().denominator, null);
  assert.equal(index.coverage().state, 'processed partial');
}));

test('preserves conflicting source records and fails closed on contradictory same-hash PE fields', () => memory(index => {
  index.ingest(observation());
  const changed = observation();
  changed.content!.timestamp = 2;
  assert.equal(index.ingest(changed).conflict, true);
  assert.equal(index.status().observationCount, 2);
  const result = index.search({ sha256: 'a'.repeat(64) });
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0]!.observations.length, 2);
  assert.equal(result.candidates[0]!.expected, null);
  assert.throws(() => index.resolve({ sha256: 'a'.repeat(64) }), error('INCOMPLETE_IDENTITY'));
  index.ingest({ ...observation(), content: null });
  assert.equal(index.search().candidates.length, 2);
}));

test('identical filename and locator never merge different content hashes', () => memory(index => {
  index.ingest(observation());
  index.ingest(observation('two', 'c'.repeat(64)));
  assert.equal(index.search().candidates.length, 2);
  // A caller page limit cannot suppress ambiguity during exact resolution.
  assert.throws(() => index.resolve({ filename: 'example.dll', limit: 1 }), error('AMBIGUOUS'));
}));

test('supports case-insensitive filename and conjunctive content/architecture filters only', () => memory(index => {
  index.ingest(observation());
  const other = observation('two', 'c'.repeat(64));
  other.content!.machine = 0xaa64;
  index.ingest(other);
  assert.equal(index.search({ filename: 'EXAMPLE.DLL', architecture: 0xaa64 }).candidates.length, 1);
  assert.equal(index.search({ sha256: 'a'.repeat(64), architecture: 0xaa64 }).candidates.length, 0);
  for (const value of [{ kb: 'KB5045520' }, { filename: 'example.dll', version: '1.0' }]) {
    assert.throws(() => index.search(value as SearchQuery), error('UNSUPPORTED'));
  }
}));

test('rejects invalid observation fields and query bounds before persistence', () => memory(index => {
  for (const query of [{ limit: 0 }, { limit: 101 }, { limit: 1.5 }, { architecture: -1 },
    { architecture: 65536 }, { filename: '../x.dll' }, { sha256: 'A'.repeat(64) }, { snapshot: 'latest' },
    { cursor: '' }, { cursor: 'a'.repeat(2049) }, { limit: undefined }]) {
    assert.throws(() => index.search(query as SearchQuery), error('INVALID_INPUT'));
  }
  for (const change of [{ sourceId: '' }, { recordId: 'a'.repeat(256) }, { packageSha256: 'bad' },
    { filename: '../x.dll' }, { filename: 'NUL.dll' }, { classification: 'verified' }, { sourceId: 'a\n' }]) {
    assert.throws(() => index.ingest({ ...observation(), ...change } as IndexObservation), error('INVALID_INPUT'));
  }
  const badPe = observation(); badPe.content!.sizeOfImage = 0;
  assert.throws(() => index.ingest(badPe), error('INVALID_INPUT'));
  assert.throws(() => index.ingest({ ...observation(), sourceId: '\ud800' }), error('INVALID_INPUT'));
  assert.equal(index.status().observationCount, 0);
}));

test('preserves bounded Unicode source identities without truncating evidence', () => memory(index => {
  const value = { ...observation(), sourceId: '\u6f22'.repeat(255), recordId: '\u5b57'.repeat(255),
    updateId: '\u66f4'.repeat(255), kb: '\u65b0'.repeat(255) };
  assert.equal(index.ingest(value).inserted, true);
  assert.equal(index.resolve().candidate.observations[0]!.sourceId, value.sourceId);
  assert.deepEqual(index.resolve().candidate.observations[0]!.content, value.content);
}));

test('snapshots are deterministic across ingestion order and identical reruns', () => {
  const a = new LocalIndex(':memory:'), b = new LocalIndex(':memory:');
  try {
    const one = observation(), two = observation('two', 'c'.repeat(64));
    a.ingest(one); a.ingest(two); b.ingest(two); b.ingest(one);
    assert.equal(a.status().snapshotId, b.status().snapshotId);
    assert.deepEqual(a.search(), b.search());
    assert.equal(a.ingest(one).snapshotId, b.status().snapshotId);
  } finally { a.close(); b.close(); }
});

test('opaque pagination binds normalized query, limit, and current snapshot', () => memory(index => {
  for (const [recordId, hash] of [['one', 'a'], ['two', 'b'], ['three', 'c']]) index.ingest(observation(recordId, hash!.repeat(64)));
  const first = index.search({ filename: 'EXAMPLE.DLL', limit: 1 });
  assert.ok(first.nextCursor);
  const second = index.search({ filename: 'example.dll', limit: 1, cursor: first.nextCursor, snapshot: first.snapshotId });
  assert.notEqual(first.candidates[0]!.id, second.candidates[0]!.id);
  const third = index.search({ filename: 'example.dll', limit: 1, cursor: second.nextCursor! });
  assert.equal(third.nextCursor, null);
  assert.equal(new Set([...first.candidates, ...second.candidates, ...third.candidates].map(candidate => candidate.id)).size, 3);
  assert.throws(() => index.search({ filename: 'other.dll', limit: 1, cursor: first.nextCursor! }), error('INVALID_INPUT'));
  assert.throws(() => index.search({ filename: 'example.dll', limit: 2, cursor: first.nextCursor! }), error('INVALID_INPUT'));
  assert.throws(() => index.resolve({ cursor: first.nextCursor! }), error('INVALID_INPUT'));
  index.ingest(observation('four', 'd'.repeat(64)));
  assert.throws(() => index.search({ filename: 'example.dll', limit: 1, cursor: first.nextCursor! }), error('INVALID_INPUT'));
  assert.throws(() => index.search({ snapshot: first.snapshotId }), error('SNAPSHOT_UNAVAILABLE'));
}));

test('local state persists evidence and rejects unknown schemas before querying observations', () => {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'winbin-index-')));
  try {
    const path = join(temp, 'index.sqlite');
    const first = new LocalIndex(path); first.ingest(observation()); const snapshot = first.status().snapshotId; first.close();
    const reopened = new LocalIndex(path);
    assert.equal(reopened.status().snapshotId, snapshot); assert.equal(reopened.resolve().candidate.observations.length, 1); reopened.close();
    // An underscore in SQLite LIKE is a wildcard; the schema allowlist must exclude only real internal names.
    const db = new DatabaseSync(path); db.exec('CREATE VIEW sqliteXsurprise AS SELECT 1'); db.close();
    assert.throws(() => new LocalIndex(path), error('INCOMPATIBLE_SCHEMA'));
    const version = join(temp, 'version.sqlite'); const unsupported = new DatabaseSync(version); unsupported.exec('PRAGMA user_version=999'); unsupported.close();
    assert.throws(() => new LocalIndex(version), error('INCOMPATIBLE_SCHEMA'));
  } finally { removeTemporary(temp); }
});

test('rejects tampered stored evidence without using it as acquisition constraints', () => {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'winbin-index-')));
  try {
    const path = join(temp, 'index.sqlite'); const index = new LocalIndex(path); index.ingest(observation()); index.close();
    const db = new DatabaseSync(path); db.prepare('UPDATE observations SET payload = ?').run('{}'.repeat(10000)); db.close();
    assert.throws(() => new LocalIndex(path), error('INTEGRITY_FAILURE'));
  } finally { removeTemporary(temp); }
});

test('bounds serialized response and observation count without discarding stored evidence', () => memory(index => {
  for (let i = 0; i < 200; i++) index.ingest(observation(`record-${i}`));
  assert.throws(() => index.search(), error('RESOURCE_LIMIT'));
  assert.equal(index.status().observationCount, 200);
  for (let i = 200; i < 1000; i++) index.ingest(observation(`record-${i}`));
  assert.equal(index.status().observationCount, 1000);
  assert.throws(() => index.ingest(observation('overflow')), error('RESOURCE_LIMIT'));
  assert.equal(index.status().observationCount, 1000);
  assert.equal(index.ingest(observation('record-0')).inserted, false);
}));

