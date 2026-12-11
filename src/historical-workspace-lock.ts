import { lstat, open, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { WinbinError } from './errors.js';

export const historicalWorkspaceLockName = '.b0.lock';

export async function acquireHistoricalWorkspaceLock(root: string): Promise<() => Promise<void>> {
  const path = join(root, historicalWorkspaceLockName);
  const handle = await open(path, 'wx', 0o600).catch(() => {
    throw new WinbinError('RESOURCE_LIMIT', 'B0 workspace is locked or unavailable; inspect retained state before recovery.');
  });
  const identity = await handle.stat({ bigint: true }).catch(async error => {
    await handle.close();
    throw error;
  });
  return async () => {
    await handle.close();
    const present = await lstat(path, { bigint: true });
    if (!present.isFile() || present.isSymbolicLink() || present.nlink !== 1n ||
        present.ino !== identity.ino || present.dev !== identity.dev) {
      throw new WinbinError('INTEGRITY_FAILURE', 'B0 lock changed; retained for inspection.');
    }
    await unlink(path);
  };
}
