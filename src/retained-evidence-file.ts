import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { WinbinError } from './errors.js';

export function readRetainedEvidenceFile(path: string, size: number, digest: string, exact = false): Buffer {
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
