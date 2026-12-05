import { createHash } from 'node:crypto';
import { WinbinError } from './errors.js';
import { capturePeSimilarity } from './pe-similarity.js';
import type { PeSimilarityGroup } from './pe-similarity.js';
import { inspectPeChecksum } from './pe-checksum.js';
import type { PeChecksumObservation } from './pe-checksum.js';

const MAX_PE_BYTES = 32 * 1024 * 1024;

export interface PeObservation {
  sha256: string;
  machine: number;
  timestamp: number;
  sizeOfImage: number;
  format: 'PE32' | 'PE32+';
}

export interface PeSectionObservation {
  ordinal: number;
  name: string;
  virtualSize: number;
  virtualAddress: number;
  rawSize: number;
  rawOffset: number;
  characteristics: number;
  rawSha256: string;
}

export interface PeStructuralObservation {
  schemaVersion: 1;
  profile: 'pe-structure-v1';
  base: PeObservation;
  sections: PeSectionObservation[];
  fieldGroups: {
    sections: 'observed'; imports: 'deferred'; exports: 'deferred'; debug: 'deferred';
    version: 'deferred'; loadConfiguration: 'deferred'; signing: 'deferred'; instrumentation: 'deferred';
  };
}

export interface PeImportDeclaration {
  library: string;
  name: string | null;
  hint: number | null;
  ordinal: number | null;
}

export interface PeExportDeclaration {
  name: string | null;
  ordinal: number;
  rva: number;
  forwarder: string | null;
}

export type PeIntelligenceGroupStatus = 'observed' | 'absent' | 'unsupported' | 'resource-limited';
export interface PeIntelligenceGroup<T> {
  status: PeIntelligenceGroupStatus;
  entries: T[];
  outcome: string | null;
}

export interface PeIntelligenceObservation {
  schemaVersion: 1;
  profile: 'pe-structure-v2';
  base: PeObservation;
  sections: PeSectionObservation[];
  imports: PeIntelligenceGroup<PeImportDeclaration>;
  delayImports: PeIntelligenceGroup<PeImportDeclaration>;
  exports: PeIntelligenceGroup<PeExportDeclaration>;
  fieldGroups: {
    sections: 'observed'; imports: PeIntelligenceGroupStatus; delayImports: PeIntelligenceGroupStatus; exports: PeIntelligenceGroupStatus;
    debug: 'deferred'; version: 'deferred'; loadConfiguration: 'deferred'; signing: 'deferred'; instrumentation: 'deferred';
  };
}

export interface PeCodeViewIdentity {
  format: 'RSDS';
  guid: string;
  age: number;
  pathSha256: string;
  pathBytes: number;
}

export interface PeDebugEntry {
  type: number;
  timestamp: number;
  majorVersion: number;
  minorVersion: number;
  sizeOfData: number;
  dataSha256: string;
  codeView: PeCodeViewIdentity | null;
}

export interface PeDebugIntelligenceObservation extends Omit<PeIntelligenceObservation, 'profile' | 'fieldGroups'> {
  profile: 'pe-structure-v3';
  debug: PeIntelligenceGroup<PeDebugEntry>;
  fieldGroups: {
    sections: 'observed'; imports: PeIntelligenceGroupStatus; delayImports: PeIntelligenceGroupStatus; exports: PeIntelligenceGroupStatus;
    debug: PeIntelligenceGroupStatus; version: 'deferred'; loadConfiguration: 'deferred'; signing: 'deferred'; instrumentation: 'deferred';
  };
}

export interface PeVersionNumber { major: number; minor: number; build: number; revision: number }
export interface PeVersionEntry {
  resourceId: number;
  dataSha256: string;
  dataBytes: number;
  fileVersion: PeVersionNumber;
  productVersion: PeVersionNumber;
  fileFlagsMask: number;
  fileFlags: number;
  fileOs: number;
  fileType: number;
  fileSubtype: number;
}

export interface PeVersionIntelligenceObservation extends Omit<PeDebugIntelligenceObservation, 'profile' | 'fieldGroups'> {
  profile: 'pe-structure-v4';
  version: PeIntelligenceGroup<PeVersionEntry>;
  fieldGroups: {
    sections: 'observed'; imports: PeIntelligenceGroupStatus; delayImports: PeIntelligenceGroupStatus; exports: PeIntelligenceGroupStatus;
    debug: PeIntelligenceGroupStatus; version: PeIntelligenceGroupStatus; loadConfiguration: 'deferred'; signing: 'deferred'; instrumentation: 'deferred';
  };
}

export interface PeLoadConfigurationEntry {
  size: number;
  majorVersion: number;
  minorVersion: number;
  guardFlags: number | null;
}

export interface PeLoadConfigurationIntelligenceObservation extends Omit<PeVersionIntelligenceObservation, 'profile' | 'fieldGroups'> {
  profile: 'pe-structure-v5';
  loadConfiguration: PeIntelligenceGroup<PeLoadConfigurationEntry>;
  fieldGroups: {
    sections: 'observed'; imports: PeIntelligenceGroupStatus; delayImports: PeIntelligenceGroupStatus; exports: PeIntelligenceGroupStatus;
    debug: PeIntelligenceGroupStatus; version: PeIntelligenceGroupStatus; loadConfiguration: PeIntelligenceGroupStatus;
    signing: 'deferred'; instrumentation: 'deferred';
  };
}

export interface PeCertificateEntry {
  ordinal: number;
  offset: number;
  length: number;
  revision: number;
  certificateType: number;
  rawSha256: string;
  payloadSha256: string;
  payloadBytes: number;
}

export interface PeSignedEnvelopeIntelligenceObservation extends Omit<PeLoadConfigurationIntelligenceObservation, 'profile' | 'fieldGroups'> {
  profile: 'pe-structure-v6';
  signing: PeIntelligenceGroup<PeCertificateEntry>;
  fieldGroups: {
    sections: 'observed'; imports: PeIntelligenceGroupStatus; delayImports: PeIntelligenceGroupStatus; exports: PeIntelligenceGroupStatus;
    debug: PeIntelligenceGroupStatus; version: PeIntelligenceGroupStatus; loadConfiguration: PeIntelligenceGroupStatus;
    signing: PeIntelligenceGroupStatus; instrumentation: 'deferred';
  };
}

