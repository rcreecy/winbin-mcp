import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { cabDirectoryPrefixBytes, extractCabFile, extractCabFiles, inspectCab, inspectCabDirectory, inspectCabLayout, measureCabMember } from '../src/cab.js';
import { deflateRawSync } from 'node:zlib';
import { WinbinError } from '../src/errors.js';

// Synthetic uncompressed or structurally inventoried MSZIP CAB, never executed.
function fixture(names = ['file.dll'], compression = 0, reserve?: { header: number; folder: number; data: number }): Buffer {
  const fileTableSize = names.reduce((size, name) => size + 17 + Buffer.byteLength(name), 0);
  const folderOffset = reserve ? 40 + reserve.header : 36;
  const fileOffset = folderOffset + 8 + (reserve?.folder ?? 0);
  const dataOffset = fileOffset + fileTableSize;
  const buffer = Buffer.alloc(dataOffset + 8 + (reserve?.data ?? 0) + 16 * names.length);
  buffer.write('MSCF', 0, 'ascii');
  buffer.writeUInt32LE(buffer.length, 8);
  buffer.writeUInt32LE(fileOffset, 16);
  buffer[24] = 3;
  buffer[25] = 1;
  buffer.writeUInt16LE(1, 26);
  buffer.writeUInt16LE(names.length, 28);
  if (reserve) {
    buffer.writeUInt16LE(4, 30);
    buffer.writeUInt16LE(reserve.header, 36);
    buffer[38] = reserve.folder;
    buffer[39] = reserve.data;
  }
  buffer.writeUInt32LE(dataOffset, folderOffset);
  buffer.writeUInt16LE(1, folderOffset + 4);
  buffer.writeUInt16LE(compression, folderOffset + 6);
  let cursor = fileOffset;
  names.forEach((name, index) => {
    buffer.writeUInt32LE(16, cursor);
    buffer.writeUInt32LE(index * 16, cursor + 4);
    buffer.write(name, cursor + 16, 'utf8');
    cursor += 17 + Buffer.byteLength(name);
  });
  buffer.writeUInt16LE(16 * names.length, dataOffset + 4);
  buffer.writeUInt16LE(16 * names.length, dataOffset + 6);
  return buffer;
}

function rejects(buffer: Buffer, code = 'INTEGRITY_FAILURE'): void {
  assert.throws(() => inspectCab(buffer), (error: unknown) =>
    error instanceof WinbinError && error.code === code);
}

test('inventories standalone none/MSZIP cabinets without decompression', () => {
  for (const compression of [0, 1]) {
    assert.deepEqual(inspectCab(fixture(['file.dll', 'nested\\other.dll'], compression)), {
      files: [{ name: 'file.dll', size: 16, folder: 0 }, { name: 'nested\\other.dll', size: 16, folder: 0 }],
      expandedBytes: 32,
      folders: 1,
    });
  }
});

test('CAB directory observations preserve declarations and reject unsupported inventory boundaries', () => {
  const cab = fixture(['nested.cab', 'delta.psf', 'cab'], 1, { header: 2, folder: 3, data: 4 });
  const file = Buffer.concat([cab, Buffer.alloc(13)]);
  assert.deepEqual(inspectCabDirectory(file, file.length), {
    profile: 'cab-directory-v1', cabinetBytes: cab.length, trailingBytes: 13,
    folders: [{ compressionCode: 1, declaredDataBlocks: 1 }],
    members: [
      { ordinal: 0, folder: 0, folderOffset: 0, declaredBytes: 16, kind: 'cab' },
      { ordinal: 1, folder: 0, folderOffset: 16, declaredBytes: 16, kind: 'psf' },
      { ordinal: 2, folder: 0, folderOffset: 32, declaredBytes: 16, kind: 'other' },
    ],
  });
  for (const names of [['../unsafe.cab'], ['same.cab', 'SAME.cab']]) {
    const invalid = fixture(names);
    assert.throws(() => inspectCabDirectory(invalid, invalid.length), { code: 'INTEGRITY_FAILURE' });
  }
  const beyondPrefix = Buffer.alloc(cabDirectoryPrefixBytes);
  cab.copy(beyondPrefix);
  const fileBytes = cabDirectoryPrefixBytes + 1024;
  beyondPrefix.writeUInt32LE(fileBytes, 8);
  beyondPrefix.writeUInt32LE(cabDirectoryPrefixBytes, 16);
  beyondPrefix.writeUInt32LE(fileBytes - 16, 42);
  assert.throws(() => inspectCabDirectory(beyondPrefix, fileBytes), { code: 'RESOURCE_LIMIT' });
});

