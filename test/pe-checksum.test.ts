import assert from 'node:assert/strict';
import test from 'node:test';
import { computePeChecksum, inspectPeChecksum } from '../src/pe-checksum.js';
import { WinbinError } from '../src/errors.js';

// Synthetic PE fixtures only; no acquired binary is executed or retained.
function fixture(length = 513): Buffer {
  const buffer = Buffer.alloc(length);
  buffer.writeUInt16LE(0x5a4d, 0);
  buffer.writeUInt32LE(64, 0x3c);
  buffer.writeUInt32LE(0x00004550, 64);
  buffer.writeUInt16LE(0x8664, 68);
  buffer.writeUInt16LE(1, 70);
  buffer.writeUInt16LE(240, 84);
  buffer.writeUInt16LE(0x20b, 88);
  buffer.writeUInt32LE(0x2000, 144);
  buffer.writeUInt32LE(16, 196);
  for (let offset = 352; offset < buffer.length; offset++) buffer[offset] = (offset * 17) & 0xff;
  return buffer;
}

test('treats a zero declared checksum as not provided and preserves odd-byte coverage', () => {
  const buffer = fixture();
  const observed = inspectPeChecksum(buffer);
  assert.equal(observed.algorithm, 'pe-checksum-v1');
  assert.equal(observed.status, 'not-provided');
  assert.equal(observed.declared, 0);
  assert.equal(observed.checksumOffset, 152);
  assert.equal(observed.computed, computePeChecksum(buffer, 152));
});

test('recognizes a deterministic checksum match and detects mutation', () => {
  const buffer = fixture(512);
  const computed = computePeChecksum(buffer, 152);
  buffer.writeUInt32LE(computed, 152);
  assert.equal(inspectPeChecksum(buffer).status, 'match');
  buffer[511] = buffer[511]! ^ 0x01;
  assert.equal(inspectPeChecksum(buffer).status, 'mismatch');
});

test('rejects a checksum field outside the input', () => {
  assert.throws(() => computePeChecksum(Buffer.alloc(8), 6), (error: unknown) =>
    error instanceof WinbinError && error.code === 'INTEGRITY_FAILURE');
});

test('enforces the shared PE size bound before checksum work', () => {
  assert.throws(() => computePeChecksum(Buffer.alloc(32 * 1024 * 1024 + 1), 0), (error: unknown) =>
    error instanceof WinbinError && error.code === 'RESOURCE_LIMIT');
});
