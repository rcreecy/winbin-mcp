import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { WinbinError } from '../src/errors.js';
import { inspectPe, inspectPeDebugIntelligence, inspectPeIntelligence, inspectPeLoadConfigurationIntelligence, inspectPeSignedEnvelopeIntelligence, inspectPeStructure, inspectPeVersionIntelligence } from '../src/pe.js';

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

function intelligenceFixture(): Buffer {
  const buffer = Buffer.alloc(0x1400);
  buffer.writeUInt16LE(0x5a4d, 0); buffer.writeUInt32LE(64, 0x3c); buffer.writeUInt32LE(0x00004550, 64);
  buffer.writeUInt16LE(0x8664, 68); buffer.writeUInt16LE(1, 70); buffer.writeUInt32LE(0x12345678, 72);
  buffer.writeUInt16LE(240, 84); buffer.writeUInt16LE(0x20b, 88); buffer.writeUInt32LE(0x3000, 144); buffer.writeUInt32LE(16, 196);
  buffer.write('.rdata', 328, 'ascii'); buffer.writeUInt32LE(0x1000, 336); buffer.writeUInt32LE(0x1000, 340); buffer.writeUInt32LE(0x1000, 344); buffer.writeUInt32LE(0x400, 348); buffer.writeUInt32LE(0x40000040, 364);
  const directory = (index: number, rva: number, size: number) => { buffer.writeUInt32LE(rva, 200 + index * 8); buffer.writeUInt32LE(size, 204 + index * 8); };
  directory(0, 0x1100, 0x80); directory(1, 0x1200, 0x40); directory(13, 0x1300, 0x80);
  const exportOffset = 0x500; buffer.writeUInt32LE(1, exportOffset + 16); buffer.writeUInt32LE(2, exportOffset + 20); buffer.writeUInt32LE(1, exportOffset + 24);
  buffer.writeUInt32LE(0x1140, exportOffset + 28); buffer.writeUInt32LE(0x1148, exportOffset + 32); buffer.writeUInt32LE(0x1150, exportOffset + 36);
  buffer.writeUInt32LE(0x1600, 0x540); buffer.writeUInt32LE(0x1160, 0x544); buffer.writeUInt32LE(0x1158, 0x548); buffer.writeUInt16LE(1, 0x550);
  buffer.write('Named', 0x558, 'ascii'); buffer.write('KERNEL32.Sleep', 0x560, 'ascii');
  buffer.writeUInt32LE(0x1240, 0x600); buffer.writeUInt32LE(0x1230, 0x60c); buffer.writeUInt32LE(0x1250, 0x610); buffer.write('KERNEL32.dll', 0x630, 'ascii');
  buffer.writeUInt32LE(0x1260, 0x640); buffer.writeUInt16LE(7, 0x660); buffer.write('CreateFileA', 0x662, 'ascii');
  buffer.writeUInt32LE(1, 0x700); buffer.writeUInt32LE(0x1360, 0x704); buffer.writeUInt32LE(0x1380, 0x70c); buffer.writeUInt32LE(0x1370, 0x710); buffer.write('DELAY.dll', 0x760, 'ascii');
  buffer.writeUInt32LE(0x1390, 0x770); buffer.writeUInt16LE(2, 0x790); buffer.write('Delayed', 0x792, 'ascii');
  return buffer;
}

function debugFixture(): Buffer {
  const buffer = intelligenceFixture();
  buffer.writeUInt32LE(0x1000, 344); // Permit the bounded debug payload in the existing raw section.
  const directory = (index: number, rva: number, size: number) => { buffer.writeUInt32LE(rva, 200 + index * 8); buffer.writeUInt32LE(size, 204 + index * 8); };
  directory(6, 0x13c0, 28);
  const record = 0x7c0, data = 0x800, path = Buffer.from('C:\\symbols\\sample.pdb', 'ascii');
  buffer.writeUInt32LE(0x11223344, record + 4); buffer.writeUInt16LE(1, record + 8); buffer.writeUInt16LE(2, record + 10); buffer.writeUInt32LE(2, record + 12);
  buffer.writeUInt32LE(24 + path.length + 1, record + 16); buffer.writeUInt32LE(0x1400, record + 20); buffer.writeUInt32LE(data, record + 24);
  buffer.write('RSDS', data, 'ascii'); buffer.writeUInt32LE(0x12345678, data + 4); buffer.writeUInt16LE(0x9abc, data + 8); buffer.writeUInt16LE(0xdef0, data + 10);
  Buffer.from('1122334455667788', 'hex').copy(buffer, data + 12); buffer.writeUInt32LE(7, data + 20); path.copy(buffer, data + 24); buffer[data + 24 + path.length] = 0;
  return buffer;
}

