import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { resolve } from 'node:path';
import { WinbinError } from './errors.js';
import { cabDirectoryPrefixBytes, inspectCabDirectory, measureCabMember } from './cab.js';

const maxFileBytes = 2 * 1024 ** 3;
const readBufferBytes = 1024 ** 2;
const sha256Pattern = /^[a-f0-9]{64}$/;

interface FileIdentity { bytes: number; sha256: string }
interface FileRangeIdentity extends FileIdentity { offset: number }

function validIdentity(identity: FileIdentity): boolean {
  return Number.isSafeInteger(identity.bytes) && identity.bytes > 0 && sha256Pattern.test(identity.sha256);
}

function sameFile(expected: BigIntStats, current: BigIntStats): boolean {
  return current.isFile() && current.nlink === 1n && current.ino !== 0n && current.ino === expected.ino &&
    current.dev === expected.dev && current.size === expected.size && current.mtimeNs === expected.mtimeNs &&
    current.ctimeNs === expected.ctimeNs;
}

function integrity(): never {
  throw new WinbinError('INTEGRITY_FAILURE', 'Retained historical file identity or reviewed range differs.');
}

/** Hash retained data; the caller supplies the independent expected outer and range digests. */
export function verifyHistoricalFile(path: string, expected: FileIdentity, ranges: readonly FileRangeIdentity[]) {
  return verifyFile(path, expected, ranges).identity;
}

/** Return directory declarations only, from the same bytes used to verify the expected parent digest. */
export function verifyHistoricalCabDirectory(path: string, expected: FileIdentity) {
  const { identity, projection } = verifyFile(path, expected, [], prefix => inspectCabDirectory(prefix, expected.bytes));
  return { ...identity, inventory: projection };
}

/** Measure one selected member of an independently verified parent without writing its bytes. */
export function verifyHistoricalCabMember(path: string, expected: FileIdentity, ordinal: number) {
  const { identity, projection } = verifyFile(path, expected, [], (prefix, read) => measureCabMember(prefix, expected.bytes, ordinal, read));
  return { ...identity, member: projection };
}

function verifyFile<T>(path: string, expected: FileIdentity, ranges: readonly FileRangeIdentity[],
  project?: (prefix: Buffer, read: (offset: number, length: number) => Buffer) => T) {
  if (!validIdentity(expected) || expected.bytes > maxFileBytes || ranges.length > 16) {
    throw new WinbinError('INVALID_INPUT', 'Historical file identity is outside the supported envelope.');
  }
  let end = 0;
  for (const range of ranges) {
    if (!validIdentity(range) || !Number.isSafeInteger(range.offset) || range.offset < end ||
        range.offset > expected.bytes - range.bytes) {
      throw new WinbinError('INVALID_INPUT', 'Historical file ranges must be ordered, disjoint and inside the file.');
    }
    end = range.offset + range.bytes;
  }
  if (process.platform === 'win32' && (/^[\\/]{2}/u.test(path) || !/^[a-z]:\\/iu.test(resolve(path)))) {
    throw new WinbinError('INVALID_INPUT', 'Offline historical verification requires a drive-qualified Windows file.');
  }
  const before = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!before) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Retained historical file is unavailable.');
  if (!before.isFile() || before.nlink !== 1n || before.ino === 0n || before.size !== BigInt(expected.bytes)) return integrity();
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (!sameFile(before, fstatSync(fd, { bigint: true }))) return integrity();
    const buffer = Buffer.alloc(readBufferBytes);
    const prefix = Buffer.alloc(project ? Math.min(cabDirectoryPrefixBytes, expected.bytes) : 0);
    const outer = createHash('sha256');
    const reviewed = ranges.map(range => ({ range, hash: createHash('sha256') }));
    let position = 0;
    let next = 0;
    while (position < expected.bytes) {
      const length = readSync(fd, buffer, 0, Math.min(buffer.length, expected.bytes - position), position);
      if (!length) return integrity();
      outer.update(buffer.subarray(0, length));
      const chunkEnd = position + length;
      if (position < prefix.length) buffer.copy(prefix, position, 0, Math.min(length, prefix.length - position));
      while (next < reviewed.length) {
        const { range, hash } = reviewed[next]!;
        if (range.offset >= chunkEnd) break;
        const rangeEnd = range.offset + range.bytes;
        hash.update(buffer.subarray(Math.max(position, range.offset) - position, Math.min(chunkEnd, rangeEnd) - position));
        if (rangeEnd > chunkEnd) break;
        next++;
      }
      position = chunkEnd;
    }
    if (!sameFile(before, fstatSync(fd, { bigint: true })) || !sameFile(before, lstatSync(path, { bigint: true })) ||
        outer.digest('hex') !== expected.sha256 || reviewed.some(({ range, hash }) => hash.digest('hex') !== range.sha256)) {
      return integrity();
    }
    const projection = project?.(prefix, (offset, length) => {
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 ||
          length > buffer.length || offset > expected.bytes - length) return integrity();
      const bytes = Buffer.alloc(length);
      let position = 0;
      while (position < length) {
        const read = readSync(fd, bytes, position, length - position, offset + position);
        if (!read) return integrity();
        position += read;
      }
      return bytes;
    });
    if (project && (!sameFile(before, fstatSync(fd, { bigint: true })) ||
        !sameFile(before, lstatSync(path, { bigint: true })))) return integrity();
    const identity = { bytes: expected.bytes, sha256: expected.sha256,
      ranges: ranges.map(({ offset, bytes, sha256 }) => ({ offset, bytes, sha256 })), readBufferBytes };
    return { identity, projection };
  } finally { closeSync(fd); }
}
