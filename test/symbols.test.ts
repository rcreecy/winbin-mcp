import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePdbBytes, comparePdbIdentity, inspectPdbByteIdentity } from '../src/symbols.js';

const expected = { format: 'RSDS' as const, guid: '12345678-9abc-4def-8123-456789abcdef', age: 7, pathSha256: 'a'.repeat(64), pathBytes: 21 };

test('classifies matching, missing, unsupported and mismatched PDB identities', () => {
  assert.equal(comparePdbIdentity(expected, { ...expected, guid: expected.guid.toUpperCase() }), 'matched');
  assert.equal(comparePdbIdentity(expected, null), 'missing');
  assert.equal(comparePdbIdentity(expected, { ...expected, format: 'NB10' }), 'unsupported');
  assert.equal(comparePdbIdentity(expected, { ...expected, age: 8 }), 'mismatch');
  assert.throws(() => comparePdbIdentity({ ...expected, pathSha256: 'bad' }, expected), /Invalid expected/);
});

function pdbFixture(guid: string, age: number, dbiAge?: number): Buffer {
  const blockSize = 512, blockCount = dbiAge === undefined ? 5 : 6, directoryMapBlock = 2, directoryBlock = 3, streamBlock = 4;
  const bytes = Buffer.alloc(blockSize * blockCount);
  bytes.write('Microsoft C/C++ MSF 7.00\r\n\x1ADS\0\0\0', 0, 'binary');
  bytes.writeUInt32LE(blockSize, 32); bytes.writeUInt32LE(blockCount, 40); bytes.writeUInt32LE(32, 44); bytes.writeUInt32LE(directoryMapBlock, 52);
  bytes.writeUInt32LE(directoryBlock, directoryMapBlock * blockSize);
  const directory = bytes.subarray(directoryBlock * blockSize);
  directory.writeUInt32LE(2, 0); directory.writeUInt32LE(0, 4); directory.writeUInt32LE(28, 8);
  directory.writeUInt32LE(streamBlock, 12);
  const pdb = bytes.subarray(streamBlock * blockSize);
  const parts = guid.split('-');
  pdb.writeUInt32LE(parseInt(parts[0]!, 16), 12); pdb.writeUInt16LE(parseInt(parts[1]!, 16), 16); pdb.writeUInt16LE(parseInt(parts[2]!, 16), 18);
  Buffer.from(parts[3]!.padStart(4, '0') + parts[4]!.padStart(12, '0'), 'hex').copy(pdb, 20);
  pdb.writeUInt32LE(age, 8);
  if (dbiAge !== undefined) {
    directory.writeUInt32LE(4, 0);
    directory.writeUInt32LE(0, 12);
    directory.writeUInt32LE(64, 16);
    directory.writeUInt32LE(streamBlock, 20);
    directory.writeUInt32LE(streamBlock + 1, 24);
    const dbi = bytes.subarray((streamBlock + 1) * blockSize);
    dbi.writeInt32LE(-1, 0);
    dbi.writeUInt32LE(19990903, 4);
    dbi.writeUInt32LE(dbiAge, 8);
  }
  return bytes;
}

test('validates bounded PDB7 bytes against RSDS GUID and age', () => {
  const matching = pdbFixture(expected.guid, expected.age);
  assert.equal(comparePdbBytes(expected, matching), 'matched');
  assert.equal(comparePdbBytes(expected, matching.subarray(0, 4 * 512 + 27)), 'unsupported');
  assert.equal(comparePdbBytes(expected, pdbFixture('22345678-9abc-4def-8123-456789abcdef', expected.age)), 'mismatch');
  assert.equal(comparePdbBytes(expected, pdbFixture(expected.guid, expected.age + 1)), 'mismatch');
  assert.equal(comparePdbBytes(expected, Buffer.from('not-a-pdb')), 'unsupported');
  assert.equal(comparePdbBytes(expected, null), 'missing');
});

test('reports which PDB identity fields differ while preserving strict Info Stream matching', () => {
  const greaterInfoAge = pdbFixture(expected.guid, expected.age + 1, expected.age);
  assert.deepEqual(inspectPdbByteIdentity(expected, greaterInfoAge), {
    outcome: 'mismatch',
    infoGuidMatches: true,
    infoAge: expected.age + 1,
    dbiAge: expected.age,
  });
  assert.equal(comparePdbBytes(expected, greaterInfoAge), 'mismatch');
  const wrongGuid = pdbFixture('22345678-9abc-4def-8123-456789abcdef', expected.age, expected.age);
  assert.deepEqual(inspectPdbByteIdentity(expected, wrongGuid), {
    outcome: 'mismatch',
    infoGuidMatches: false,
    infoAge: expected.age,
    dbiAge: expected.age,
  });
  const missingDbi = pdbFixture(expected.guid, expected.age);
  assert.deepEqual(inspectPdbByteIdentity(expected, missingDbi), {
    outcome: 'matched',
    infoGuidMatches: true,
    infoAge: expected.age,
    dbiAge: null,
  });
  const truncatedDbi = greaterInfoAge.subarray(0, 5 * 512 + 63);
  assert.equal(inspectPdbByteIdentity(expected, truncatedDbi).dbiAge, null);
  const unknownDbi = Buffer.from(greaterInfoAge);
  unknownDbi.writeUInt32LE(0, 5 * 512 + 4);
  assert.equal(inspectPdbByteIdentity(expected, unknownDbi).dbiAge, null);
});
