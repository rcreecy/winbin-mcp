import { createHash } from 'node:crypto';
import { WinbinError } from './errors.js';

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
