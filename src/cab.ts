import { WinbinError } from './errors.js';
import { inflateRawSync } from 'node:zlib';

const MAX_EXPANDED_BYTES = 64 * 1024 * 1024;
const MAX_FILE_BYTES = 32 * 1024 * 1024;

export interface CabInventory {
  files: Array<{ name: string; size: number; folder: number }>;
  expandedBytes: number;
  folders: number;
}

interface CabBlock { start: number; bytes: number; expanded: number }
interface CabFolder { start: number; end: number; expanded: number; compression: number; blocks: CabBlock[] }
interface ParsedCab extends CabInventory {
  folderData: CabFolder[];
  offsets: number[];
}

function checksum(buffer: Buffer, seed = 0): number {
  let result = seed;
  let cursor = 0;
  for (; cursor + 4 <= buffer.length; cursor += 4) result ^= buffer.readUInt32LE(cursor);
  let remainder = 0;
  for (; cursor < buffer.length; cursor++) remainder = (remainder << 8) | buffer[cursor]!;
  return (result ^ remainder) >>> 0;
}

const fail = (message: string): never => {
  throw new WinbinError('INTEGRITY_FAILURE', message);
};
const limit = (message: string): never => {
  throw new WinbinError('RESOURCE_LIMIT', message);
};

function readCabTables(buffer: Buffer, cabinetBytes: number) {
  if (buffer.length < 36 || buffer.toString('ascii', 0, 4) !== 'MSCF') return fail('Missing CAB header.');
  if (buffer.readUInt32LE(8) !== cabinetBytes) return fail('CAB size does not match the input.');
  if ([4, 12, 20].some(offset => buffer.readUInt32LE(offset) !== 0)) return fail('CAB reserved fields must be zero.');
  if (buffer[24] !== 3 || buffer[25] !== 1) throw new WinbinError('UNSUPPORTED', 'Only CAB version 1.3 is supported.');
  const flags = buffer.readUInt16LE(30);
  if ((flags & ~4) !== 0 || buffer.readUInt16LE(34) !== 0) {
    throw new WinbinError('UNSUPPORTED', 'CAB spanning or unknown flags are unsupported.');
  }
  let folderTableStart = 36;
  let folderReserve = 0;
  let dataReserve = 0;
  if ((flags & 4) !== 0) {
    if (buffer.length < 40) return fail('Truncated CAB reserve sizes.');
    const headerReserve = buffer.readUInt16LE(36);
    folderReserve = buffer[38]!;
    dataReserve = buffer[39]!;
    if (headerReserve > 4096) return limit('CAB header reserve exceeds 4096 bytes.');
    folderTableStart = 40 + headerReserve;
  }
  const folders = buffer.readUInt16LE(26);
  const fileCount = buffer.readUInt16LE(28);
  if (folders === 0 || fileCount === 0) return fail('CAB must contain folders and files.');
  if (folders > 64 || fileCount > 512) return limit('CAB exceeds 64 folders or 512 files.');
  const folderTableEnd = folderTableStart + folders * (8 + folderReserve);
  const fileTableStart = buffer.readUInt32LE(16);
  if (folderTableEnd > buffer.length || fileTableStart < folderTableEnd || fileTableStart >= cabinetBytes) {
    return fail('CAB table offsets are outside the input.');
  }
  return { folders, fileCount, folderTableStart, folderReserve, fileTableStart, dataReserve };
}

function readCabName(buffer: Buffer, cursor: number, firstData: number) {
  const nameStart = cursor + 16;
  const nulOffset = buffer.subarray(nameStart, Math.min(firstData, nameStart + 241)).indexOf(0);
  const nul = nulOffset < 0 ? -1 : nameStart + nulOffset;
  if (nul < nameStart || nul >= firstData || nul - nameStart > 240) return fail('CAB file name is unterminated or oversized.');
  const nameBytes = buffer.subarray(nameStart, nul);
  if (nameBytes.length === 0 || nameBytes.some(byte => byte < 32 || byte > 126)) return fail('CAB file name must be nonempty printable ASCII.');
  const name = nameBytes.toString('ascii');
  const segments = name.replaceAll('\\', '/').split('/');
  if (segments.some(segment => segment === '' || segment === '.' || segment === '..'
    || /[:*?"<>|]/.test(segment) || /[. ]$/.test(segment)
    || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment))) {
    return fail('CAB file name is unsafe.');
  }
  const normalizedName = segments.join('/').toLowerCase();
  return { name, normalizedName, nul };
}

