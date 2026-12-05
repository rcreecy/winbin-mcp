import { WinbinError } from './errors.js';

const CHECKSUM_FIELD_BYTES = 4;
const MAX_PE_BYTES = 32 * 1024 * 1024;

/**
 * The PE optional-header checksum is a weak consistency value, not a
 * signature or authenticity proof. This helper reports the declared value
 * and the deterministic ImageHlp-compatible value without modifying input.
 */
export interface PeChecksumObservation {
  algorithm: 'pe-checksum-v1';
  checksumOffset: number;
  declared: number;
  computed: number;
  status: 'match' | 'mismatch' | 'not-provided';
}

function fold(sum: number): number {
  return (sum & 0xffff) + (sum >>> 16);
}

/** Compute the PE checksum while treating the four-byte checksum field as zero. */
export function computePeChecksum(buffer: Buffer, checksumOffset: number): number {
  if (!Buffer.isBuffer(buffer)) {
    throw new WinbinError('INVALID_INPUT', 'PE input must be a Buffer.');
  }
  if (buffer.length > MAX_PE_BYTES) {
    throw new WinbinError('RESOURCE_LIMIT', 'PE input exceeds 32 MiB.');
  }
  if (!Number.isSafeInteger(checksumOffset) || checksumOffset < 0 || checksumOffset > buffer.length - CHECKSUM_FIELD_BYTES) {
    throw new WinbinError('INTEGRITY_FAILURE', 'PE checksum field is outside the input.');
  }

  const checksumEnd = checksumOffset + CHECKSUM_FIELD_BYTES;
  const byte = (offset: number): number => offset >= checksumOffset && offset < checksumEnd ? 0 : buffer[offset]!;
  let sum = 0;
  for (let offset = 0; offset + 1 < buffer.length; offset += 2) {
    sum = fold(sum + byte(offset) + (byte(offset + 1) << 8));
  }
  if ((buffer.length & 1) !== 0) sum = fold(sum + byte(buffer.length - 1));
  sum = fold(sum);
  return (sum + buffer.length) >>> 0;
}

/** Observe the optional-header checksum without asserting signature validity or trust. */
export function inspectPeChecksum(buffer: Buffer): PeChecksumObservation {
  if (!Buffer.isBuffer(buffer)) throw new WinbinError('INVALID_INPUT', 'PE input must be a Buffer.');
  if (buffer.length > MAX_PE_BYTES) throw new WinbinError('RESOURCE_LIMIT', 'PE input exceeds 32 MiB.');
  if (buffer.length < 64 || buffer.readUInt16LE(0) !== 0x5a4d) throw new WinbinError('INTEGRITY_FAILURE', 'Missing or truncated DOS header.');
  const peOffset = buffer.readUInt32LE(0x3c);
  if (peOffset < 64 || peOffset > buffer.length - 24 || buffer.readUInt32LE(peOffset) !== 0x00004550) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Missing or truncated PE header.');
  }
  const optionalOffset = peOffset + 4 + 20;
  const optionalSize = buffer.readUInt16LE(peOffset + 4 + 16);
  if (optionalSize < 68 || optionalSize > buffer.length - optionalOffset) throw new WinbinError('INTEGRITY_FAILURE', 'PE optional header omits the checksum field.');
  const checksumOffset = optionalOffset + 64;
  const declared = buffer.readUInt32LE(checksumOffset);
  const computed = computePeChecksum(buffer, checksumOffset);
  return {
    algorithm: 'pe-checksum-v1', checksumOffset, declared, computed,
    status: declared === 0 ? 'not-provided' : declared === computed ? 'match' : 'mismatch',
  };
}
