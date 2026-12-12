import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';
import { safeRoot } from '../src/acquisition.js';
import { requireHistoricalReservation, reserveHistoricalAcquisition } from '../src/historical-acquisition-budget.js';
import { WinbinError } from '../src/errors.js';
import { planHistoricalAcquisition } from '../src/historical-acquisition-policy.js';
import { historicalCustodyPart } from '../src/historical-streaming-custody.js';
import { verifyHistoricalFile } from '../src/historical-streaming-identity.js';
import { historicalWorkspaceLockName } from '../src/historical-workspace-lock.js';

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

async function assertCustodyQuiescent(root: string): Promise<void> {
  for (const name of [historicalWorkspaceLockName, historicalCustodyPart]) {
    const entry = await lstat(join(root, name)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (entry) throw new WinbinError('INTEGRITY_FAILURE', 'Historical custody has an active or interrupted attempt.');
  }
}

const [mode, policy, batch, workspace, custody, ...extra] = process.argv.slice(2);
try {
  const reservation = mode === '--reserve-offline';
  const resume = mode === '--resume-offline';
  if ((mode !== '--offline' && !reservation && !resume) || !policy || !batch ||
      Boolean(workspace) !== (reservation || resume) || Boolean(custody) !== resume || extra.length) {
    throw new WinbinError('INVALID_INPUT', 'Usage: plan-historical-acquisition --offline <policy.json> <batch.json> | --reserve-offline <policy.json> <batch.json> <workspace> | --resume-offline <policy.json> <batch.json> <workspace> <custody>');
  }
  const active = process.env.WINBIN_HISTORICAL_ACTIVE_POLICY_SHA256 ?? null;
  if (!active) throw new WinbinError('OFFLINE', 'No active authorization for historical acquisition planning.');
  const [policyBytes, batchBytes] = await Promise.all([readPlanInput(policy), readPlanInput(batch)]);
  const plan = planHistoricalAcquisition(policyBytes, active, batchBytes, new Date().toISOString());
  if (resume) {
    await requireHistoricalReservation(workspace!, plan);
    if (!(await lstat(custody!)).isDirectory()) {
      throw new WinbinError('INVALID_INPUT', 'Historical custody path must be an existing directory.');
    }
    const root = await safeRoot(custody!);
    await assertCustodyQuiescent(root);
    const items = plan.items.map(({ expectedSha256: sha256, size: bytes }) => {
      const path = join(root, `${sha256}.bin`);
      try {
        verifyHistoricalFile(path, { bytes, sha256 }, []);
        return { sha256, bytes, state: 'verified' };
      } catch (error) {
        if (error instanceof WinbinError && error.code === 'SNAPSHOT_UNAVAILABLE') return { sha256, bytes, state: 'pending' };
        throw error;
      }
    });
    await assertCustodyQuiescent(root);
    console.log(JSON.stringify({ schemaVersion: 1, mode: 'resume-offline', policySha256: plan.policySha256,
      planSha256: plan.planSha256, items }));
  } else {
    console.log(JSON.stringify(reservation ? await reserveHistoricalAcquisition(workspace!, plan) : plan));
  }
} catch (error) {
  const failure = error instanceof WinbinError ? error : new WinbinError('INVALID_INPUT', 'Unable to read acquisition planner inputs.');
  console.error(JSON.stringify({ code: failure.code, message: failure.message }));
  process.exitCode = 1;
}