/** Inventory a bounded, standalone CAB without decompressing or executing content. */
function parseCab(buffer: Buffer, allowOpaqueLzx = false): ParsedCab {
  if (!Buffer.isBuffer(buffer)) throw new WinbinError('INVALID_INPUT', 'CAB input must be a Buffer.');
  if (buffer.length > MAX_EXPANDED_BYTES) return limit('CAB input exceeds 64 MiB.');
  const { folders, fileCount, folderTableStart, folderReserve, fileTableStart, dataReserve } = readCabTables(buffer, buffer.length);
  const folderData: CabFolder[] = [];
  let totalDataBlocks = 0;
  let totalFolderBytes = 0;
  for (let folder = 0; folder < folders; folder++) {
    const entry = folderTableStart + folder * (8 + folderReserve);
    const start = buffer.readUInt32LE(entry);
    const blocks = buffer.readUInt16LE(entry + 4);
    const compression = buffer.readUInt16LE(entry + 6);
    if (compression !== 0 && compression !== 1 &&
        !(allowOpaqueLzx && (compression & 0xff) === 3 && (compression >>> 8) >= 15 && (compression >>> 8) <= 21)) {
      throw new WinbinError('UNSUPPORTED', 'Only uncompressed and MSZIP CAB folders are supported.');
    }
    totalDataBlocks += blocks;
    if (totalDataBlocks > 2048) return limit('CAB exceeds 2048 data blocks.');
    if (start < fileTableStart || start > buffer.length) return fail('CAB folder data offset is invalid.');
    let end = start;
    let expanded = 0;
    const dataBlocks: CabBlock[] = [];
    for (let block = 0; block < blocks; block++) {
      if (end > buffer.length - 8 - dataReserve) return fail('Truncated CAB data block.');
      const compressed = buffer.readUInt16LE(end + 4);
      const uncompressed = buffer.readUInt16LE(end + 6);
      if (uncompressed === 0) throw new WinbinError('UNSUPPORTED', 'Split CAB data blocks are unsupported.');
      if (uncompressed > 32768 || (compression === 0 && compressed !== uncompressed)) {
        return fail('CAB data block sizes are invalid.');
      }
      if (compressed > buffer.length - end - 8 - dataReserve) return fail('CAB data exceeds the input.');
      const payloadStart = end + 8 + dataReserve;
      const expectedChecksum = buffer.readUInt32LE(end);
      if (expectedChecksum !== 0 && checksum(buffer.subarray(end + 4, payloadStart),
        checksum(buffer.subarray(payloadStart, payloadStart + compressed))) !== expectedChecksum) {
        return fail('CAB data checksum mismatch.');
      }
      dataBlocks.push({ start: payloadStart, bytes: compressed, expanded: uncompressed });
      end += 8 + dataReserve + compressed;
      expanded += uncompressed;
      totalFolderBytes += uncompressed;
      if (totalFolderBytes > MAX_EXPANDED_BYTES || totalFolderBytes > buffer.length * 128) {
        return limit('CAB declared expansion exceeds 64 MiB or ratio 128.');
      }
    }
    folderData.push({ start, end, expanded, compression, blocks: dataBlocks });
  }
  const ranges = [...folderData].sort((a, b) => a.start - b.start);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i]!.start < ranges[i - 1]!.end) return fail('CAB folder data overlaps.');
  }
  const firstData = ranges[0]!.start;
  const files: CabInventory['files'] = [];
  const offsets: number[] = [];
  const names = new Set<string>();
  let cursor = fileTableStart;
  let expandedBytes = 0;
  for (let file = 0; file < fileCount; file++) {
    if (cursor > firstData - 17) return fail('Truncated CAB file table.');
    const size = buffer.readUInt32LE(cursor);
    const offset = buffer.readUInt32LE(cursor + 4);
    const folder = buffer.readUInt16LE(cursor + 8);
    if (folder >= 0xfffd) throw new WinbinError('UNSUPPORTED', 'Spanning CAB files are unsupported.');
    if (folder >= folders) return fail('CAB file refers to an invalid folder.');
    if (size > MAX_FILE_BYTES) return limit('CAB file exceeds 32 MiB.');
    if (offset + size > folderData[folder]!.expanded) return fail('CAB file exceeds its folder data.');
    const { name, normalizedName, nul } = readCabName(buffer, cursor, firstData);
    if (names.has(normalizedName)) return fail('CAB contains duplicate file names.');
    names.add(normalizedName);
    expandedBytes += size;
    if (expandedBytes > MAX_EXPANDED_BYTES || expandedBytes > buffer.length * 128) {
      return limit('CAB file expansion exceeds 64 MiB or ratio 128.');
    }
    files.push({ name, size, folder });
    offsets.push(offset);
    cursor = nul + 1;
  }
  if (cursor > firstData) return fail('CAB file table overlaps data.');
  return { files, expandedBytes, folders, folderData, offsets };
}