export interface PeSimilarityIntelligenceObservation extends Omit<PeSignedEnvelopeIntelligenceObservation, 'profile' | 'fieldGroups'> {
  profile: 'pe-structure-v7';
  similarity: PeSimilarityGroup;
  fieldGroups: {
    sections: 'observed'; imports: PeIntelligenceGroupStatus; delayImports: PeIntelligenceGroupStatus; exports: PeIntelligenceGroupStatus;
    debug: PeIntelligenceGroupStatus; version: PeIntelligenceGroupStatus; loadConfiguration: PeIntelligenceGroupStatus;
    signing: PeIntelligenceGroupStatus; similarity: PeSimilarityGroup['status']; instrumentation: 'deferred';
  };
}

export interface PeChecksumIntelligenceObservation extends Omit<PeSimilarityIntelligenceObservation, 'profile' | 'fieldGroups'> {
  profile: 'pe-structure-v8';
  checksum: PeChecksumObservation;
  fieldGroups: {
    sections: 'observed'; imports: PeIntelligenceGroupStatus; delayImports: PeIntelligenceGroupStatus; exports: PeIntelligenceGroupStatus;
    debug: PeIntelligenceGroupStatus; version: PeIntelligenceGroupStatus; loadConfiguration: PeIntelligenceGroupStatus;
    signing: PeIntelligenceGroupStatus; similarity: PeSimilarityGroup['status']; checksum: 'observed'; instrumentation: 'deferred';
  };
}

/** Observe PE header fields only; this does not validate signing or execution safety. */
export function inspectPe(buffer: Buffer): PeObservation {
  if (!Buffer.isBuffer(buffer)) {
    throw new WinbinError('INVALID_INPUT', 'PE input must be a Buffer.');
  }
  if (buffer.length > MAX_PE_BYTES) {
    throw new WinbinError('RESOURCE_LIMIT', 'PE input exceeds 32 MiB.');
  }
  const invalid = (message: string): never => {
    throw new WinbinError('INTEGRITY_FAILURE', message);
  };
  if (buffer.length < 64 || buffer.readUInt16LE(0) !== 0x5a4d) {
    return invalid('Missing or truncated DOS header.');
  }
  const peOffset = buffer.readUInt32LE(0x3c);
  if (peOffset < 64 || peOffset > buffer.length - 24) {
    return invalid('PE header offset is outside the input.');
  }
  if (buffer.readUInt32LE(peOffset) !== 0x00004550) {
    return invalid('Missing PE signature.');
  }
  const coffOffset = peOffset + 4;
  const sectionCount = buffer.readUInt16LE(coffOffset + 2);
  if (sectionCount === 0 || sectionCount > 96) {
    return invalid('PE section count must be between 1 and 96.');
  }
  const optionalSize = buffer.readUInt16LE(coffOffset + 16);
  const optionalOffset = coffOffset + 20;
  if (optionalSize < 2 || optionalSize > buffer.length - optionalOffset) {
    return invalid('Missing or truncated optional header.');
  }
  const magic = buffer.readUInt16LE(optionalOffset);
  if (magic !== 0x10b && magic !== 0x20b) {
    throw new WinbinError('UNSUPPORTED', 'Only PE32 and PE32+ images are supported.');
  }
  const minimumSize = magic === 0x10b ? 96 : 112;
  if (optionalSize < minimumSize) {
    return invalid('Optional header is shorter than its required fields.');
  }
  const directoryCount = buffer.readUInt32LE(optionalOffset + minimumSize - 4);
  if (directoryCount > Math.floor((optionalSize - minimumSize) / 8)) {
    return invalid('Data directory count exceeds the optional header.');
  }
  const sectionOffset = optionalOffset + optionalSize;
  if (sectionCount * 40 > buffer.length - sectionOffset) {
    return invalid('Truncated section table.');
  }
  const sizeOfImage = buffer.readUInt32LE(optionalOffset + 56);
  if (sizeOfImage === 0) {
    return invalid('SizeOfImage must be nonzero.');
  }
  return {
    sha256: createHash('sha256').update(buffer).digest('hex'),
    machine: buffer.readUInt16LE(coffOffset),
    timestamp: buffer.readUInt32LE(coffOffset + 4),
    sizeOfImage,
    format: magic === 0x10b ? 'PE32' : 'PE32+',
  };
}

/** Capture bounded section descriptors and exact raw-section hashes without loading or executing PE content. */
export function inspectPeStructure(buffer: Buffer): PeStructuralObservation {
  const base = inspectPe(buffer);
  const peOffset = buffer.readUInt32LE(0x3c);
  const coffOffset = peOffset + 4;
  const sectionCount = buffer.readUInt16LE(coffOffset + 2);
  const optionalSize = buffer.readUInt16LE(coffOffset + 16);
  const sectionOffset = coffOffset + 20 + optionalSize;
  const sections: PeSectionObservation[] = [];
  for (let ordinal = 0; ordinal < sectionCount; ordinal++) {
    const offset = sectionOffset + ordinal * 40;
    const nameBytes = buffer.subarray(offset, offset + 8);
    if (nameBytes.some(byte => byte !== 0 && (byte < 32 || byte > 126))) {
      throw new WinbinError('INTEGRITY_FAILURE', 'PE section name contains unsupported bytes.');
    }
    const nul = nameBytes.indexOf(0);
    const name = nameBytes.subarray(0, nul < 0 ? 8 : nul).toString('ascii');
    const virtualSize = buffer.readUInt32LE(offset + 8);
    const virtualAddress = buffer.readUInt32LE(offset + 12);
    const rawSize = buffer.readUInt32LE(offset + 16);
    const rawOffset = buffer.readUInt32LE(offset + 20);
    if (rawSize > 0 && (rawOffset > buffer.length || rawSize > buffer.length - rawOffset)) {
      throw new WinbinError('INTEGRITY_FAILURE', 'PE section raw extent is outside the input.');
    }
    const raw = rawSize === 0 ? Buffer.alloc(0) : buffer.subarray(rawOffset, rawOffset + rawSize);
    sections.push({ ordinal, name, virtualSize, virtualAddress, rawSize, rawOffset,
      characteristics: buffer.readUInt32LE(offset + 36), rawSha256: createHash('sha256').update(raw).digest('hex') });
  }
  const ranges = sections.filter(section => section.rawSize > 0).map(section => ({ start: section.rawOffset, end: section.rawOffset + section.rawSize }))
    .sort((left, right) => left.start - right.start);
  for (let index = 1; index < ranges.length; index++) if (ranges[index]!.start < ranges[index - 1]!.end) {
    throw new WinbinError('INTEGRITY_FAILURE', 'PE section raw extents overlap.');
  }
  return { schemaVersion: 1, profile: 'pe-structure-v1', base, sections,
    fieldGroups: { sections: 'observed', imports: 'deferred', exports: 'deferred', debug: 'deferred',
      version: 'deferred', loadConfiguration: 'deferred', signing: 'deferred', instrumentation: 'deferred' } };
}

