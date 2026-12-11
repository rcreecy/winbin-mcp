import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { comparePdbBytes, comparePdbIdentity, createPdb7VerificationReceipt, inspectPdbByteIdentity, verifyPdb7RsdsDbi } from '../src/symbols.js';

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

function modernPdb(infoAge: number, dbiAge: number, guid = expected.guid): Buffer {
  const size = 512;
  const previousLayout = pdbFixture(guid, infoAge, dbiAge);
  // Reserve block 0 and both free-page maps. Move the test directory and selected streams.
  const bytes = Buffer.alloc(size * 7);
  previousLayout.copy(bytes, 0, 0, size);
  previousLayout.copy(bytes, 4 * size, 3 * size);
  bytes.writeUInt32LE(1, 36);
  bytes.writeUInt32LE(7, 40);
  bytes.writeUInt32LE(28, 44);
  bytes.writeUInt32LE(3, 52);
  bytes.writeUInt32LE(4, 3 * size);
  bytes.writeUInt32LE(5, 4 * size + 20);
  bytes.writeUInt32LE(6, 4 * size + 24);
  bytes.writeUInt32LE(20000404, 5 * size);
  return bytes;
}

test('verifies supported DBI age and preserves the exact Info Stream comparator', () => {
  const image = { ...expected, age: 1 };
  const liveShape = modernPdb(3, 1);
  assert.equal(comparePdbBytes(image, liveShape), 'mismatch');
  assert.deepEqual(verifyPdb7RsdsDbi(image, liveShape), {
    profile: 'pdb7-rsds-dbi-v1', outcome: 'matched', structureValid: true,
    infoGuidMatches: true, infoAge: 3, dbiAge: 1, infoAgeAtLeastRsds: true, dbiAgeMatchesRsds: true,
  });
  assert.equal(verifyPdb7RsdsDbi(image, modernPdb(1, 1)).outcome, 'matched');
  const v110 = modernPdb(1, 1);
  v110.writeUInt32LE(20091201, 6 * 512 + 4);
  assert.equal(verifyPdb7RsdsDbi(image, v110).outcome, 'matched');
  assert.equal(verifyPdb7RsdsDbi(image, null).outcome, 'missing');
});

test('reports mismatches for individually well-formed conflicting GUID and ages', () => {
  const image = { ...expected, age: 2 };
  const wrongGuid = verifyPdb7RsdsDbi(image, modernPdb(3, 2, '22345678-9abc-4def-8123-456789abcdef'));
  assert.equal(wrongGuid.outcome, 'mismatch');
  assert.equal(wrongGuid.infoGuidMatches, false);
  const olderInfo = verifyPdb7RsdsDbi(image, modernPdb(1, 2));
  assert.equal(olderInfo.outcome, 'mismatch');
  assert.equal(olderInfo.infoAgeAtLeastRsds, false);
  const wrongDbi = verifyPdb7RsdsDbi(image, modernPdb(3, 1));
  assert.equal(wrongDbi.outcome, 'mismatch');
  assert.equal(wrongDbi.dbiAgeMatchesRsds, false);
});

