import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePdbIdentity } from '../src/symbols.js';

const expected = { format: 'RSDS' as const, guid: '12345678-9abc-4def-8123-456789abcdef', age: 7, pathSha256: 'a'.repeat(64), pathBytes: 21 };

test('classifies matching, missing, unsupported and mismatched PDB identities', () => {
  assert.equal(comparePdbIdentity(expected, { ...expected, guid: expected.guid.toUpperCase() }), 'matched');
  assert.equal(comparePdbIdentity(expected, null), 'missing');
  assert.equal(comparePdbIdentity(expected, { ...expected, format: 'NB10' }), 'unsupported');
  assert.equal(comparePdbIdentity(expected, { ...expected, age: 8 }), 'mismatch');
  assert.throws(() => comparePdbIdentity({ ...expected, pathSha256: 'bad' }, expected), /Invalid expected/);
});
