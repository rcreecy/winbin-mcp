import { createHash } from 'node:crypto';
import { link, lstat, open, statfs, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { safeRoot } from './acquisition.js';
import { WinbinError } from './errors.js';
import { verifyHistoricalFile } from './historical-streaming-identity.js';
import { acquireHistoricalWorkspaceLock } from './historical-workspace-lock.js';

const maximumFileBytes = 2 * 1024 ** 3;
const maximumChunkBytes = 1024 ** 2;
const minimumDiskReserveBytes = 64n * 1024n ** 2n;
export const historicalCustodyPart = '.historical-payload.part';

type PayloadSource = Iterable<Uint8Array> | AsyncIterable<Uint8Array>;

/**
 * Receive an operator-supplied byte stream into a trusted, private, exclusively owned custody root.
 * The caller owns all policy and network authorization. No archive interpretation occurs here.
 */
export async function stageHistoricalPayload(workspace: string, expected: { bytes: number; sha256: string },
  source: () => PayloadSource) {
  const { bytes, sha256 } = expected;
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > maximumFileBytes || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new WinbinError('INVALID_INPUT', 'Historical custody requires a bounded raw file identity.');
  }
  const root = await safeRoot(workspace);
  const unlock = await acquireHistoricalWorkspaceLock(root);
  try {
    const identity = { bytes, sha256 };
    const staging = join(root, historicalCustodyPart);
    const unfinished = await lstat(staging).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (unfinished) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Historical custody has unfinished staging; inspect retained state before recovery.');
    }
    const committed = join(root, `${sha256}.bin`);
    const previous = await lstat(committed).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (previous) {
      verifyHistoricalFile(committed, identity, []);
      return { ...identity, reused: true, receivedBytes: 0 };
    }
    const disk = await statfs(root, { bigint: true });
    if (disk.bavail * disk.bsize < BigInt(bytes) + minimumDiskReserveBytes) {
      throw new WinbinError('RESOURCE_LIMIT', 'Insufficient free space for historical custody.');
    }
    const handle = await open(staging, 'wx', 0o600);
    try {
      let receivedBytes = 0;
      const digest = createHash('sha256');
      try {
        for await (const chunk of source()) {
          if (!(chunk instanceof Uint8Array) || chunk.byteLength === 0 || chunk.byteLength > maximumChunkBytes ||
              chunk.byteLength > bytes - receivedBytes) {
            throw new WinbinError('RESOURCE_LIMIT', 'Historical input exceeds its stream envelope.');
          }
          digest.update(chunk);
          let offset = 0;
          while (offset < chunk.byteLength) {
            const { bytesWritten } = await handle.write(chunk, offset, chunk.byteLength - offset, receivedBytes + offset);
            if (!bytesWritten) throw new WinbinError('INTEGRITY_FAILURE', 'Historical staging write was incomplete.');
            offset += bytesWritten;
          }
          receivedBytes += chunk.byteLength;
        }
        if (receivedBytes !== bytes || digest.digest('hex') !== sha256) {
          throw new WinbinError('INTEGRITY_FAILURE', 'Historical received file differs from its expected identity.');
        }
        await handle.sync();
      } finally { await handle.close(); }
      verifyHistoricalFile(staging, identity, []);
      await link(staging, committed);
      return { ...identity, reused: false, receivedBytes };
    } finally { await unlink(staging); }
  } finally { await unlock(); }
}