function versionFixture(): Buffer {
  const buffer = intelligenceFixture();
  buffer.writeUInt32LE(0x1000, 344);
  buffer.writeUInt32LE(0x1500, 216); buffer.writeUInt32LE(0x80, 220);
  const base = 0x900;
  buffer.writeUInt16LE(1, base + 14); buffer.writeUInt32LE(16, base + 16); buffer.writeUInt32LE(0x80000020, base + 20);
  buffer.writeUInt16LE(1, base + 0x20 + 14); buffer.writeUInt32LE(1, base + 0x20 + 16); buffer.writeUInt32LE(0x80000040, base + 0x20 + 20);
  buffer.writeUInt16LE(1, base + 0x40 + 14); buffer.writeUInt32LE(1033, base + 0x40 + 16); buffer.writeUInt32LE(0x60, base + 0x40 + 20);
  const version = 0xa00, length = 96;
  buffer.writeUInt16LE(length, version); buffer.writeUInt16LE(52, version + 2); buffer.writeUInt16LE(0, version + 4);
  buffer.write('VS_VERSION_INFO', version + 6, 'utf16le'); buffer.writeUInt16LE(0, version + 36);
  const fixed = version + 40;
  buffer.writeUInt32LE(0xfeef04bd, fixed); buffer.writeUInt32LE(0x10000, fixed + 4);
  buffer.writeUInt32LE(0x00010002, fixed + 8); buffer.writeUInt32LE(0x00030004, fixed + 12);
  buffer.writeUInt32LE(0x00050006, fixed + 16); buffer.writeUInt32LE(0x00070008, fixed + 20);
  buffer.writeUInt32LE(0x3f, fixed + 24); buffer.writeUInt32LE(1, fixed + 28); buffer.writeUInt32LE(0x40004, fixed + 32);
  buffer.writeUInt32LE(2, fixed + 36); buffer.writeUInt32LE(7, fixed + 40);
  buffer.writeUInt32LE(0x1600, base + 0x60); buffer.writeUInt32LE(length, base + 0x64);
  return buffer;
}

function amplifiedResourceFixture(width: number): Buffer {
  const buffer = intelligenceFixture(), base = 0x900;
  buffer.writeUInt32LE(0x1500, 216); buffer.writeUInt32LE(0x500, 220);
  buffer.fill(0, base, base + 0x500);
  buffer.writeUInt16LE(1, base + 14); buffer.writeUInt32LE(16, base + 16); buffer.writeUInt32LE(0x80000020, base + 20);
  for (const [offset, child] of [[0x20, 0x200], [0x200, 0x400]]) {
    buffer.writeUInt16LE(width, base + offset! + 14);
    for (let index = 0; index < width; index++) {
      buffer.writeUInt32LE(index, base + offset! + 16 + index * 8);
      buffer.writeUInt32LE(0x80000000 + child!, base + offset! + 20 + index * 8);
    }
  }
  return buffer;
}

