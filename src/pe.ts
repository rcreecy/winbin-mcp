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
