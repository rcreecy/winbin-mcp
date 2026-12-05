import assert from 'node:assert/strict';
import test from 'node:test';
import { capturePeSimilarity } from '../src/pe-similarity.js';

test('executable block sketch is deterministic, section-reset and deduplicated', () => {
  const bytes = Buffer.alloc(4096 * 2 + 128, 0x41);
  bytes.fill(0x42, 4096, 8192);
  bytes.fill(0x43, 8192, 8320);
  const sections = [
    { rawOffset: 0, rawSize: 4096, characteristics: 0x20000000 },
    { rawOffset: 4096, rawSize: 4096, characteristics: 0x20000000 },
    { rawOffset: 8192, rawSize: 128, characteristics: 0x20000000 },
    { rawOffset: 0, rawSize: 4096, characteristics: 0x40000000 },
  ];
  const first = capturePeSimilarity(bytes, sections), second = capturePeSimilarity(bytes, [...sections].reverse());
  assert.equal(first.status, 'observed');
  assert.deepEqual(first, second);
  assert.equal(first.entries.length, 1);
  assert.deepEqual(first.entries[0]!.hashes, [...first.entries[0]!.hashes].sort());
  assert.equal(first.entries[0]!.blockCount, 3);
  assert.equal(first.entries[0]!.sectionCount, 3);
  assert.equal(first.entries[0]!.hashes.length, 3);
});

test('non-executable and empty sections are explicit absence', () => {
  const result = capturePeSimilarity(Buffer.alloc(64), [
    { rawOffset: 0, rawSize: 64, characteristics: 0x40000000 },
    { rawOffset: 0, rawSize: 0, characteristics: 0x20000000 },
  ]);
  assert.deepEqual(result, { status: 'absent', entries: [], outcome: null });
});

test('section extents are validated before hashing', () => {
  assert.throws(() => capturePeSimilarity(Buffer.alloc(64), [{ rawOffset: 32, rawSize: 33, characteristics: 0x20000000 }]), /extent/);
});