function certificateFixture(): Buffer {
  const buffer = Buffer.alloc(0x1480); intelligenceFixture().copy(buffer);
  buffer.writeUInt32LE(0x1400, 200 + 4 * 8); buffer.writeUInt32LE(0x18, 204 + 4 * 8);
  buffer.writeUInt32LE(16, 0x1400); buffer.writeUInt16LE(0x200, 0x1404); buffer.writeUInt16LE(2, 0x1406); Buffer.from('CERTDATA').copy(buffer, 0x1408);
  buffer.writeUInt32LE(8, 0x1410); buffer.writeUInt16LE(0x100, 0x1414); buffer.writeUInt16LE(0x1234, 0x1416);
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

test('captures bounded import, delay-import and export declarations with explicit statuses', () => {
  const result = inspectPeIntelligence(intelligenceFixture());
  assert.equal(result.profile, 'pe-structure-v2');
  assert.deepEqual(result.imports, { status: 'observed', outcome: null, entries: [{ library: 'KERNEL32.dll', name: 'CreateFileA', hint: 7, ordinal: null }] });
  assert.deepEqual(result.delayImports, { status: 'observed', outcome: null, entries: [{ library: 'DELAY.dll', name: 'Delayed', hint: 2, ordinal: null }] });
  assert.deepEqual(result.exports.entries, [
    { name: null, ordinal: 1, rva: 0x1600, forwarder: null },
    { name: 'Named', ordinal: 2, rva: 0x1160, forwarder: 'KERNEL32.Sleep' },
  ]);
  assert.deepEqual(result.fieldGroups, { sections: 'observed', imports: 'observed', delayImports: 'observed', exports: 'observed', debug: 'deferred', version: 'deferred', loadConfiguration: 'deferred', signing: 'deferred', instrumentation: 'deferred' });
});

test('preserves multiple export names for one ordinal', () => {
  const buffer = intelligenceFixture();
  buffer.writeUInt32LE(1, 0x514); buffer.writeUInt32LE(2, 0x518);
  buffer.writeUInt32LE(0x1170, 0x54c); buffer.writeUInt16LE(0, 0x550); buffer.writeUInt16LE(0, 0x552);
  buffer.write('AliasB', 0x570, 'ascii');
  assert.deepEqual(inspectPeIntelligence(buffer).exports.entries, [
    { name: 'Named', ordinal: 1, rva: 0x1600, forwarder: null },
    { name: 'AliasB', ordinal: 1, rva: 0x1600, forwarder: null },
  ]);
});

test('derived export ordinals stay inside the admitted uint32 range without rejecting sparse holes', () => {
  const bytes = intelligenceFixture(); bytes.writeUInt32LE(0xfffffffe, 0x510);
  assert.deepEqual(inspectPeIntelligence(bytes).exports.entries.map(entry => entry.ordinal), [0xfffffffe, 0xffffffff]);
  const overflow = Buffer.from(bytes); overflow.writeUInt32LE(0xffffffff, 0x510);
  assert.throws(() => inspectPeIntelligence(overflow),
    (error: unknown) => error instanceof WinbinError && error.code === 'INTEGRITY_FAILURE');
  const sparse = Buffer.from(overflow); sparse.writeUInt32LE(0, 0x544);
  assert.deepEqual(inspectPeIntelligence(sparse).exports.entries.map(entry => entry.ordinal), [0xffffffff]);
});

test('present export directories must declare the complete 40-byte header', () => {
  const bytes = intelligenceFixture(); bytes.writeUInt32LE(40, 204);
  assert.equal(inspectPeIntelligence(bytes).exports.status, 'observed');
  for (let size = 0; size < 40; size++) {
    const malformed = Buffer.from(bytes); malformed.writeUInt32LE(size, 204);
    assert.throws(() => inspectPeIntelligence(malformed),
      (error: unknown) => error instanceof WinbinError && error.code === 'INTEGRITY_FAILURE');
  }
  const absent = Buffer.from(bytes); absent.writeUInt32LE(0, 200); absent.writeUInt32LE(0, 204);
  assert.deepEqual(inspectPeIntelligence(absent).exports, { status: 'absent', entries: [], outcome: null });
});

test('export forwarders terminate inside the declared directory including its final byte', () => {
  const bytes = intelligenceFixture(), forwarder = 'KERNEL32.Sleep';
  const finalSize = 0x60 + Buffer.byteLength(forwarder) + 1;
  bytes.writeUInt32LE(finalSize, 204);
  assert.equal(inspectPeIntelligence(bytes).exports.entries.find(entry => entry.forwarder)?.forwarder, forwarder);
  for (let size = 0x61; size < finalSize; size++) {
    const malformed = Buffer.from(bytes); malformed.writeUInt32LE(size, 204);
    assert.throws(() => inspectPeIntelligence(malformed),
      (error: unknown) => error instanceof WinbinError && error.code === 'INTEGRITY_FAILURE');
  }
});

test('keeps unsupported delay-import VA mode explicit and rejects unmapped import RVAs', () => {
  const unsupported = intelligenceFixture(); unsupported.writeUInt32LE(0, 0x700);
  assert.equal(inspectPeIntelligence(unsupported).delayImports.status, 'unsupported');
  const malformed = intelligenceFixture(); malformed.writeUInt32LE(0x7fffffff, 0x640);
  assert.throws(() => inspectPeIntelligence(malformed), (error: unknown) => error instanceof WinbinError && error.code === 'INTEGRITY_FAILURE');
});

test('regular and delay imports reject thunk bits outside the declared name or ordinal fields', () => {
  for (const [thunkOffset, group] of [[0x640, 'imports'], [0x770, 'delayImports']] as const) {
    const named = intelligenceFixture();
    assert.equal(inspectPeIntelligence(named)[group].entries[0]!.ordinal, null);
    const original = named.readBigUInt64LE(thunkOffset);
    for (const bit of [31n, 32n, 62n]) {
      const malformed = Buffer.from(named); malformed.writeBigUInt64LE(original | (1n << bit), thunkOffset);
      assert.throws(() => inspectPeIntelligence(malformed),
        (error: unknown) => error instanceof WinbinError && error.code === 'INTEGRITY_FAILURE');
    }
    const ordinal = Buffer.from(named); ordinal.writeBigUInt64LE(0x800000000000ffffn, thunkOffset);
    assert.equal(inspectPeIntelligence(ordinal)[group].entries[0]!.ordinal, 65535);
    for (const bit of [16n, 31n, 62n]) {
      const malformed = Buffer.from(ordinal); malformed.writeBigUInt64LE(0x800000000000ffffn | (1n << bit), thunkOffset);
      assert.throws(() => inspectPeIntelligence(malformed),
        (error: unknown) => error instanceof WinbinError && error.code === 'INTEGRITY_FAILURE');
    }
  }
});

test('captures bounded RSDS debug identity without retaining the PDB path', () => {
  const bytes = debugFixture(), result = inspectPeDebugIntelligence(bytes);
  assert.equal(result.profile, 'pe-structure-v3');
  assert.equal(result.debug.status, 'observed');
  assert.deepEqual(result.debug.entries[0], {
    type: 2, timestamp: 0x11223344, majorVersion: 1, minorVersion: 2, sizeOfData: 46,
    dataSha256: createHash('sha256').update(bytes.subarray(0x800, 0x800 + 46)).digest('hex'),
    codeView: { format: 'RSDS', guid: '12345678-9abc-def0-1122-334455667788', age: 7,
      pathSha256: createHash('sha256').update(Buffer.from('C:\\symbols\\sample.pdb', 'ascii')).digest('hex'), pathBytes: 21 }
  });
  assert.equal(result.fieldGroups.debug, 'observed');
  assert.equal(JSON.stringify(result).includes('sample.pdb'), false);
});

test('keeps absent and unsupported debug directories explicit', () => {
  const absent = inspectPeDebugIntelligence(intelligenceFixture());
  assert.deepEqual(absent.debug, { status: 'absent', entries: [], outcome: null });
  const unsupported = debugFixture(); unsupported.write('NB10', 0x800, 'ascii');
  assert.deepEqual(inspectPeDebugIntelligence(unsupported).debug, { status: 'unsupported', entries: [], outcome: 'codeview-rsds-required' });
});

test('maps pointer-only debug overlays and rejects conflicting RVA pointers', () => {
  const overlay = debugFixture(); overlay.writeUInt32LE(0, 0x7c0 + 20);
  assert.equal(inspectPeDebugIntelligence(overlay).debug.status, 'observed');
  const conflict = debugFixture(); conflict.writeUInt32LE(0x801, 0x7c0 + 24);
  assert.throws(() => inspectPeDebugIntelligence(conflict), (error: unknown) => error instanceof WinbinError && error.code === 'INTEGRITY_FAILURE');
});

test('rejects malformed debug directories, every parser cap, and unsafe RSDS paths', () => {
  for (const size of [27, 29]) {
    const malformed = debugFixture(); malformed.writeUInt32LE(size, 204 + 6 * 8);
    assert.throws(() => inspectPeDebugIntelligence(malformed), (error: unknown) => error instanceof WinbinError && error.code === 'RESOURCE_LIMIT');
  }
  const tooMany = debugFixture(); tooMany.writeUInt32LE(28 * 129, 204 + 6 * 8);
  assert.throws(() => inspectPeDebugIntelligence(tooMany), (error: unknown) => error instanceof WinbinError && error.code === 'RESOURCE_LIMIT');
  const oversizedRecord = debugFixture(); oversizedRecord.writeUInt32LE(64 * 1024 + 1, 0x7c0 + 16);
  assert.throws(() => inspectPeDebugIntelligence(oversizedRecord), (error: unknown) => error instanceof WinbinError && error.code === 'RESOURCE_LIMIT');
  const unterminated = debugFixture(); unterminated[0x800 + 45] = 0x41;
  assert.throws(() => inspectPeDebugIntelligence(unterminated), (error: unknown) => error instanceof WinbinError && error.code === 'INTEGRITY_FAILURE');
  const oversizedPath = Buffer.concat([debugFixture(), Buffer.alloc(4097)]); oversizedPath.writeUInt32LE(4097, 0x7c0 + 16); oversizedPath.writeUInt32LE(0, 0x7c0 + 20);
  assert.deepEqual(inspectPeDebugIntelligence(oversizedPath).debug, { status: 'unsupported', entries: [], outcome: 'codeview-rsds-required' });
  const aggregate = Buffer.concat([debugFixture(), Buffer.alloc(9 * 65536)]); aggregate.writeUInt32LE(28 * 9, 204 + 6 * 8);
  for (let index = 0; index < 9; index++) { const offset = 0x7c0 + index * 28; aggregate.writeUInt32LE(1, offset + 12); aggregate.writeUInt32LE(65536, offset + 16); aggregate.writeUInt32LE(0, offset + 20); aggregate.writeUInt32LE(0x1400 + index * 65536, offset + 24); }
  assert.throws(() => inspectPeDebugIntelligence(aggregate), (error: unknown) => error instanceof WinbinError && error.code === 'RESOURCE_LIMIT');
});

test('mixed supported and unsupported CodeView entries fail closed', () => {
  const mixed = debugFixture(); mixed.writeUInt32LE(56, 204 + 6 * 8);
  const second = 0x7c0 + 28; mixed.writeUInt32LE(2, second + 12); mixed.writeUInt32LE(4, second + 16); mixed.writeUInt32LE(0, second + 20); mixed.writeUInt32LE(0x840, second + 24); mixed.write('NB10', 0x840, 'ascii');
  assert.deepEqual(inspectPeDebugIntelligence(mixed).debug, { status: 'unsupported', entries: [], outcome: 'codeview-rsds-required' });
});

test('captures bounded fixed version-resource fields without retaining version strings', () => {
  const bytes = versionFixture(), result = inspectPeVersionIntelligence(bytes);
  assert.equal(result.profile, 'pe-structure-v4');
  assert.deepEqual(result.version, { status: 'observed', outcome: null, entries: [{
    resourceId: 0, dataSha256: createHash('sha256').update(bytes.subarray(0xa00, 0xa00 + 96)).digest('hex'), dataBytes: 96,
    fileVersion: { major: 1, minor: 2, build: 3, revision: 4 }, productVersion: { major: 5, minor: 6, build: 7, revision: 8 },
    fileFlagsMask: 0x3f, fileFlags: 1, fileOs: 0x40004, fileType: 2, fileSubtype: 7,
  }] });
  assert.equal(result.fieldGroups.version, 'observed');
  assert.equal(JSON.stringify(result).includes('VS_VERSION_INFO'), false);
});

test('resource entry kinds agree with declared named and numeric partitions', () => {
  const bytes = versionFixture();
  assert.equal(inspectPeVersionIntelligence(bytes).version.status, 'observed');
  for (const offset of [0x900, 0x920, 0x940]) {
    const malformed = Buffer.from(bytes);
    malformed.writeUInt16LE(1, offset + 12); malformed.writeUInt16LE(0, offset + 14);
    assert.throws(() => inspectPeVersionIntelligence(malformed),
      (error: unknown) => error instanceof WinbinError && error.code === 'INTEGRITY_FAILURE');
    const namedInIds = Buffer.from(bytes); namedInIds.writeUInt32LE(0x80000180, offset + 16);
    assert.throws(() => inspectPeVersionIntelligence(namedInIds),
      (error: unknown) => error instanceof WinbinError && error.code === 'INTEGRITY_FAILURE');
  }
  const mixed = Buffer.from(bytes); mixed.writeUInt32LE(0x200, 220);
  mixed.writeUInt16LE(1, 0x90c); mixed.writeUInt16LE(1, 0x90e);
  mixed.writeUInt32LE(0x80000180, 0x910); mixed.writeUInt32LE(0x80000020, 0x914);
  mixed.writeUInt32LE(16, 0x918); mixed.writeUInt32LE(0x80000020, 0x91c);
  mixed.writeUInt16LE(1, 0xa80); mixed.writeUInt16LE(88, 0xa82);
  assert.deepEqual(inspectPeVersionIntelligence(mixed).version, inspectPeVersionIntelligence(bytes).version);
});

test('version resource traversal caps aggregate work through aliased empty directories', () => {
  assert.equal(inspectPeVersionIntelligence(amplifiedResourceFixture(10)).version.status, 'unsupported');
  assert.throws(() => inspectPeVersionIntelligence(amplifiedResourceFixture(11)),
    (error: unknown) => error instanceof WinbinError && error.code === 'RESOURCE_LIMIT');
});

test('version resource traversal shares the entry budget across root and children', () => {
  const buffer = Buffer.alloc(0x9800); intelligenceFixture().copy(buffer);
  buffer.writeUInt32LE(0x9000, 336); buffer.writeUInt32LE(0x9000, 344);
  const base = 0x900;
  buffer.writeUInt32LE(0x1500, 216); buffer.writeUInt32LE(0x8060, 220);
  buffer.writeUInt16LE(4096, base + 14);
  for (let index = 0; index < 4096; index++) {
    buffer.writeUInt32LE(index === 4095 ? 16 : 10000 + index, base + 16 + index * 8);
    buffer.writeUInt32LE(0x80008020, base + 20 + index * 8);
  }
  // Root alone consumes exactly4096 entries; its one child would exceed that cap.
  assert.equal(inspectPeVersionIntelligence(buffer).version.status, 'unsupported');
  buffer.writeUInt16LE(1, base + 0x8020 + 14);
  buffer.writeUInt32LE(1, base + 0x8020 + 16); buffer.writeUInt32LE(0x80008040, base + 0x8020 + 20);
  assert.throws(() => inspectPeVersionIntelligence(buffer),
    (error: unknown) => error instanceof WinbinError && error.code === 'RESOURCE_LIMIT');
});

test('keeps unsupported and malformed version resources fail closed', () => {
  const unsupported = versionFixture(); unsupported.write('BAD', 0xa00 + 6, 'ascii');
  assert.deepEqual(inspectPeVersionIntelligence(unsupported).version, { status: 'unsupported', entries: [], outcome: 'fixed-version-information-required' });
  const absentValue = versionFixture(); absentValue.writeUInt16LE(0, 0xa00 + 2);
  assert.deepEqual(inspectPeVersionIntelligence(absentValue).version, { status: 'unsupported', entries: [], outcome: 'fixed-version-information-required' });
  const textValue = versionFixture(); textValue.writeUInt16LE(1, 0xa00 + 4); textValue.writeUInt16LE(26, 0xa00 + 2);
  assert.deepEqual(inspectPeVersionIntelligence(textValue).version, { status: 'unsupported', entries: [], outcome: 'fixed-version-information-required' });
  const malformed = versionFixture(); malformed.writeUInt16LE(100, 0xa00 + 2);
  assert.throws(() => inspectPeVersionIntelligence(malformed), (error: unknown) => error instanceof WinbinError && error.code === 'INTEGRITY_FAILURE');
});

test('captures only bounded load-configuration version and GuardFlags', () => {
  const buffer = intelligenceFixture();
  buffer.writeUInt32LE(0x1000, 344);
  buffer.writeUInt32LE(0x1500, 200 + 10 * 8); buffer.writeUInt32LE(0xa4, 204 + 10 * 8);
  const load = 0x900; buffer.writeUInt32LE(0xa4, load); buffer.writeUInt16LE(1, load + 4); buffer.writeUInt16LE(2, load + 6); buffer.writeUInt32LE(0x100, load + 0xa0);
  const result = inspectPeLoadConfigurationIntelligence(buffer);
  assert.equal(result.profile, 'pe-structure-v5'); assert.deepEqual(result.loadConfiguration, { status: 'observed', entries: [{ size: 0xa4, majorVersion: 1, minorVersion: 2, guardFlags: 0x100 }], outcome: null });
  assert.equal(result.fieldGroups.loadConfiguration, 'observed');
  const absent = inspectPeLoadConfigurationIntelligence(intelligenceFixture());
  assert.deepEqual(absent.loadConfiguration, { status: 'absent', entries: [], outcome: null });
  const limited = Buffer.from(buffer); limited.writeUInt32LE(0x10001, 204 + 10 * 8);
  assert.deepEqual(inspectPeLoadConfigurationIntelligence(limited).loadConfiguration, { status: 'resource-limited', entries: [], outcome: 'load-configuration-size-cap' });
  for (const declaredSize of [1, 7]) {
    const undersized = Buffer.from(buffer); undersized.writeUInt32LE(declaredSize, 0x900);
    assert.deepEqual(inspectPeLoadConfigurationIntelligence(undersized).loadConfiguration, { status: 'unsupported', entries: [], outcome: 'load-configuration-version-fields-unavailable' });
  }
});

test('captures the raw certificate-table envelope at an overlay file offset without trust claims', () => {
  const bytes = certificateFixture(), result = inspectPeSignedEnvelopeIntelligence(bytes);
  assert.equal(result.profile, 'pe-structure-v6');
  assert.equal(result.signing.status, 'observed');
  assert.deepEqual(result.signing.entries.map(entry => ({ ordinal: entry.ordinal, offset: entry.offset, length: entry.length, revision: entry.revision, certificateType: entry.certificateType, payloadBytes: entry.payloadBytes })), [
    { ordinal: 0, offset: 0x1400, length: 16, revision: 0x200, certificateType: 2, payloadBytes: 8 },
    { ordinal: 1, offset: 0x1410, length: 8, revision: 0x100, certificateType: 0x1234, payloadBytes: 0 },
  ]);
  assert.equal(result.fieldGroups.signing, 'observed');
  assert.equal(JSON.stringify(result).includes('CERTDATA'), false);
});

test('certificate-table absence, caps and malformed bounds are explicit', () => {
  assert.deepEqual(inspectPeSignedEnvelopeIntelligence(intelligenceFixture()).signing, { status: 'absent', entries: [], outcome: null });
  const limited = certificateFixture(); limited.writeUInt32LE(0x100001, 204 + 4 * 8);
  assert.deepEqual(inspectPeSignedEnvelopeIntelligence(limited).signing, { status: 'resource-limited', entries: [], outcome: 'certificate-table-size-cap' });
  for (const length of [0, 7, 0x100]) {
    const malformed = certificateFixture(); malformed.writeUInt32LE(length, 0x1400);
    assert.throws(() => inspectPeSignedEnvelopeIntelligence(malformed), (error: unknown) => error instanceof WinbinError && error.code === 'INTEGRITY_FAILURE');
  }
  const truncated = certificateFixture(); truncated.writeUInt32LE(0x100, 204 + 4 * 8);
  assert.throws(() => inspectPeSignedEnvelopeIntelligence(truncated), (error: unknown) => error instanceof WinbinError && error.code === 'INTEGRITY_FAILURE');
});

test('certificate entry alignment accepts zero padding and rejects every nonzero padding byte', () => {
  const bytes = certificateFixture();
  bytes.writeUInt32LE(9, 0x1400);
  bytes.fill(0, 0x1409, 0x1410);
  const observed = inspectPeSignedEnvelopeIntelligence(bytes).signing;
  assert.equal(observed.status, 'observed');
  assert.equal(observed.entries.length, 2);
  assert.equal(observed.entries[0]!.length, 9);
  assert.equal(observed.entries[0]!.payloadBytes, 1);
  assert.equal(observed.entries[1]!.offset, 0x1410);
  for (let offset = 0x1409; offset < 0x1410; offset++) {
    const malformed = Buffer.from(bytes); malformed[offset] = 1;
    assert.throws(() => inspectPeSignedEnvelopeIntelligence(malformed),
      (error: unknown) => error instanceof WinbinError && error.code === 'INTEGRITY_FAILURE');
  }
});