test('rejects all truncated input prefixes and incorrect cabinet sizes', () => {
  const buffer = fixture();
  for (let length = 0; length < buffer.length; length++) rejects(buffer.subarray(0, length));
  const oversized = Buffer.concat([buffer, Buffer.alloc(1)]);
  rejects(oversized);
});

test('rejects unsupported CAB flags, version, compression, and spanning', () => {
  for (const flags of [1, 2, 8]) {
    const buffer = fixture();
    buffer.writeUInt16LE(flags, 30);
    rejects(buffer, 'UNSUPPORTED');
  }
  const version = fixture();
  version[25] = 2;
  rejects(version, 'UNSUPPORTED');
  for (const compression of [2, 3, 0x1001]) rejects(fixture(['file.dll'], compression), 'UNSUPPORTED');
  const span = fixture();
  span.writeUInt16LE(0xfffd, 52);
  rejects(span, 'UNSUPPORTED');
});

test('opaque LZX layout validates metadata while extraction continues to refuse LZX', () => {
  const buffer = fixture(['_manifest_.cix.xml'], 0x1503);
  assert.deepEqual(inspectCabLayout(buffer), {
    files: [{ name: '_manifest_.cix.xml', size: 16, folder: 0 }],
    expandedBytes: 16,
    folders: 1,
    folderCompressionCodes: [0x1503],
  });
  rejects(buffer, 'UNSUPPORTED');
  assert.throws(() => extractCabFile(buffer, '_manifest_.cix.xml'), { code: 'UNSUPPORTED' });
  const invalidWindow = fixture(['_manifest_.cix.xml'], 0x1603);
  assert.throws(() => inspectCabLayout(invalidWindow), { code: 'UNSUPPORTED' });
  const truncatedBlock = buffer.subarray(0, buffer.length - 1);
  truncatedBlock.writeUInt32LE(truncatedBlock.length, 8);
  assert.throws(() => inspectCabLayout(truncatedBlock), { code: 'INTEGRITY_FAILURE' });
});

test('handles bounded header, folder and data reserves without trusting signatures', () => {
  assert.equal(inspectCab(fixture(['file.dll'], 0, { header: 20, folder: 7, data: 11 })).expandedBytes, 16);
  const reserve = fixture(['file.dll'], 0, { header: 20, folder: 7, data: 11 });
  reserve.writeUInt16LE(4097, 36);
  rejects(reserve, 'RESOURCE_LIMIT');
  const shortReserve = fixture(['file.dll'], 0, { header: 20, folder: 7, data: 11 });
  shortReserve.writeUInt16LE(4096, 36);
  rejects(shortReserve);
});

test('rejects traversal, absolute, control, device, and ambiguous file names', () => {
  for (const name of ['../file', 'dir/../file', '/absolute', '\\absolute', 'C:file', '.', 'a//b', 'a/*', 'a?', 'a\n', 'NUL.dll', 'a.', 'a ']) {
    rejects(fixture([name]));
  }
  rejects(fixture(['File.dll', 'file.dll']));
  rejects(fixture(['a/b', 'a\\b']));
  const noNul = fixture();
  noNul.fill(65, 60);
  rejects(noNul);
});

test('rejects invalid file, folder, and data boundaries', () => {
  for (const offset of [0, 36, 0xffffffff]) {
    const buffer = fixture();
    buffer.writeUInt32LE(offset, 16);
    rejects(buffer);
  }
  const folder = fixture();
  folder.writeUInt16LE(1, 52);
  rejects(folder);
  const data = fixture();
  data.writeUInt32LE(data.length - 2, 36);
  rejects(data);
  const fileExtent = fixture();
  fileExtent.writeUInt32LE(17, 44);
  rejects(fileExtent);
  const block = fixture();
  block.writeUInt16LE(17, block.readUInt32LE(36) + 4);
  rejects(block);
});