export const cabDirectoryPrefixBytes = 64 * 1024;
const maxCabDirectoryBytes = 2 * 1024 ** 3;
const maxDirectoryEntries = 16;

/** Interpret directory declarations from an independently verified file prefix without inspecting data blocks. */
export function inspectCabDirectory(prefix: Buffer, fileBytes: number) {
  if (!Number.isSafeInteger(fileBytes) || fileBytes < 36 || fileBytes > maxCabDirectoryBytes ||
      !Buffer.isBuffer(prefix) || prefix.length !== Math.min(fileBytes, cabDirectoryPrefixBytes)) {
    throw new WinbinError('INVALID_INPUT', 'Invalid bounded CAB directory input.');
  }
  const cabinetBytes = prefix.readUInt32LE(8);
  if (cabinetBytes < 36 || cabinetBytes > fileBytes) return fail('Declared CAB extent is outside the verified file.');
  const { folders, fileCount, folderTableStart, folderReserve, fileTableStart } = readCabTables(prefix, cabinetBytes);
  if (folders > maxDirectoryEntries || fileCount > maxDirectoryEntries) return limit('CAB directory exceeds the inventory entry limit.');
  const folderDeclarations = [];
  let firstData = cabinetBytes;
  for (let folder = 0; folder < folders; folder++) {
    const entry = folderTableStart + folder * (8 + folderReserve);
    const start = prefix.readUInt32LE(entry);
    if (start < fileTableStart || start > cabinetBytes) return fail('CAB folder data offset is invalid.');
    firstData = Math.min(firstData, start);
    folderDeclarations.push({ compressionCode: prefix.readUInt16LE(entry + 6), declaredDataBlocks: prefix.readUInt16LE(entry + 4) });
  }
  const members = [];
  const names = new Set<string>();
  let cursor = fileTableStart;
  let declaredTotal = 0;
  for (let ordinal = 0; ordinal < fileCount; ordinal++) {
    if (cursor > firstData - 17) return fail('Truncated CAB file table.');
    if (cursor > prefix.length - 17) return limit('CAB file table exceeds the bounded directory prefix.');
    const declaredBytes = prefix.readUInt32LE(cursor);
    const offset = prefix.readUInt32LE(cursor + 4);
    const folder = prefix.readUInt16LE(cursor + 8);
    if (folder >= 0xfffd) throw new WinbinError('UNSUPPORTED', 'Spanning CAB files are unsupported.');
    if (folder >= folders) return fail('CAB file refers to an invalid folder.');
    declaredTotal += declaredBytes;
    if (declaredTotal > maxCabDirectoryBytes || offset + declaredBytes > maxCabDirectoryBytes) {
      return limit('CAB member declarations exceed the supported aggregate or offset bound.');
    }
    const { normalizedName, nul } = readCabName(prefix, cursor, firstData);
    if (names.has(normalizedName)) return fail('CAB contains duplicate file names.');
    names.add(normalizedName);
    const kind = normalizedName.endsWith('.cab') ? 'cab' : normalizedName.endsWith('.psf') ? 'psf' : 'other';
    members.push({ ordinal, folder, folderOffset: offset, declaredBytes, kind });
    cursor = nul + 1;
  }
  return { profile: 'cab-directory-v1', cabinetBytes, trailingBytes: fileBytes - cabinetBytes, folders: folderDeclarations, members };
}