interface PeLayout {
  base: PeObservation;
  peOffset: number;
  optionalOffset: number;
  optionalSize: number;
  magic: number;
  minimumSize: number;
  directoryCount: number;
  directoryOffset: number;
  sectionOffset: number;
  sections: PeSectionObservation[];
}

const MAX_IMPORT_ENTRIES = 4096;
const MAX_IMPORT_DESCRIPTORS = 512;
const MAX_EXPORT_ENTRIES = 4096;
const MAX_EXPORT_DECLARATIONS = MAX_EXPORT_ENTRIES * 2;
const MAX_DEBUG_ENTRIES = 128;
const MAX_DEBUG_RECORD_BYTES = 64 * 1024;
const MAX_CODEVIEW_BYTES = 4 * 1024;
const MAX_DEBUG_BYTES = 512 * 1024;
const MAX_VERSION_RESOURCES = 16;
const MAX_VERSION_RESOURCE_BYTES = 64 * 1024;
const MAX_VERSION_BYTES = 256 * 1024;
const MAX_LOAD_CONFIGURATION_BYTES = 64 * 1024;

function readLayout(buffer: Buffer): PeLayout {
  const base = inspectPe(buffer);
  const peOffset = buffer.readUInt32LE(0x3c), coffOffset = peOffset + 4;
  const optionalSize = buffer.readUInt16LE(coffOffset + 16), optionalOffset = coffOffset + 20, magic = buffer.readUInt16LE(optionalOffset);
  const minimumSize = magic === 0x10b ? 96 : 112;
  const directoryCount = buffer.readUInt32LE(optionalOffset + minimumSize - 4);
  const directoryOffset = optionalOffset + minimumSize;
  const sectionCount = buffer.readUInt16LE(coffOffset + 2), sectionOffset = optionalOffset + optionalSize;
  const sections: PeSectionObservation[] = [];
  for (let ordinal = 0; ordinal < sectionCount; ordinal++) {
    const offset = sectionOffset + ordinal * 40, nameBytes = buffer.subarray(offset, offset + 8);
    if (nameBytes.some(byte => byte !== 0 && (byte < 32 || byte > 126))) throw new WinbinError('INTEGRITY_FAILURE', 'PE section name contains unsupported bytes.');
    const nul = nameBytes.indexOf(0), name = nameBytes.subarray(0, nul < 0 ? 8 : nul).toString('ascii');
    const virtualSize = buffer.readUInt32LE(offset + 8), virtualAddress = buffer.readUInt32LE(offset + 12), rawSize = buffer.readUInt32LE(offset + 16), rawOffset = buffer.readUInt32LE(offset + 20);
    if (rawSize > 0 && (rawOffset > buffer.length || rawSize > buffer.length - rawOffset)) throw new WinbinError('INTEGRITY_FAILURE', 'PE section raw extent is outside the input.');
    const raw = rawSize === 0 ? Buffer.alloc(0) : buffer.subarray(rawOffset, rawOffset + rawSize);
    sections.push({ ordinal, name, virtualSize, virtualAddress, rawSize, rawOffset, characteristics: buffer.readUInt32LE(offset + 36), rawSha256: createHash('sha256').update(raw).digest('hex') });
  }
  const ranges = sections.filter(section => section.rawSize > 0).map(section => ({ start: section.rawOffset, end: section.rawOffset + section.rawSize })).sort((left, right) => left.start - right.start);
  for (let index = 1; index < ranges.length; index++) if (ranges[index]!.start < ranges[index - 1]!.end) throw new WinbinError('INTEGRITY_FAILURE', 'PE section raw extents overlap.');
  return { base, peOffset, optionalOffset, optionalSize, magic, minimumSize, directoryCount, directoryOffset, sectionOffset, sections };
}

function directory(layout: PeLayout, buffer: Buffer, index: number): { rva: number; size: number } | null {
  if (index >= layout.directoryCount) return null;
  const offset = layout.directoryOffset + index * 8;
  if (offset > buffer.length - 8) throw new WinbinError('INTEGRITY_FAILURE', 'PE data directory is outside the input.');
  const rva = buffer.readUInt32LE(offset), size = buffer.readUInt32LE(offset + 4);
  return rva === 0 && size === 0 ? null : { rva, size };
}

