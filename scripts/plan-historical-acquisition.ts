import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { reserveHistoricalAcquisition } from '../src/historical-acquisition-budget.js';
import { WinbinError } from '../src/errors.js';
import { planHistoricalAcquisition } from '../src/historical-acquisition-policy.js';

async function readPlanInput(path: string): Promise<Buffer> {
  const entry = await lstat(path);
  if (!entry.isFile()) throw new WinbinError('INVALID_INPUT', 'Acquisition planner inputs must be regular files.');
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
  try {
    const cap = 256 * 1024;
    const before = await file.stat();
    if (!before.isFile() || before.dev !== entry.dev || before.ino !== entry.ino || before.size > cap) {
      throw new WinbinError('INVALID_INPUT', 'Acquisition planner input is unsafe or oversized.');
    }
    const data = Buffer.alloc(before.size + 1);
    let size = 0;
    while (size < data.length) {
      const { bytesRead } = await file.read(data, size, data.length - size, size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    const after = await file.stat();
    if (size !== before.size || after.size !== before.size || after.ctimeMs !== before.ctimeMs ||
        after.mtimeMs !== before.mtimeMs) throw new WinbinError('INTEGRITY_FAILURE', 'Acquisition planner input changed while reading.');
    return data.subarray(0, size);
  } finally { await file.close(); }
}

const [mode, policy, batch, workspace, ...extra] = process.argv.slice(2);
try {
  const reservation = mode === '--reserve-offline';
  if ((mode !== '--offline' && !reservation) || !policy || !batch || Boolean(workspace) !== reservation || extra.length) {
    throw new WinbinError('INVALID_INPUT', 'Usage: plan-historical-acquisition --offline <policy.json> <batch.json> | --reserve-offline <policy.json> <batch.json> <workspace>');
  }
  const active = process.env.WINBIN_HISTORICAL_ACTIVE_POLICY_SHA256 ?? null;
  if (!active) throw new WinbinError('OFFLINE', 'No active authorization for historical acquisition planning.');
  const [policyBytes, batchBytes] = await Promise.all([readPlanInput(policy), readPlanInput(batch)]);
  const plan = planHistoricalAcquisition(policyBytes, active, batchBytes, new Date().toISOString());
  console.log(JSON.stringify(reservation ? await reserveHistoricalAcquisition(workspace!, plan) : plan));
} catch (error) {
  const failure = error instanceof WinbinError ? error : new WinbinError('INVALID_INPUT', 'Unable to read acquisition planner inputs.');
  console.error(JSON.stringify({ code: failure.code, message: failure.message }));
  process.exitCode = 1;
}
