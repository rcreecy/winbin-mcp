import type { PeCodeViewIdentity } from './pe.js';

export type PdbIdentityOutcome = 'matched' | 'missing' | 'unsupported' | 'mismatch';

type PdbByteIdentity =
  | { outcome: 'missing' | 'unsupported'; infoGuidMatches: null; infoAge: null; dbiAge: null }
  | { outcome: 'matched' | 'mismatch'; infoGuidMatches: boolean; infoAge: number; dbiAge: number | null };

const PDB_SIGNATURE = Buffer.from('Microsoft C/C++ MSF 7.00\r\n\x1ADS\0\0\0', 'binary');
const MIN_PDB_BLOCK_SIZE = 512;
const MAX_PDB_BLOCK_SIZE = 1024 * 1024;
const MAX_PDB_STREAMS = 4096;
export const MAX_PDB_BYTES = 8 * 1024 * 1024;

const GUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/;

function validIdentity(value: unknown): value is PeCodeViewIdentity {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const identity = value as Record<string, unknown>;
  return identity.format === 'RSDS' && typeof identity.guid === 'string' && GUID.test(identity.guid) &&
    Number.isInteger(identity.age) && (identity.age as number) >= 0 && (identity.age as number) <= 0xffffffff &&
    typeof identity.pathSha256 === 'string' && SHA256.test(identity.pathSha256) &&
    Number.isInteger(identity.pathBytes) && (identity.pathBytes as number) >= 1 && (identity.pathBytes as number) <= 4096;
}

/** Compare a bounded PDB identity declaration without reading PDB bytes or private paths. */
export function comparePdbIdentity(expected: PeCodeViewIdentity, actual: unknown): PdbIdentityOutcome {
  if (!validIdentity(expected)) throw new TypeError('Invalid expected RSDS identity.');
  if (actual === null || actual === undefined) return 'missing';
  if (!validIdentity(actual)) return 'unsupported';
  return actual.guid.toLowerCase() === expected.guid.toLowerCase() && actual.age === expected.age ? 'matched' : 'mismatch';
}

function canonicalGuid(bytes: Buffer): string {
  const first = bytes.readUInt32LE(0).toString(16).padStart(8, '0');
  const second = bytes.readUInt16LE(4).toString(16).padStart(4, '0');
  const third = bytes.readUInt16LE(6).toString(16).padStart(4, '0');
  const tail = bytes.subarray(8, 16).toString('hex');
  return `${first}-${second}-${third}-${tail.slice(0, 4)}-${tail.slice(4)}`;
}

function boundedPdbIdentityHeaders(bytes: Buffer): { info: Buffer; dbi: Buffer | null } | null {
  if (bytes.length < 56 || !bytes.subarray(0, PDB_SIGNATURE.length).equals(PDB_SIGNATURE)) return null;
  const blockSize = bytes.readUInt32LE(32), blockCount = bytes.readUInt32LE(40), directoryBytes = bytes.readUInt32LE(44);
  const directoryMapBlock = bytes.readUInt32LE(52);
  if (blockSize < MIN_PDB_BLOCK_SIZE || blockSize > MAX_PDB_BLOCK_SIZE || (blockSize & (blockSize - 1)) !== 0 ||
      blockCount === 0 || directoryBytes === 0 || directoryBytes > bytes.length) return null;
  const blockOffset = (block: number, size: number): number | null => {
    if (!Number.isSafeInteger(block) || block >= blockCount || block > Math.floor((bytes.length - size) / blockSize)) return null;
    return block * blockSize;
  };
  const directoryBlockCount = Math.ceil(directoryBytes / blockSize);
  const mapOffset = blockOffset(directoryMapBlock, directoryBlockCount * 4);
  if (mapOffset === null) return null;
  const directory = Buffer.alloc(directoryBytes);
  let directoryOffset = 0;
  for (let index = 0; index < directoryBlockCount; index++) {
    const block = bytes.readUInt32LE(mapOffset + index * 4), offset = blockOffset(block, blockSize);
    if (offset === null) return null;
    const size = Math.min(blockSize, directoryBytes - directoryOffset);
    bytes.copy(directory, directoryOffset, offset, offset + size);
    directoryOffset += size;
  }
  if (directory.length < 4) return null;
  const streamCount = directory.readUInt32LE(0);
  if (streamCount === 0 || streamCount > MAX_PDB_STREAMS || directory.length < 4 + streamCount * 4) return null;
  const sizes: number[] = [];
  for (let index = 0; index < streamCount; index++) sizes.push(directory.readUInt32LE(4 + index * 4));
  let cursor = 4 + streamCount * 4;
  const streamBlocks: number[][] = [];
  for (const size of sizes) {
    if (size === 0xffffffff) { streamBlocks.push([]); continue; }
    const count = Math.ceil(size / blockSize);
    if (cursor > directory.length || count > (directory.length - cursor) / 4) return null;
    const blocks: number[] = [];
    for (let index = 0; index < count; index++) blocks.push(directory.readUInt32LE(cursor + index * 4));
    cursor += count * 4;
    streamBlocks.push(blocks);
  }
  function streamHeader(index: number, headerLength: number): Buffer | null {
    const streamSize = sizes[index], blocks = streamBlocks[index];
    if (streamSize === undefined || blocks === undefined || streamSize < headerLength ||
        streamSize > bytes.length || blocks.length === 0) return null;
    // Validate the stream extent before taking the header from its first block.
    let remaining = streamSize;
    for (const block of blocks) {
      const size = Math.min(blockSize, remaining);
      if (size === 0 || blockOffset(block, size) === null) return null;
      remaining -= size;
    }
    const header = blockOffset(blocks[0]!, headerLength);
    return remaining === 0 && header !== null ? bytes.subarray(header, header + headerLength) : null;
  }

  const info = streamHeader(1, 28);
  return info === null ? null : { info, dbi: streamHeader(3, 64) };
}

/** Project only bounded identity diagnostics, without returning PDB bytes or symbol data. */
export function inspectPdbByteIdentity(expected: PeCodeViewIdentity, bytes: Uint8Array | null | undefined): PdbByteIdentity {
  if (!validIdentity(expected)) throw new TypeError('Invalid expected RSDS identity.');
  if (bytes === null || bytes === undefined) {
    return { outcome: 'missing', infoGuidMatches: null, infoAge: null, dbiAge: null };
  }
  const headers = bytes.byteLength > MAX_PDB_BYTES ? null : boundedPdbIdentityHeaders(Buffer.from(bytes));
  if (headers === null) {
    return { outcome: 'unsupported', infoGuidMatches: null, infoAge: null, dbiAge: null };
  }

  const { info, dbi } = headers;
  const infoGuidMatches = canonicalGuid(info.subarray(12, 28)) === expected.guid.toLowerCase();
  const infoAge = info.readUInt32LE(8);
  // The modern DBI header uses the -1 signature and a known version. Its age is diagnostic only.
  const dbiAge = dbi !== null && dbi.readInt32LE(0) === -1 && [19990903, 20091201].includes(dbi.readUInt32LE(4))
    ? dbi.readUInt32LE(8)
    : null;
  return { outcome: infoGuidMatches && infoAge === expected.age ? 'matched' : 'mismatch', infoGuidMatches, infoAge, dbiAge };
}

/** Compare bounded MSF/PDB7 bytes with the PE's RSDS GUID and age. */
export function comparePdbBytes(expected: PeCodeViewIdentity, bytes: Uint8Array | null | undefined): PdbIdentityOutcome {
  return inspectPdbByteIdentity(expected, bytes).outcome;
}