function rvaOffset(layout: PeLayout, buffer: Buffer, rva: number, length = 1): number {
  if (rva < layout.sectionOffset && rva <= buffer.length && length <= buffer.length - rva) return rva;
  for (const section of layout.sections) {
    const span = Math.max(section.virtualSize, section.rawSize);
    if (rva < section.virtualAddress || rva - section.virtualAddress >= span) continue;
    const offset = section.rawOffset + (rva - section.virtualAddress);
    if (offset <= buffer.length && length <= buffer.length - offset && rva - section.virtualAddress < section.rawSize && length <= section.rawSize - (rva - section.virtualAddress)) return offset;
    throw new WinbinError('INTEGRITY_FAILURE', 'PE RVA points outside a raw section.');
  }
  throw new WinbinError('INTEGRITY_FAILURE', 'PE RVA is unmapped.');
}

function rvaExtent(layout: PeLayout, buffer: Buffer, rva: number): number {
  if (rva < layout.sectionOffset && rva <= buffer.length) return buffer.length;
  for (const section of layout.sections) {
    const span = Math.max(section.virtualSize, section.rawSize);
    if (rva >= section.virtualAddress && rva - section.virtualAddress < span) return section.rawOffset + section.rawSize;
  }
  throw new WinbinError('INTEGRITY_FAILURE', 'PE RVA is unmapped.');
}

function asciiString(layout: PeLayout, buffer: Buffer, rva: number, limit = 256): string {
  const offset = rvaOffset(layout, buffer, rva);
  const end = Math.min(buffer.length, rvaExtent(layout, buffer, rva), offset + limit), nul = buffer.indexOf(0, offset);
  if (nul < offset || nul >= end) throw new WinbinError('INTEGRITY_FAILURE', 'PE metadata string is unterminated or oversized.');
  const value = buffer.subarray(offset, nul);
  if (value.length === 0 || value.some(byte => byte < 32 || byte > 126)) throw new WinbinError('INTEGRITY_FAILURE', 'PE metadata string is not printable ASCII.');
  return value.toString('ascii');
}

function parseImports(layout: PeLayout, buffer: Buffer, entry: { rva: number; size: number }, delay: boolean): PeIntelligenceGroup<PeImportDeclaration> {
  const descriptorSize = delay ? 32 : 20, descriptorOffset = rvaOffset(layout, buffer, entry.rva, descriptorSize);
  const end = Math.min(buffer.length, rvaExtent(layout, buffer, entry.rva), descriptorOffset + Math.min(entry.size, descriptorSize * MAX_IMPORT_DESCRIPTORS));
  const entries: PeImportDeclaration[] = [];
  let foundTerminator = false;
  for (let cursor = descriptorOffset, count = 0; cursor + descriptorSize <= end && count < MAX_IMPORT_DESCRIPTORS; cursor += descriptorSize, count++) {
    const fields = Array.from({ length: delay ? 8 : 5 }, (_, index) => buffer.readUInt32LE(cursor + index * 4));
    if (fields.every(value => value === 0)) { foundTerminator = true; break; }
    let nameRva: number, thunkRva: number;
    if (delay) {
      if ((fields[0]! & 1) === 0) return { status: 'unsupported', entries: [], outcome: 'delay-import-va-mode' };
      nameRva = fields[1]!; thunkRva = fields[4]!;
    } else {
      nameRva = fields[3]!; thunkRva = fields[0]! || fields[4]!;
    }
    if (nameRva === 0 || thunkRva === 0) throw new WinbinError('INTEGRITY_FAILURE', 'PE import descriptor omits its name or thunk table.');
    const library = asciiString(layout, buffer, nameRva), pointerSize = layout.magic === 0x10b ? 4 : 8;
    const thunkOffset = rvaOffset(layout, buffer, thunkRva, pointerSize), ordinalMask = layout.magic === 0x10b ? 0x80000000n : 0x8000000000000000n;
    let terminated = false;
    const thunkEnd = rvaExtent(layout, buffer, thunkRva);
    for (let index = 0; index < MAX_IMPORT_ENTRIES; index++) {
      const offset = thunkOffset + index * pointerSize;
      if (offset > thunkEnd - pointerSize) throw new WinbinError('INTEGRITY_FAILURE', 'PE import thunk table is truncated.');
      const value = pointerSize === 4 ? BigInt(buffer.readUInt32LE(offset)) : buffer.readBigUInt64LE(offset);
      if (value === 0n) { terminated = true; break; }
      const byOrdinal = (value & ordinalMask) !== 0n;
      // PE import lookup entries carry either a 16-bit ordinal or a 31-bit name RVA.
      const permittedMask = byOrdinal ? ordinalMask | 0xffffn : 0x7fffffffn;
      if ((value & ~permittedMask) !== 0n) throw new WinbinError('INTEGRITY_FAILURE', 'PE import thunk has bits outside its declared field.');
      if (byOrdinal) entries.push({ library, name: null, hint: null, ordinal: Number(value & 0xffffn) });
      else {
        const hintOffset = rvaOffset(layout, buffer, Number(value & 0xffffffffn), 2), hint = buffer.readUInt16LE(hintOffset);
        entries.push({ library, name: asciiString(layout, buffer, Number(value & 0xffffffffn) + 2), hint, ordinal: null });
      }
      if (entries.length > MAX_IMPORT_ENTRIES) throw new WinbinError('RESOURCE_LIMIT', 'PE import declarations exceed the bounded profile.');
    }
    if (!terminated) throw new WinbinError('RESOURCE_LIMIT', 'PE import thunk table exceeds the bounded profile.');
  }
  if (!foundTerminator) throw new WinbinError('RESOURCE_LIMIT', 'PE import descriptors exceed the bounded profile.');
  return { status: 'observed', entries, outcome: null };
}