export function inspectCab(buffer: Buffer): CabInventory {
  const { files, expandedBytes, folders } = parseCab(buffer);
  return { files, expandedBytes, folders };
}

/** Validate CAB layout and compressed block bounds without decoding any opaque LZX folder. */
export function inspectCabLayout(buffer: Buffer): CabInventory & { folderCompressionCodes: number[] } {
  const { files, expandedBytes, folders, folderData } = parseCab(buffer, true);
  return { files, expandedBytes, folders, folderCompressionCodes: folderData.map(folder => folder.compression) };
}

function copyFolderRanges(buffer: Buffer, folder: CabFolder, ranges: ReadonlyArray<{ offset: number; output: Buffer }>): void {
  let dictionary = Buffer.alloc(0);
  let blockOffset = 0;
  for (const block of folder.blocks) {
    const compressed = buffer.subarray(block.start, block.start + block.bytes);
    let inflated: Buffer;
    if (folder.compression === 0) inflated = compressed;
    else {
      if (compressed.length < 2 || compressed[0] !== 0x43 || compressed[1] !== 0x4b) {
        throw new WinbinError('INTEGRITY_FAILURE', 'MSZIP block lacks its CK marker.');
      }
      try { inflated = inflateRawSync(compressed.subarray(2), { dictionary, maxOutputLength: block.expanded }); }
      catch { throw new WinbinError('INTEGRITY_FAILURE', 'MSZIP block decompression failed.'); }
    }
    if (inflated.length !== block.expanded) throw new WinbinError('INTEGRITY_FAILURE', 'CAB expanded block size mismatch.');
    const blockEnd = blockOffset + inflated.length;
    for (const { offset, output } of ranges) {
      const start = Math.max(offset, blockOffset);
      const end = Math.min(offset + output.length, blockEnd);
      if (end > start) inflated.copy(output, start - offset, start - blockOffset, end - blockOffset);
    }
    if (folder.compression === 1) dictionary = Buffer.concat([dictionary, inflated]).subarray(-32768);
    blockOffset = blockEnd;
  }
}

/** Extract exact inventory names in one parse and one inflation per selected folder; never writes or executes content. */
export function extractCabFiles(buffer: Buffer, names: readonly string[]): Map<string, Buffer> {
  if (!Array.isArray(names) || names.length < 1 || names.length > 64 || names.some(name => typeof name !== 'string' || name.length > 240)) {
    throw new WinbinError('INVALID_INPUT', 'Invalid CAB file selection.');
  }
  if (new Set(names).size !== names.length) throw new WinbinError('INVALID_INPUT', 'Duplicate CAB file selections are unsupported.');
  const cab = parseCab(buffer);
  const selected = new Map<string, Buffer>();
  const ranges = new Map<number, Array<{ offset: number; output: Buffer }>>();
  for (const name of names) {
    const index = cab.files.findIndex(file => file.name === name);
    if (index < 0) throw new WinbinError('NO_MATCH', 'Selected file is absent from the CAB.');
    const file = cab.files[index]!;
    const output = Buffer.alloc(file.size);
    selected.set(name, output);
    const range = { offset: cab.offsets[index]!, output };
    const folderRanges = ranges.get(file.folder);
    if (folderRanges) folderRanges.push(range);
    else ranges.set(file.folder, [range]);
  }
  for (const [folder, folderRanges] of ranges) copyFolderRanges(buffer, cab.folderData[folder]!, folderRanges);
  return selected;
}

/** Extract one exact inventory name into memory; never writes or executes content. */
export function extractCabFile(buffer: Buffer, name: string): Buffer {
  return extractCabFiles(buffer, [name]).get(name)!;
}
