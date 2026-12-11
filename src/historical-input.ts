import { constants, closeSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { WinbinError } from './errors.js';
/** Caller validates managed ancestors. Never allocate from changing input size or follow a redirected leaf. */
export function readHistoricalPackage(path: string, size: number, sha256: string): Buffer {
  if (!Number.isSafeInteger(size) || size < 1 || size > 64 * 1024 * 1024 || !/^[a-f0-9]{64}$/.test(sha256)) throw new WinbinError('INVALID_INPUT', 'Invalid bounded historical package identity.');
  const before = lstatSync(path, { throwIfNoEntry: false });
  if (!before) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Verified historical package is unavailable locally.');
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size !== size) throw new WinbinError('INTEGRITY_FAILURE', 'Historical input is not the expected safe regular file.');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd);
    if (opened.ino !== before.ino || opened.dev !== before.dev || opened.size !== before.size) throw new WinbinError('INTEGRITY_FAILURE', 'Historical input changed.');
    const buffer = Buffer.alloc(size + 1); let length = 0;
    while (length < buffer.length) { const count = readSync(fd, buffer, length, buffer.length - length, null); if (count === 0) break; length += count; }
    const bytes = buffer.subarray(0, length), after = fstatSync(fd), current = lstatSync(path);
    if (after.size !== size || length !== size || current.ino !== before.ino || current.dev !== before.dev || current.isSymbolicLink() ||
        createHash('sha256').update(bytes).digest('hex') !== sha256) throw new WinbinError('INTEGRITY_FAILURE', 'Historical input changed or differs from its expected raw digest.');
    return bytes;
  } finally { closeSync(fd); }
}