function parseExports(layout: PeLayout, buffer: Buffer, entry: { rva: number; size: number }): PeIntelligenceGroup<PeExportDeclaration> {
  if (entry.size < 40) throw new WinbinError('INTEGRITY_FAILURE', 'PE export directory omits required header fields.');
  const offset = rvaOffset(layout, buffer, entry.rva, 40), base = buffer.readUInt32LE(offset + 16), functionCount = buffer.readUInt32LE(offset + 20), nameCount = buffer.readUInt32LE(offset + 24);
  if (functionCount > MAX_EXPORT_ENTRIES || nameCount > MAX_EXPORT_ENTRIES) throw new WinbinError('RESOURCE_LIMIT', 'PE export declarations exceed the bounded profile.');
  const functionsRva = buffer.readUInt32LE(offset + 28), namesRva = buffer.readUInt32LE(offset + 32), ordinalsRva = buffer.readUInt32LE(offset + 36);
  const names = new Map<number, string[]>();
  for (let index = 0; index < nameCount; index++) {
    const nameRva = buffer.readUInt32LE(rvaOffset(layout, buffer, namesRva + index * 4, 4));
    const ordinalIndex = buffer.readUInt16LE(rvaOffset(layout, buffer, ordinalsRva + index * 2, 2));
    if (ordinalIndex >= functionCount) throw new WinbinError('INTEGRITY_FAILURE', 'PE export name ordinal is outside the function table.');
    const aliases = names.get(ordinalIndex) ?? [];
    aliases.push(asciiString(layout, buffer, nameRva));
    names.set(ordinalIndex, aliases);
  }
  const exports: PeExportDeclaration[] = [];
  for (let index = 0; index < functionCount; index++) {
    const rva = buffer.readUInt32LE(rvaOffset(layout, buffer, functionsRva + index * 4, 4));
    if (rva === 0) continue;
    const ordinal = base + index;
    if (ordinal > 0xffffffff) throw new WinbinError('INTEGRITY_FAILURE', 'PE export ordinal exceeds its admitted field range.');
    const forwarder = rva >= entry.rva && rva < entry.rva + entry.size
      ? asciiString(layout, buffer, rva, Math.min(256, entry.rva + entry.size - rva)) : null;
    const aliases = names.get(index) ?? [null];
    for (const name of aliases) exports.push({ name, ordinal, rva, forwarder });
    if (exports.length > MAX_EXPORT_DECLARATIONS) throw new WinbinError('RESOURCE_LIMIT', 'PE export declarations exceed the bounded profile.');
  }
  return { status: 'observed', entries: exports, outcome: null };
}

function canonicalGuid(bytes: Buffer): string {
  const first = bytes.readUInt32LE(0).toString(16).padStart(8, '0');
  const second = bytes.readUInt16LE(4).toString(16).padStart(4, '0');
  const third = bytes.readUInt16LE(6).toString(16).padStart(4, '0');
  const tail = bytes.subarray(8, 16).toString('hex');
  return `${first}-${second}-${third}-${tail.slice(0, 4)}-${tail.slice(4)}`;
}

function debugDataOffset(layout: PeLayout, buffer: Buffer, address: number, pointer: number, size: number): number {
  if (size > MAX_DEBUG_RECORD_BYTES || pointer > buffer.length || size > buffer.length - pointer) {
    throw new WinbinError('RESOURCE_LIMIT', 'PE debug data exceeds the bounded profile.');
  }
  if (address !== 0) {
    const mapped = rvaOffset(layout, buffer, address, size || 1);
    if (pointer !== 0 && mapped !== pointer) throw new WinbinError('INTEGRITY_FAILURE', 'PE debug RVA and raw pointer disagree.');
    return mapped;
  }
  if (pointer === 0) throw new WinbinError('INTEGRITY_FAILURE', 'PE debug data has no raw location.');
  return pointer;
}

function parseDebug(layout: PeLayout, buffer: Buffer, entry: { rva: number; size: number }): PeIntelligenceGroup<PeDebugEntry> {
  if (entry.size === 0 || entry.size % 28 !== 0 || entry.size / 28 > MAX_DEBUG_ENTRIES) {
    throw new WinbinError('RESOURCE_LIMIT', 'PE debug directory exceeds the bounded profile.');
  }
  const directoryOffset = rvaOffset(layout, buffer, entry.rva, entry.size), directoryEnd = Math.min(buffer.length, rvaExtent(layout, buffer, entry.rva));
  if (directoryOffset + entry.size > directoryEnd) throw new WinbinError('INTEGRITY_FAILURE', 'PE debug directory exceeds its raw section.');
  const entries: PeDebugEntry[] = [];
  let totalDataBytes = 0;
  let unsupportedCodeView = false;
  for (let index = 0; index < entry.size / 28; index++) {
    const offset = directoryOffset + index * 28;
    const type = buffer.readUInt32LE(offset + 12), sizeOfData = buffer.readUInt32LE(offset + 16);
    totalDataBytes += sizeOfData;
    if (totalDataBytes > MAX_DEBUG_BYTES) throw new WinbinError('RESOURCE_LIMIT', 'PE debug data exceeds the aggregate bound.');
    const address = buffer.readUInt32LE(offset + 20), pointer = buffer.readUInt32LE(offset + 24);
    let codeView: PeCodeViewIdentity | null = null, dataSha256 = createHash('sha256').update(Buffer.alloc(0)).digest('hex');
    if (sizeOfData > 0) {
      const dataOffset = debugDataOffset(layout, buffer, address, pointer, sizeOfData), data = buffer.subarray(dataOffset, dataOffset + sizeOfData);
      dataSha256 = createHash('sha256').update(data).digest('hex');
      if (type === 2) {
        if (sizeOfData > MAX_CODEVIEW_BYTES || data.length < 24 || data.toString('ascii', 0, 4) !== 'RSDS') { unsupportedCodeView = true; }
        else {
          const nul = data.indexOf(0, 24);
          if (nul < 24) throw new WinbinError('INTEGRITY_FAILURE', 'PE CodeView path is unterminated.');
          const path = data.subarray(24, nul);
          if (path.length > 4096 || path.some(byte => byte < 32 || byte > 126)) throw new WinbinError('INTEGRITY_FAILURE', 'PE CodeView path is not bounded printable text.');
          codeView = { format: 'RSDS', guid: canonicalGuid(data.subarray(4, 20)), age: data.readUInt32LE(20), pathSha256: createHash('sha256').update(path).digest('hex'), pathBytes: path.length };
        }
      }
    } else if (type === 2) unsupportedCodeView = true;
    entries.push({ type, timestamp: buffer.readUInt32LE(offset + 4), majorVersion: buffer.readUInt16LE(offset + 8), minorVersion: buffer.readUInt16LE(offset + 10), sizeOfData, dataSha256, codeView });
  }
  if (unsupportedCodeView) return { status: 'unsupported', entries: [], outcome: 'codeview-rsds-required' };
  return { status: 'observed', entries, outcome: null };
}

