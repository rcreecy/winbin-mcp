import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openCore } from '../src/core.js';
import { maintain } from '../src/maintenance.js';
import { WinbinError } from '../src/errors.js';

if (process.argv.slice(2).join(' ') !== '--live') {
  console.error('Opt-in required: npm run maintain -- --live (one fixed package, no historical backfill)');
  process.exitCode = 2;
} else {
  try {
    const root = resolve('.local/m1');
    const result = await maintain(root, async () => {
      // A fixed experiment performs the bounded download and digest check; no caller command is accepted.
      try {
        await promisify(execFile)(process.execPath, [fileURLToPath(new URL('./m1.js', import.meta.url)), '--live'], {
          timeout: 110_000, maxBuffer: 32768, windowsHide: true, env: { ...process.env, NODE_OPTIONS: '' },
        });
      } catch (error) {
        const failure = error as { killed?: boolean; code?: string };
        if (failure.killed || failure.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
          throw new WinbinError('RESOURCE_LIMIT', 'Bounded maintenance worker exceeded limits');
        }
        throw new WinbinError('INTERNAL', 'Fixed-package preparation failed; inspect local evidence before retrying');
      }
      const core = await openCore(root);
      try { return { snapshotId: (await core.seed()).snapshotId }; }
      finally { core.index.close(); }
    });
    const current = await openCore(root);
    try {
      if (current.index.status().snapshotId !== result.snapshotId) {
        throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Ledger result is not installed; inspect local state before retrying');
      }
    } finally { current.index.close(); }
    console.log(JSON.stringify(result));
  } catch (error) {
    const safe = error instanceof WinbinError ? error : new WinbinError('INTERNAL', 'Bounded maintenance failed');
    console.error(JSON.stringify(safe.toJSON()));
    process.exitCode = 1;
  }
}
