import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { WinbinError } from '../src/errors.js';
import { inspectPe, inspectPeStructure } from '../src/pe.js';

// Synthetic structural fixtures, not Microsoft payloads or loadable programs.
function fixture(plus = false): Buffer {
  const optionalSize = plus ? 240 : 224;
  const buffer = Buffer.alloc(512);
  buffer.writeUInt16LE(0x5a4d, 0);
  buffer.writeUInt32LE(64, 0x3c);
  buffer.writeUInt32LE(0x00004550, 64);
  buffer.writeUInt16LE(plus ? 0x8664 : 0x14c, 68);
  buffer.writeUInt16LE(1, 70);
  buffer.writeUInt32LE(0xfedcba98, 72);
  buffer.writeUInt16LE(optionalSize, 84);
  buffer.writeUInt16LE(plus ? 0x20b : 0x10b, 88);
  buffer.writeUInt32LE(0x2000, 144);
  buffer.writeUInt32LE(16, plus ? 196 : 180);
  return buffer;
}

function rejects(buffer: Buffer, code = 'INTEGRITY_FAILURE'): void {
  assert.throws(() => inspectPe(buffer), (error: unknown) =>
    error instanceof WinbinError && error.code === code);
}

for (const plus of [false, true]) {
  test(`observes ${plus ? 'PE32+' : 'PE32'} fields and raw-byte SHA-256`, () => {
    const buffer = fixture(plus);
    assert.deepEqual(inspectPe(buffer), {
      sha256: createHash('sha256').update(buffer).digest('hex'),
      machine: plus ? 0x8664 : 0x14c,
      timestamp: 0xfedcba98,
      sizeOfImage: 0x2000,
      format: plus ? 'PE32+' : 'PE32',
    });
  });
}

test('rejects every truncation before the complete section table', () => {
  const buffer = fixture();
  for (let length = 0; length < 352; length++) rejects(buffer.subarray(0, length));
});

test('rejects malformed DOS signature, PE offset and PE signature', () => {
  const badDos = fixture();
  badDos.writeUInt16LE(0, 0);
  rejects(badDos);
  for (const offset of [0, 63, 500, 0xffffffff]) {
    const buffer = fixture();
    buffer.writeUInt32LE(offset, 0x3c);
    rejects(buffer);
  }
  const badPe = fixture();
  badPe.writeUInt32LE(0, 64);
  rejects(badPe);
});

test('rejects unsupported optional magic and invalid optional lengths', () => {
  const rom = fixture();
  rom.writeUInt16LE(0x107, 88);
  rejects(rom, 'UNSUPPORTED');
  for (const length of [0, 1, 59, 95, 0xffff]) {
    const buffer = fixture();
    buffer.writeUInt16LE(length, 84);
    rejects(buffer);
  }
  const shortPlus = fixture(true);
  shortPlus.writeUInt16LE(111, 84);
  rejects(shortPlus);
});

test('rejects impossible data directories, section counts, and zero image size', () => {
  const directories = fixture();
  directories.writeUInt32LE(17, 180);
  rejects(directories);
  for (const count of [0, 97, 0xffff]) {
    const buffer = fixture();
    buffer.writeUInt16LE(count, 70);
    rejects(buffer);
  }
  const zeroSize = fixture();
  zeroSize.writeUInt32LE(0, 144);
  rejects(zeroSize);
});

test('rejects oversized input before reading headers', () => {
  rejects(Buffer.alloc(32 * 1024 * 1024 + 1), 'RESOURCE_LIMIT');
});

test('captures bounded section descriptors and raw-section hashes without changing legacy observation', () => {
  const buffer = fixture(true); buffer.write('.text', 328, 'ascii'); buffer.writeUInt32LE(16, 336); buffer.writeUInt32LE(16, 344); buffer.writeUInt32LE(400, 348);
  buffer.writeUInt32LE(0x60000020, 364); buffer.fill(0xa5, 400);
  const result = inspectPeStructure(buffer); assert.equal(result.profile, 'pe-structure-v1'); assert.equal(result.sections.length, 1);
  assert.deepEqual(result.sections[0], { ordinal: 0, name: '.text', virtualSize: 16, virtualAddress: 0, rawSize: 16, rawOffset: 400,
    characteristics: 0x60000020, rawSha256: createHash('sha256').update(Buffer.alloc(16, 0xa5)).digest('hex') });
  assert.equal(result.fieldGroups.imports, 'deferred');
  const outside = Buffer.from(buffer); outside.writeUInt32LE(500, 348); outside.writeUInt32LE(32, 344); assert.throws(() => inspectPeStructure(outside), WinbinError);
});
