import type { PeCodeViewIdentity } from './pe.js';

export type PdbIdentityOutcome = 'matched' | 'missing' | 'unsupported' | 'mismatch';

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

function boundedPdbIdentityHeader(bytes: Buffer): Buffer | null {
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
  const pdbSize = sizes[1], blocks = streamBlocks[1];
  if (pdbSize === undefined || blocks === undefined || pdbSize < 28 || pdbSize > bytes.length || blocks.length === 0) return null;
  // The GUID and age fit in the first block. Validate the stream extent
  // without allocating from its declared size.
  let remaining = pdbSize;
  for (const block of blocks) {
    const size = Math.min(blockSize, remaining);
    if (size === 0 || blockOffset(block, size) === null) return null;
    remaining -= size;
  }
  const header = blockOffset(blocks[0]!, 28);
  return remaining === 0 && header !== null ? bytes.subarray(header, header + 28) : null;
}

/** Compare a bounded MSF/PDB7 byte fixture with the PE's RSDS GUID and age. */
export function comparePdbBytes(expected: PeCodeViewIdentity, bytes: Uint8Array | null | undefined): PdbIdentityOutcome {
  if (!validIdentity(expected)) throw new TypeError('Invalid expected RSDS identity.');
  if (bytes === null || bytes === undefined) return 'missing';
  if (bytes.byteLength > MAX_PDB_BYTES) return 'unsupported';
  const stream = boundedPdbIdentityHeader(Buffer.from(bytes));
  if (stream === null) return 'unsupported';
  const actualGuid = canonicalGuid(stream.subarray(12, 28));
  return actualGuid.toLowerCase() === expected.guid.toLowerCase() && stream.readUInt32LE(8) === expected.age ? 'matched' : 'mismatch';
}