interface ResourceLeaf { dataRva: number; size: number; path: string }
interface ResourceTraversalBudget { directories: number; entries: number }

function resourceDirectoryEntries(buffer: Buffer, limit: number, offset: number, budget: ResourceTraversalBudget): Array<{ name: number; child: number; isDirectory: boolean }> {
  if (++budget.directories > 128) throw new WinbinError('RESOURCE_LIMIT', 'PE resource directory traversal exceeds the bounded profile.');
  if (offset < 0 || offset + 16 > limit) throw new WinbinError('INTEGRITY_FAILURE', 'PE resource directory is truncated.');
  const named = buffer.readUInt16LE(offset + 12), ids = buffer.readUInt16LE(offset + 14), count = named + ids;
  if (count > 4096 || offset + 16 + count * 8 > limit) throw new WinbinError('RESOURCE_LIMIT', 'PE resource directory exceeds the bounded profile.');
  budget.entries += count;
  if (budget.entries > 4096) throw new WinbinError('RESOURCE_LIMIT', 'PE resource directory entries exceed the aggregate bound.');
  const entries: Array<{ name: number; child: number; isDirectory: boolean }> = [];
  for (let index = 0; index < count; index++) {
    const entry = offset + 16 + index * 8, name = buffer.readUInt32LE(entry), child = buffer.readUInt32LE(entry + 4);
    if (((name & 0x80000000) !== 0) !== (index < named)) {
      throw new WinbinError('INTEGRITY_FAILURE', 'PE resource entry kind disagrees with its directory partition.');
    }
    entries.push({ name: name & 0x80000000 ? -1 : name, child: child & 0x7fffffff, isDirectory: (child & 0x80000000) !== 0 });
  }
  return entries;
}

function collectResourceLeaves(buffer: Buffer, base: number, limit: number, offset: number, depth: number, path: string, leaves: ResourceLeaf[], budget: ResourceTraversalBudget): void {
  if (depth > 3) throw new WinbinError('RESOURCE_LIMIT', 'PE resource directory depth exceeds the bounded profile.');
  for (const entry of resourceDirectoryEntries(buffer, limit, offset, budget)) {
    const nextPath = `${path}/${entry.name}`;
    if (entry.isDirectory) collectResourceLeaves(buffer, base, limit, base + entry.child, depth + 1, nextPath, leaves, budget);
    else {
      const dataOffset = base + entry.child;
      if (dataOffset < base || dataOffset + 16 > limit) throw new WinbinError('INTEGRITY_FAILURE', 'PE resource data entry is truncated.');
      leaves.push({ dataRva: buffer.readUInt32LE(dataOffset), size: buffer.readUInt32LE(dataOffset + 4), path: nextPath });
      if (leaves.length > MAX_VERSION_RESOURCES) throw new WinbinError('RESOURCE_LIMIT', 'PE version resources exceed the bounded profile.');
    }
  }
}

function versionNumber(most: number, least: number): PeVersionNumber {
  return { major: most >>> 16, minor: most & 0xffff, build: least >>> 16, revision: least & 0xffff };
}

function parseVersionResource(layout: PeLayout, buffer: Buffer, dataRva: number, size: number, resourceId: number): PeVersionEntry {
  if (size === 0 || size > MAX_VERSION_RESOURCE_BYTES) throw new WinbinError('RESOURCE_LIMIT', 'PE version resource exceeds the bounded profile.');
  const offset = rvaOffset(layout, buffer, dataRva, size), data = buffer.subarray(offset, offset + size);
  if (data.length < 6) throw new WinbinError('INTEGRITY_FAILURE', 'PE version resource is truncated.');
  const length = data.readUInt16LE(0), valueLength = data.readUInt16LE(2), type = data.readUInt16LE(4);
  if (length < 6 || length > data.length) throw new WinbinError('INTEGRITY_FAILURE', 'PE version resource length is invalid.');
  let keyEnd = 6;
  while (keyEnd + 2 <= length && data.readUInt16LE(keyEnd) !== 0) keyEnd += 2;
  if (keyEnd + 2 > length || data.toString('utf16le', 6, keyEnd) !== 'VS_VERSION_INFO') throw new WinbinError('UNSUPPORTED', 'PE version resource key is unsupported.');
  if (type !== 0) throw new WinbinError('UNSUPPORTED', 'PE version resource fixed information is not binary.');
  const valueOffset = (keyEnd + 2 + 3) & ~3, valueBytes = valueLength;
  if (valueBytes === 0) throw new WinbinError('UNSUPPORTED', 'PE version resource has no fixed file information.');
  if (valueOffset + valueBytes > length || valueBytes < 52) throw new WinbinError('INTEGRITY_FAILURE', 'PE fixed version information is truncated.');
  const fixed = data.subarray(valueOffset, valueOffset + valueBytes);
  if (fixed.readUInt32LE(0) !== 0xfeef04bd) throw new WinbinError('UNSUPPORTED', 'PE version resource has no fixed file information.');
  return { resourceId, dataSha256: createHash('sha256').update(data).digest('hex'), dataBytes: data.length,
    fileVersion: versionNumber(fixed.readUInt32LE(8), fixed.readUInt32LE(12)), productVersion: versionNumber(fixed.readUInt32LE(16), fixed.readUInt32LE(20)),
    fileFlagsMask: fixed.readUInt32LE(24), fileFlags: fixed.readUInt32LE(28), fileOs: fixed.readUInt32LE(32), fileType: fixed.readUInt32LE(36), fileSubtype: fixed.readUInt32LE(40) };
}