test('modern verification rejects legacy, incomplete, overlapping and invalid layouts', () => {
  const image = { ...expected, age: 1 };
  const malformed = (mutate: (bytes: Buffer) => void): Buffer => {
    const bytes = modernPdb(3, 1);
    mutate(bytes);
    return bytes;
  };
  const bad = [
    modernPdb(3, 0),
    modernPdb(3, 1, '12345678-0000-0000-0000-000000000000'),
    malformed(bytes => bytes.writeUInt32LE(3, 3 * 512)),
    malformed(bytes => bytes.writeUInt32LE(2, 3 * 512)),
    malformed(bytes => bytes.writeUInt32LE(0, 36)),
    pdbFixture(expected.guid, 1),
    modernPdb(3, 1).subarray(0, 6 * 512 + 63),
    malformed(bytes => bytes.writeUInt32LE(20040203, 5 * 512)),
    malformed(bytes => bytes.writeUInt32LE(19970606, 6 * 512 + 4)),
    malformed(bytes => bytes.writeUInt32LE(0, 6 * 512)),
    malformed(bytes => bytes.writeInt32LE(-1, 6 * 512 + 24)),
    malformed(bytes => bytes.writeInt32LE(4, 6 * 512 + 52)),
    malformed(bytes => bytes.writeUInt32LE(5, 4 * 512 + 24)),
    malformed(bytes => bytes.writeUInt32LE(4, 4 * 512 + 24)),
    malformed(bytes => bytes.writeUInt32LE(2, 4 * 512 + 24)),
    malformed(bytes => bytes.writeUInt32LE(7, 4 * 512 + 24)),
    malformed(bytes => bytes.writeUInt32LE(0xffffffff, 4 * 512 + 16)),
  ];
  for (const bytes of bad) {
    const result = verifyPdb7RsdsDbi(image, bytes);
    assert.equal(result.outcome, 'unsupported');
    assert.equal(result.structureValid, false);
  }
  const absent = modernPdb(3, 1);
  absent.writeUInt32LE(0xffffffff, 4 * 512 + 16);
  absent.writeUInt32LE(24, 44);
  assert.equal(verifyPdb7RsdsDbi(image, absent).outcome, 'unsupported');
  const aliased = modernPdb(3, 1);
  aliased.writeUInt32LE(32, 44);
  aliased.writeUInt32LE(28, 4 * 512 + 12);
  aliased.writeUInt32LE(5, 4 * 512 + 24);
  aliased.writeUInt32LE(6, 4 * 512 + 28);
  assert.equal(verifyPdb7RsdsDbi(image, aliased).outcome, 'unsupported');
});

test('modern PDB receipts bind the exact subject, implementation, response and profile', () => {
  const image = { ...expected, age: 1 };
  const bytes = modernPdb(3, 1);
  const subject = { artifactSha256: 'b'.repeat(64), verifierSha256: 'c'.repeat(64) };
  const receipt = createPdb7VerificationReceipt(image, bytes, subject);
  assert.equal(receipt.schemaVersion, 3);
  assert.deepEqual(receipt.verifier, { profile: 'pdb7-rsds-dbi-v1', implementationSha256: subject.verifierSha256 });
  assert.deepEqual(receipt.expectedRsds, { format: 'RSDS', guid: image.guid, age: 1 });
  assert.equal(receipt.provider, 'microsoft-symbol-server');
  assert.equal(receipt.artifactSha256, subject.artifactSha256);
  assert.equal(receipt.bytes, bytes.length);
  assert.equal(receipt.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(receipt.identityOutcome, 'matched');
  assert.deepEqual(receipt.identityFields, {
    structureValid: true, infoGuidMatches: true, infoAge: 3, dbiAge: 1, infoAgeAtLeastRsds: true, dbiAgeMatchesRsds: true,
  });
  assert.throws(() => createPdb7VerificationReceipt(image, bytes, { ...subject, verifierSha256: 'bad' }), /receipt subject/);
});

test('modern verification bounds a selected DBI stream spanning more than one block', () => {
  const image = { ...expected, age: 1 };
  const bytes = Buffer.concat([modernPdb(3, 1), Buffer.alloc(512)]);
  bytes.writeUInt32LE(8, 40);
  bytes.writeUInt32LE(32, 44);
  bytes.writeUInt32LE(516, 4 * 512 + 16);
  bytes.writeUInt32LE(7, 4 * 512 + 28);
  bytes.writeInt32LE(452, 6 * 512 + 24);
  assert.equal(verifyPdb7RsdsDbi(image, bytes).outcome, 'matched');
  const reused = Buffer.from(bytes);
  reused.writeUInt32LE(6, 4 * 512 + 28);
  assert.equal(verifyPdb7RsdsDbi(image, reused).outcome, 'unsupported');
});
