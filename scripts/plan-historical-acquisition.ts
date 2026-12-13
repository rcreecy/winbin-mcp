import { createHash } from 'node:crypto';
import { constants, lstatSync } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';
import { safeRoot } from '../src/acquisition.js';
import { requireHistoricalReservation, reserveHistoricalAcquisition } from '../src/historical-acquisition-budget.js';
import { WinbinError } from '../src/errors.js';
import { planHistoricalAcquisition } from '../src/historical-acquisition-policy.js';
import { historicalCustodyPart, stageHistoricalPayload } from '../src/historical-streaming-custody.js';
import { readExactCatalogMsu } from '../src/historical-msu-transfer.js';
import { verifyHistoricalFile } from '../src/historical-streaming-identity.js';
import { historicalWorkspaceLockName } from '../src/historical-workspace-lock.js';

type AcquisitionPlan = ReturnType<typeof planHistoricalAcquisition>;
const kb5041585AttemptName = 'kb5041585-transfer-attempt.json';

function isKb5041585Input(item: AcquisitionPlan['items'][number]): boolean {
  return item.source === 'microsoft-update-catalog' && item.format === 'msu' && item.product === 'Windows 11' &&
    item.branch === '23H2' && item.architecture === 'x64' && item.updateId === '303d0d14-506a-4edb-8462-71ef4eb747ca' &&
    item.size === 768_099_976 && item.expectedSha256 === '98468e49abc8be5413e304f08a21e26558d7dd5ecf56a3863f874dce62bca1a3';
}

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

async function transferKb5041585(plan: AcquisitionPlan, batchBytes: Buffer,
  workspace: string, custody: string) {
  const item = plan.items[0];
  if (plan.items.length !== 1 || plan.attemptsPerFile !== 1 || !item || !isKb5041585Input(item) ||
      item.locatorSha256 !== 'e3097721d6771c75b935d022d494127bd4ce08d3de1ac815016c505d220848c8') {
    throw new WinbinError('OFFLINE', 'The transfer requires the one exact reviewed KB5041585 plan.');
  }
  for (const path of [workspace, custody]) {
    if (!(await lstat(path)).isDirectory()) throw new WinbinError('INVALID_INPUT', 'Transfer roots must be existing directories.');
  }
  const reservationRoot = await safeRoot(workspace);
  const custodyRoot = await safeRoot(custody);
  const grantSha256 = createHash('sha256').update(JSON.stringify({
    mode: 'transfer-kb5041585', planSha256: plan.planSha256, reservationRoot, custodyRoot,
  })).digest('hex');
  if (process.env.WINBIN_HISTORICAL_ACTIVE_TRANSFER_SHA256 !== grantSha256) {
    throw new WinbinError('OFFLINE', 'No active operator grant for this transfer and its private roots.');
  }
  await requireHistoricalReservation(reservationRoot, plan);
  const { privateLocator } = (JSON.parse(batchBytes.toString('utf8')) as {
    items: [{ privateLocator: string }];
  }).items[0]; // The same single-item bytes were validated by the planner.
  const identity = { bytes: item.size, sha256: item.expectedSha256 };
  const staged = await stageHistoricalPayload(custodyRoot, identity, async function* () {
    if (plan.expiresAt !== null && Date.now() + item.attemptTimeoutMs > Date.parse(plan.expiresAt)) {
      throw new WinbinError('OFFLINE', 'The transfer cannot finish within the active policy window.');
    }
    const attempt = await open(join(reservationRoot, kb5041585AttemptName), 'wx', 0o600).catch(() => {
      throw new WinbinError('OFFLINE', 'The exact attempt is spent or its private receipt cannot be created.');
    });
    try {
      await attempt.writeFile(JSON.stringify({ schemaVersion: 1, policySha256: plan.policySha256,
        planSha256: plan.planSha256, grantSha256, locatorSha256: item.locatorSha256, ...identity,
        deadlineMs: item.attemptTimeoutMs, attempt: 1, armedAt: new Date().toISOString() }) + '\n');
      await attempt.sync();
    } finally {
      await attempt.close();
    }
    yield* readExactCatalogMsu(privateLocator, item.size, item.attemptTimeoutMs);
  });
  return { schemaVersion: 1, mode: 'transfer-kb5041585', policySha256: plan.policySha256, planSha256: plan.planSha256,
    requests: staged.reused ? 0 : 1, ...staged };
}

const [mode, policy, batch, workspace, custody, ...extra] = process.argv.slice(2);
try {
  const reservation = mode === '--reserve-offline';
  const resume = mode === '--resume-offline';
  const transfer = mode === '--transfer-kb5041585';
  if ((mode !== '--offline' && !reservation && !resume && !transfer) || !policy || !batch ||
      Boolean(workspace) !== (reservation || resume || transfer) || Boolean(custody) !== (resume || transfer) || extra.length) {
    throw new WinbinError('INVALID_INPUT', 'Usage: plan-historical-acquisition --offline <policy.json> <batch.json> | --reserve-offline <policy.json> <batch.json> <workspace> | --resume-offline <policy.json> <batch.json> <workspace> <custody> | --transfer-kb5041585 <policy.json> <batch.json> <workspace> <custody>');
  }
  const active = process.env.WINBIN_HISTORICAL_ACTIVE_POLICY_SHA256 ?? null;
  if (!active) throw new WinbinError('OFFLINE', 'No active authorization for historical acquisition planning.');
  const [policyBytes, batchBytes] = await Promise.all([readPlanInput(policy), readPlanInput(batch)]);
  const plan = planHistoricalAcquisition(policyBytes, active, batchBytes, new Date().toISOString());
  if (transfer) {
    console.log(JSON.stringify(await transferKb5041585(plan, batchBytes, workspace!, custody!)));
  } else if (resume) {
    const reservationRoot = await requireHistoricalReservation(workspace!, plan);
    if (!(await lstat(custody!)).isDirectory()) {
      throw new WinbinError('INVALID_INPUT', 'Historical custody path must be an existing directory.');
    }
    const root = await safeRoot(custody!);
    await assertCustodyQuiescent(root);
    const items = plan.items.map(item => {
      const { expectedSha256: sha256, size: bytes } = item;
      const path = join(root, `${sha256}.bin`);
      try {
        verifyHistoricalFile(path, { bytes, sha256 }, []);
        return { sha256, bytes, state: 'verified' };
      } catch (error) {
        if (!(error instanceof WinbinError && error.code === 'SNAPSHOT_UNAVAILABLE')) throw error;
        // The exclusive marker spends the attempt even when receipt serialization was interrupted.
        const spent = isKb5041585Input(item) &&
          lstatSync(join(reservationRoot, kb5041585AttemptName), { throwIfNoEntry: false }) !== undefined;
        return { sha256, bytes, state: spent ? 'spent' : 'pending' };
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