function parseVersion(layout: PeLayout, buffer: Buffer, entry: { rva: number; size: number }): PeIntelligenceGroup<PeVersionEntry> {
  if (entry.size === 0) return { status: 'absent', entries: [], outcome: null };
  const base = rvaOffset(layout, buffer, entry.rva, 16), limit = Math.min(buffer.length, base + entry.size, rvaExtent(layout, buffer, entry.rva));
  if (base + entry.size > limit) throw new WinbinError('INTEGRITY_FAILURE', 'PE resource directory exceeds its raw section.');
  const budget: ResourceTraversalBudget = { directories: 0, entries: 0 };
  const root = resourceDirectoryEntries(buffer, limit, base, budget), versionRoot = root.find(item => item.name === 16);
  if (!versionRoot) return { status: 'absent', entries: [], outcome: null };
  const leaves: ResourceLeaf[] = [];
  if (versionRoot.isDirectory) collectResourceLeaves(buffer, base, limit, base + versionRoot.child, 1, '16', leaves, budget);
  else {
    const dataOffset = base + versionRoot.child;
    if (dataOffset + 16 > limit) throw new WinbinError('INTEGRITY_FAILURE', 'PE version data entry is truncated.');
    leaves.push({ dataRva: buffer.readUInt32LE(dataOffset), size: buffer.readUInt32LE(dataOffset + 4), path: '16' });
  }
  leaves.sort((left, right) => left.path.localeCompare(right.path));
  let totalBytes = 0;
  const entries: PeVersionEntry[] = [];
  try {
    for (const [index, leaf] of leaves.entries()) {
      totalBytes += leaf.size;
      if (totalBytes > MAX_VERSION_BYTES) throw new WinbinError('RESOURCE_LIMIT', 'PE version resources exceed the aggregate bound.');
      entries.push(parseVersionResource(layout, buffer, leaf.dataRva, leaf.size, index));
    }
  } catch (error) {
    if (error instanceof WinbinError && error.code === 'UNSUPPORTED') return { status: 'unsupported', entries: [], outcome: 'fixed-version-information-required' };
    throw error;
  }
  return entries.length ? { status: 'observed', entries, outcome: null } : { status: 'unsupported', entries: [], outcome: 'version-resource-empty' };
}

function parseLoadConfiguration(layout: PeLayout, buffer: Buffer, entry: { rva: number; size: number }): PeIntelligenceGroup<PeLoadConfigurationEntry> {
  if (entry.size === 0) return { status: 'absent', entries: [], outcome: null };
  if (entry.size > MAX_LOAD_CONFIGURATION_BYTES) return { status: 'resource-limited', entries: [], outcome: 'load-configuration-size-cap' };
  const base = rvaOffset(layout, buffer, entry.rva, Math.min(entry.size, 8));
  if (entry.size < 8) return { status: 'unsupported', entries: [], outcome: 'load-configuration-version-fields-unavailable' };
  const declaredSize = buffer.readUInt32LE(base);
  if (declaredSize === 0 || declaredSize > entry.size) return { status: 'unsupported', entries: [], outcome: 'load-configuration-size-unavailable' };
  if (declaredSize < 8) return { status: 'unsupported', entries: [], outcome: 'load-configuration-version-fields-unavailable' };
  const guardFlagsOffset = layout.magic === 0x20b ? 0xa0 : 0x60;
  const guardFlags = declaredSize >= guardFlagsOffset + 4 ? buffer.readUInt32LE(rvaOffset(layout, buffer, entry.rva + guardFlagsOffset, 4)) : null;
  return { status: 'observed', entries: [{ size: declaredSize, majorVersion: buffer.readUInt16LE(base + 4), minorVersion: buffer.readUInt16LE(base + 6), guardFlags }], outcome: null };
}

const MAX_CERTIFICATE_TABLE_BYTES = 1024 * 1024;
const MAX_CERTIFICATE_ENTRIES = 16;

/** Capture only the bounded PE certificate-table envelope. The security directory value is a file offset, never an RVA. */
function parseCertificateTable(buffer: Buffer, entry: { rva: number; size: number }): PeIntelligenceGroup<PeCertificateEntry> {
  if (entry.size === 0) return { status: 'absent', entries: [], outcome: null };
  if (entry.size > MAX_CERTIFICATE_TABLE_BYTES) return { status: 'resource-limited', entries: [], outcome: 'certificate-table-size-cap' };
  const tableOffset = entry.rva;
  if (tableOffset % 8 !== 0 || tableOffset > buffer.length || entry.size > buffer.length - tableOffset) {
    throw new WinbinError('INTEGRITY_FAILURE', 'PE certificate table is outside the file or is not 8-byte aligned.');
  }
  const tableEnd = tableOffset + entry.size, entries: PeCertificateEntry[] = [];
  for (let offset = tableOffset; offset < tableEnd;) {
    if (tableEnd - offset < 8 || entries.length >= MAX_CERTIFICATE_ENTRIES) {
      throw new WinbinError(entries.length >= MAX_CERTIFICATE_ENTRIES ? 'RESOURCE_LIMIT' : 'INTEGRITY_FAILURE', 'PE certificate table entry bounds exceed the bounded profile.');
    }
    const length = buffer.readUInt32LE(offset);
    if (length < 8 || length > tableEnd - offset) throw new WinbinError('INTEGRITY_FAILURE', 'PE certificate entry length is malformed.');
    const alignedLength = (length + 7) & ~7;
    if (alignedLength > tableEnd - offset) throw new WinbinError('INTEGRITY_FAILURE', 'PE certificate entry alignment exceeds the table.');
    if (buffer.subarray(offset + length, offset + alignedLength).some(byte => byte !== 0)) {
      throw new WinbinError('INTEGRITY_FAILURE', 'PE certificate entry alignment padding is not zero.');
    }
    const raw = buffer.subarray(offset, offset + length), payload = raw.subarray(8);
    entries.push({ ordinal: entries.length, offset, length, revision: buffer.readUInt16LE(offset + 4), certificateType: buffer.readUInt16LE(offset + 6),
      rawSha256: createHash('sha256').update(raw).digest('hex'), payloadSha256: createHash('sha256').update(payload).digest('hex'), payloadBytes: payload.length });
    offset += alignedLength;
  }
  if (entries.length === 0) return { status: 'unsupported', entries: [], outcome: 'certificate-table-empty' };
  return { status: 'observed', entries, outcome: null };
}