test('enforces folder, file, block, and expansion limits', () => {
  for (const [offset, value] of [[26, 65], [28, 513], [40, 2049]] as const) {
    const buffer = fixture();
    buffer.writeUInt16LE(value, offset);
    rejects(buffer, 'RESOURCE_LIMIT');
  }
  const largeFile = fixture();
  largeFile.writeUInt32LE(32 * 1024 * 1024 + 1, 44);
  rejects(largeFile, 'RESOURCE_LIMIT');
  const ratio = fixture(['file.dll'], 1);
  ratio.writeUInt16LE(32768, ratio.readUInt32LE(36) + 6);
  rejects(ratio, 'RESOURCE_LIMIT');
});

test('extracts one exact file in memory and rejects missing selection', () => {
  assert.deepEqual(extractCabFile(fixture(), 'file.dll'), Buffer.alloc(16));
  assert.throws(() => extractCabFile(fixture(), 'File.dll'), (error: unknown) => error instanceof WinbinError && error.code === 'NO_MATCH');
});

test('extracts multiple members with one parse and deterministic name mapping', () => {
  const values = extractCabFiles(fixture(['a.dll', 'b.dll']), ['a.dll', 'b.dll']);
  assert.deepEqual([...values.keys()], ['a.dll', 'b.dll']); assert.deepEqual(values.get('a.dll'), Buffer.alloc(16));
  assert.throws(() => extractCabFiles(fixture(), ['file.dll', 'file.dll']), (error: unknown) => error instanceof WinbinError && error.code === 'INVALID_INPUT');
});

test('extracts MSZIP and rejects invalid CK, corrupt deflate, and expanded lengths', () => {
  const plain = Buffer.from('bounded synthetic MSZIP payload');
  const compressed = Buffer.concat([Buffer.from('CK'), deflateRawSync(plain)]);
  const base = fixture(['file.dll'], 1);
  const dataStart = base.readUInt32LE(36);
  const cab = Buffer.concat([base.subarray(0, dataStart + 8), compressed]);
  cab.writeUInt32LE(cab.length, 8);
  cab.writeUInt32LE(plain.length, 44);
  cab.writeUInt16LE(compressed.length, dataStart + 4);
  cab.writeUInt16LE(plain.length, dataStart + 6);
  assert.deepEqual(extractCabFile(cab, 'file.dll'), plain);
  const wrongSize = Buffer.from(cab);
  wrongSize.writeUInt16LE(plain.length + 1, dataStart + 6);
  assert.throws(() => extractCabFile(wrongSize, 'file.dll'), WinbinError);
  const noMarker = Buffer.from(cab);
  noMarker[dataStart + 8] = 0;
  assert.throws(() => extractCabFile(noMarker, 'file.dll'), WinbinError);
  const corrupt = Buffer.from(cab);
  corrupt.fill(255, dataStart + 10);
  assert.throws(() => extractCabFile(corrupt, 'file.dll'), WinbinError);
});

test('checks nonzero CFDATA checksum and skips explicitly absent checksums', () => {
  const cab = fixture();
  const dataStart = cab.readUInt32LE(36);
  // Zero payload: checksum is the little-endian cbData/cbUncomp word.
  cab.writeUInt32LE(0x00100010, dataStart);
  assert.equal(extractCabFile(cab, 'file.dll').length, 16);
  cab[cab.length - 1] = 1;
  rejects(cab);
});

test('verifies checksum remainder byte ordering for lengths one through three', () => {
  for (const [length, expected] of [[1, 0x00010000], [2, 0x00020100], [3, 0x00020200]] as const) {
    const base = fixture();
    const dataStart = base.readUInt32LE(36);
    const cab = Buffer.from(base.subarray(0, dataStart + 8 + length));
    cab.writeUInt32LE(cab.length, 8);
    cab.writeUInt32LE(length, 44);
    cab.writeUInt32LE(expected, dataStart);
    cab.writeUInt16LE(length, dataStart + 4);
    cab.writeUInt16LE(length, dataStart + 6);
    for (let i = 0; i < length; i++) cab[dataStart + 8 + i] = i + 1;
    assert.deepEqual(extractCabFile(cab, 'file.dll'), Buffer.from([1, 2, 3].slice(0, length)));
  }
});

