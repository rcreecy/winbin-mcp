import { lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { safeRoot } from '../src/acquisition.js';
import { WinbinError } from '../src/errors.js';
import { HistoricalLedger } from '../src/historical-ledger.js';
import { acquireHistoricalWorkspaceLock, historicalWorkspaceLockName } from '../src/historical-workspace-lock.js';

try {
  const [mode, workspace, id, input] = process.argv.slice(2);
  const validId = id !== undefined && z.string().uuid().safeParse(id).success;
  const inspecting = mode === '--inspect' && (id === undefined || validId) && process.argv.length <= 5;
  const interrupting = mode === '--interrupt-stopped' && validId && input !== undefined &&
    /^[a-f0-9]{64}$/.test(input) && process.argv.length === 6;
  if (!workspace || (!inspecting && !interrupting)) {
    throw new WinbinError('INVALID_INPUT', 'Usage: b0-recover --inspect <workspace> [attempt-id] or --interrupt-stopped <workspace> <attempt-id> <input-sha256>.');
  }
  const absolute = resolve(workspace);
  if ((process.platform === 'win32' && absolute.startsWith('\\\\')) ||
      !lstatSync(absolute, { throwIfNoEntry: false })?.isDirectory()) {
    throw new WinbinError('INVALID_INPUT', 'B0 recovery requires an existing local workspace.');
  }
  const root = await safeRoot(absolute);
  const path = join(root, 'construction.sqlite');
  if (inspecting) {
    const ledger = new HistoricalLedger(path, { readOnly: true });
    try {
      const workspaceLocked = Boolean(lstatSync(join(root, historicalWorkspaceLockName), { throwIfNoEntry: false }));
      console.log(JSON.stringify({ schemaVersion: 1, workspaceLocked, attempt: ledger.attempt(id) }));
    } finally { ledger.close(); }
  } else {
    const release = await acquireHistoricalWorkspaceLock(root);
    let recovered: ReturnType<HistoricalLedger['attempt']>;
    try {
      const previous = new HistoricalLedger(path, { readOnly: true });
      try {
        const attempt = previous.attempt(id);
        if (attempt?.status !== 'running' || attempt.inputSha256 !== input) {
          throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'The supplied ID and input digest do not identify a running reservation.');
        }
      } finally { previous.close(); }
      const ledger = new HistoricalLedger(path);
      try {
        ledger.interrupt(id!, input);
        recovered = ledger.attempt(id);
      } finally { ledger.close(); }
    } finally { await release(); }
    console.log(JSON.stringify({ schemaVersion: 1, attempt: recovered }));
  }
} catch (error) {
  const failure = error instanceof WinbinError ? error : new WinbinError('INTERNAL', 'B0 reservation recovery failed.');
  console.error(JSON.stringify(failure.toJSON()));
  process.exitCode = 1;
}
