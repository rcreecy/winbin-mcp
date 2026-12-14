import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { WinbinError } from './errors.js';

/** Reject explicit Windows network and device paths before any filesystem access. */
export function assertHistoricalDrivePath(path: string): void {
  if (process.platform === 'win32' && (/^[\\/]{2}/u.test(path) || !/^[a-z]:\\/iu.test(resolve(path)))) {
    throw new WinbinError('INVALID_INPUT', 'Offline historical verification requires a drive-qualified Windows file.');
  }
}


/** Interpret bytes whose identity has already been verified against a reviewed digest. */
export function parseReviewedEvidenceJson(bytes: Buffer): unknown {
  if (!isUtf8(bytes)) throw new WinbinError('INVALID_INPUT', 'Reviewed evidence is not valid UTF-8.');
  try { return JSON.parse(bytes.toString('utf8')) as unknown; }
  catch { throw new WinbinError('INVALID_INPUT', 'Reviewed evidence is not valid JSON.'); }
}

export function readRetainedEvidenceFile(path: string, size: number, digest: string, exact = false): Buffer {
  assertHistoricalDrivePath(path);
  let before, fd;
  try {
    before = lstatSync(path);
    if (!before.isFile() || before.nlink !== 1) throw new Error('Expected a regular retained input.');
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Retained evidence input is unavailable locally.');
    }
    throw error;
  }
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.dev !== before.dev || info.ino !== before.ino ||
        info.size < 1 || info.size > size || (exact && info.size !== size)) {
      throw new Error('Retained input identity or size is outside its bounds.');
    }
    const data = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const n = readSync(fd, data, offset, data.length - offset, offset);
      if (n === 0) break;
      offset += n;
    }
    const bytes = data.subarray(0, offset);
    if (offset !== info.size || createHash('sha256').update(bytes).digest('hex') !== digest) {
      throw new Error('Retained input does not match its reviewed digest.');
    }
    return bytes;
  } finally { closeSync(fd); }
}