test('uses previous MSZIP block history for dictionary references', () => {
  const first = Buffer.from(Array.from({ length: 32768 }, (_, index) => index % 251));
  const second = Buffer.from(first.subarray(1234, 2234));
  const blocks = [
    { plain: first, compressed: deflateRawSync(first) },
    { plain: second, compressed: deflateRawSync(second, { dictionary: first }) },
    { plain: Buffer.from('unselected tail'), compressed: deflateRawSync('unselected tail') },
  ];
  const base = fixture(['file.dll'], 1);
  const dataStart = base.readUInt32LE(36);
  const records = blocks.map(block => {
    const record = Buffer.alloc(10 + block.compressed.length);
    record.writeUInt16LE(block.compressed.length + 2, 4);
    record.writeUInt16LE(block.plain.length, 6);
    record.write('CK', 8, 'ascii');
    block.compressed.copy(record, 10);
    return record;
  });
  const cab = Buffer.concat([base.subarray(0, dataStart), ...records]);
  cab.writeUInt32LE(cab.length, 8);
  cab.writeUInt32LE(first.length + second.length, 44);
  cab.writeUInt16LE(blocks.length, 40);
  assert.deepEqual(extractCabFile(cab, 'file.dll'), Buffer.concat([first, second]));
  cab.writeUInt32LE(15, 44);
  cab.writeUInt32LE(first.length - 7, 48);
  const expected = Buffer.concat([first.subarray(-7), second.subarray(0, 8)]);
  assert.deepEqual(extractCabFile(cab, 'file.dll'), expected);

  const corruptTail = Buffer.from(cab);
  corruptTail[cab.length - records[2]!.length + 8] = 0;
  assert.throws(() => extractCabFile(corruptTail, 'file.dll'), { code: 'INTEGRITY_FAILURE' });
  assert.deepEqual(extractCabFile(cab, 'file.dll'), expected);

  const measured = (input: Buffer) => measureCabMember(input, input.length, 0,
    (offset, length) => input.subarray(offset, offset + length));
  assert.deepEqual(measured(corruptTail), {
    profile: 'cab-member-digest-v1', ordinal: 0, folder: 0, folderOffset: first.length - 7, bytes: 15,
    sha256: createHash('sha256').update(expected).digest('hex'), compressionCode: 1,
    decodedBytes: first.length + second.length, blocksRead: 2, checksummedBlocks: 0,
  });
  const badChecksum = Buffer.from(cab);
  badChecksum.writeUInt32LE(1, dataStart + records[0]!.length);
  assert.throws(() => measured(badChecksum), { code: 'INTEGRITY_FAILURE' });
  const excessiveOffset = Buffer.from(cab);
  excessiveOffset.writeUInt32LE(64 * 1024 ** 2, 48);
  assert.throws(() => measured(excessiveOffset), { code: 'RESOURCE_LIMIT' });
  const unsupportedCompression = Buffer.from(cab);
  unsupportedCompression.writeUInt16LE(3, 42);
  assert.throws(() => measured(unsupportedCompression), { code: 'UNSUPPORTED' });
});

test('CAB directory classifies a member name cut by the read budget as a resource limit', () => {
  const name = 'nested.cab';
  const original = fixture([name]);
  const sourceFileTable = original.readUInt32LE(16);
  const sourceData = original.readUInt32LE(36);
  const padding = cabDirectoryPrefixBytes - sourceData + 1;
  const cabinet = Buffer.concat([original.subarray(0, sourceFileTable), Buffer.alloc(padding), original.subarray(sourceFileTable)]);
  cabinet.writeUInt32LE(cabinet.length, 8);
  cabinet.writeUInt32LE(sourceFileTable + padding, 16);
  cabinet.writeUInt32LE(sourceData + padding, 36);
  assert.equal(cabinet[cabDirectoryPrefixBytes], 0, 'name terminator is the first byte outside the prefix');
  assert.equal(inspectCab(cabinet).files[0]?.name, name);
  original[sourceData - 1] = 0x61;
  assert.throws(() => inspectCabDirectory(original, original.length), { code: 'INTEGRITY_FAILURE' });

  const prefix = cabinet.subarray(0, cabDirectoryPrefixBytes);
  assert.throws(() => inspectCabDirectory(prefix, cabinet.length), { code: 'RESOURCE_LIMIT' });
  assert.throws(() => measureCabMember(prefix, cabinet.length, 0, () => {
    assert.fail('bounded member inspection must stop before reading data blocks');
  }), { code: 'RESOURCE_LIMIT' });
});