/** Capture bounded static import, delay-import and export declarations without loading or executing PE content. */
export function inspectPeIntelligence(buffer: Buffer): PeIntelligenceObservation {
  const layout = readLayout(buffer), importDirectory = directory(layout, buffer, 1), delayDirectory = directory(layout, buffer, 13), exportDirectory = directory(layout, buffer, 0);
  const imports = importDirectory ? parseImports(layout, buffer, importDirectory, false) : { status: 'absent' as const, entries: [], outcome: null };
  const delayImports = delayDirectory ? parseImports(layout, buffer, delayDirectory, true) : { status: 'absent' as const, entries: [], outcome: null };
  const exports = exportDirectory ? parseExports(layout, buffer, exportDirectory) : { status: 'absent' as const, entries: [], outcome: null };
  return { schemaVersion: 1, profile: 'pe-structure-v2', base: layout.base, sections: layout.sections, imports, delayImports, exports,
    fieldGroups: { sections: 'observed', imports: imports.status, delayImports: delayImports.status, exports: exports.status,
      debug: 'deferred', version: 'deferred', loadConfiguration: 'deferred', signing: 'deferred', instrumentation: 'deferred' } };
}

/** Capture bounded PE debug directory descriptors and RSDS PDB identities without reading symbols or executing content. */
export function inspectPeDebugIntelligence(buffer: Buffer): PeDebugIntelligenceObservation {
  const layout = readLayout(buffer), importDirectory = directory(layout, buffer, 1), delayDirectory = directory(layout, buffer, 13), exportDirectory = directory(layout, buffer, 0), debugDirectory = directory(layout, buffer, 6);
  const imports = importDirectory ? parseImports(layout, buffer, importDirectory, false) : { status: 'absent' as const, entries: [], outcome: null };
  const delayImports = delayDirectory ? parseImports(layout, buffer, delayDirectory, true) : { status: 'absent' as const, entries: [], outcome: null };
  const exports = exportDirectory ? parseExports(layout, buffer, exportDirectory) : { status: 'absent' as const, entries: [], outcome: null };
  const debug = debugDirectory ? parseDebug(layout, buffer, debugDirectory) : { status: 'absent' as const, entries: [], outcome: null };
  return { schemaVersion: 1, profile: 'pe-structure-v3', base: layout.base, sections: layout.sections, imports, delayImports, exports, debug,
    fieldGroups: { sections: 'observed', imports: imports.status, delayImports: delayImports.status, exports: exports.status, debug: debug.status,
      version: 'deferred', loadConfiguration: 'deferred', signing: 'deferred', instrumentation: 'deferred' } };
}

/** Capture bounded fixed PE version-resource fields without executing or retaining resource strings. */
export function inspectPeVersionIntelligence(buffer: Buffer): PeVersionIntelligenceObservation {
  const debug = inspectPeDebugIntelligence(buffer), layout = readLayout(buffer), versionDirectory = directory(layout, buffer, 2);
  const version = versionDirectory ? parseVersion(layout, buffer, versionDirectory) : { status: 'absent' as const, entries: [], outcome: null };
  return { ...debug, profile: 'pe-structure-v4', version,
    fieldGroups: { ...debug.fieldGroups, version: version.status, loadConfiguration: 'deferred' } };
}

/** Capture only bounded load-configuration size/version and GuardFlags; signing and execution semantics remain deferred. */
export function inspectPeLoadConfigurationIntelligence(buffer: Buffer): PeLoadConfigurationIntelligenceObservation {
  const version = inspectPeVersionIntelligence(buffer), layout = readLayout(buffer), directoryEntry = directory(layout, buffer, 10);
  const loadConfiguration = directoryEntry ? parseLoadConfiguration(layout, buffer, directoryEntry) : { status: 'absent' as const, entries: [], outcome: null };
  return { ...version, profile: 'pe-structure-v5', loadConfiguration,
    fieldGroups: { ...version.fieldGroups, loadConfiguration: loadConfiguration.status } };
}

/** Capture the raw certificate-table envelope only; no ASN.1, signer, trust or Authenticode claims are made. */
export function inspectPeSignedEnvelopeIntelligence(buffer: Buffer): PeSignedEnvelopeIntelligenceObservation {
  const loadConfiguration = inspectPeLoadConfigurationIntelligence(buffer), layout = readLayout(buffer), directoryEntry = directory(layout, buffer, 4);
  const signing = directoryEntry ? parseCertificateTable(buffer, directoryEntry) : { status: 'absent' as const, entries: [], outcome: null };
  return { ...loadConfiguration, profile: 'pe-structure-v6', signing,
    fieldGroups: { ...loadConfiguration.fieldGroups, signing: signing.status } };
}

/** Capture an executable-section SHA-256 block sketch; no similarity score or semantic claim is made. */
export function inspectPeSimilarityIntelligence(buffer: Buffer): PeSimilarityIntelligenceObservation {
  const signedEnvelope = inspectPeSignedEnvelopeIntelligence(buffer), similarity = capturePeSimilarity(buffer, signedEnvelope.sections);
  return { ...signedEnvelope, profile: 'pe-structure-v7', similarity,
    fieldGroups: { ...signedEnvelope.fieldGroups, similarity: similarity.status } };
}

export function inspectPeChecksumIntelligence(buffer: Buffer): PeChecksumIntelligenceObservation {
  const similarity = inspectPeSimilarityIntelligence(buffer), checksum = inspectPeChecksum(buffer);
  return { ...similarity, profile: 'pe-structure-v8', checksum,
    fieldGroups: { ...similarity.fieldGroups, checksum: 'observed' } };
}
