import { execFile } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { appendFile, mkdtemp, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { decodeCheckpoint, encodeCheckpoint, initialCheckpoint } from '../src/checkpoint.js';
import type { Checkpoint, CheckpointOutcome } from '../src/checkpoint.js';
import { claimHosted, finalizeHosted, readExactCompletedCheckpoint, restoreHosted } from '../src/hosted-maintenance.js';
import { githubControlRequest, HostedStore } from '../src/hosted-store.js';
import { openCore } from '../src/core.js';
import { safeRoot } from '../src/acquisition.js';
import { sampleWorkspace } from '../src/resource-sample.js';
import { WinbinError } from '../src/errors.js';

const phase = process.argv[2];
const allowed = ['claim', 'worker', 'finalize', 'restore-only'];
const utc = () => new Date().toISOString();
const errorResult = (error: unknown) => error instanceof WinbinError ? error : new WinbinError('INTERNAL', 'Hosted operation failed');

async function outputs(values: Record<string, string>) {
  const path = process.env.GITHUB_OUTPUT;
  if (!path || path.length > 4096 || Object.values(values).some(value => /[\r\n]/.test(value) || Buffer.byteLength(value) > 16384)) {
    throw new WinbinError('INVALID_INPUT', 'Invalid bounded workflow output');
  }
  await appendFile(path, Object.entries(values).map(([key, value]) => `${key}=${value}\n`).join(''));
}

function suppliedCheckpoint(): Checkpoint {
  const text = process.env.CLAIM_CHECKPOINT;
  if (!text || Buffer.byteLength(text) > 16383) throw new WinbinError('INVALID_INPUT', 'Missing bounded processing checkpoint');
  return decodeCheckpoint(Buffer.from(text + '\n'));
}

async function worker(checkpoint: Checkpoint) {
  const root = await safeRoot(resolve('.local/m1'));
  const started = performance.now();
  let child: ChildProcess | undefined;
  let monitoringFailure: WinbinError | undefined;
  let sampling = false;
  let pending = Promise.resolve();
  let samples = 0;
  let maxBytes = 0;
  let maxFiles = 0;
  const sample = async () => {
    const observed = await sampleWorkspace(root);
    samples++;
    maxBytes = Math.max(maxBytes, observed.bytes);
    maxFiles = Math.max(maxFiles, observed.files);
  };
  await sample();
  const timer = setInterval(() => {
    if (sampling || monitoringFailure) return;
    sampling = true;
    pending = sample().catch(error => { monitoringFailure = errorResult(error); child?.kill(); })
      .finally(() => { sampling = false; });
  }, 50);
  let outcome: CheckpointOutcome;
  let parserMaxRssKiB: number | null = null;
  let packageDownloadBytes = 0;
  let snapshotId: string;
  const processingSkipped = checkpoint.processing.state === 'processed_partial';
  try {
    if (processingSkipped) {
      snapshotId = (await restoreHosted(checkpoint, root)).snapshotId;
      outcome = { state: 'processed_partial', observation: checkpoint.observation! };
    } else {
      // Read-only job: no write credential is passed to the bounded acquisition subprocess.
      const environment: NodeJS.ProcessEnv = { NODE_OPTIONS: '' };
      for (const name of ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP']) {
        if (process.env[name]) environment[name] = process.env[name];
      }
      const operation = promisify(execFile)(process.execPath,
        [fileURLToPath(new URL('./m1.js', import.meta.url)), '--live'], {
          timeout: 110_000, maxBuffer: 32768, windowsHide: true, env: environment,
        });
      child = operation.child;
      try { await operation; }
      catch (error) {
        if (monitoringFailure) throw monitoringFailure;
        const failure = error as { killed?: boolean; code?: string };
        throw new WinbinError(failure.killed || failure.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'RESOURCE_LIMIT' : 'INTERNAL',
          'Bounded fixed-package processing failed');
      } finally { child = undefined; }
      if (monitoringFailure) throw monitoringFailure;
      const core = await openCore(root);
      try {
        snapshotId = (await core.seed()).snapshotId;
        const evidence = core.index.resolve({ filename: 'compatctrl.dll' }).candidate.observations[0]!;
        // Only ingestion fields cross the worker/reducer boundary; no paths or arbitrary report data.
        const { sourceId, recordId, packageSha256, updateId, kb, filename, content, classification } = evidence;
        outcome = { state: 'processed_partial', observation: { sourceId, recordId, packageSha256, updateId, kb, filename, content, classification } };
      } finally { core.index.close(); }
      const reportPath = join(root, 'report.json');
      if ((await stat(reportPath)).size > 32768) throw new WinbinError('RESOURCE_LIMIT', 'Worker report exceeds bound');
      const report = JSON.parse(await readFile(reportPath, 'utf8'));
      parserMaxRssKiB = report.metadata?.parserMaxRssKiB;
      if (typeof parserMaxRssKiB !== 'number' || !Number.isFinite(parserMaxRssKiB) || parserMaxRssKiB < 0 || parserMaxRssKiB > 1e9) {
        throw new WinbinError('INTEGRITY_FAILURE', 'Invalid parser resource observation');
      }
      packageDownloadBytes = report.packageCacheHit ? 0 : 9333093;
    }
  } finally { clearInterval(timer); await pending; }
  await sample();
  if (monitoringFailure) throw monitoringFailure;
  const benchmark = { processingSkipped, snapshotId, elapsedMs: Math.round(performance.now() - started),
    packageDownloadBytes, samples, samplingIntervalMs: 50, maxSampledLogicalFileBytes: maxBytes, maxSampledFiles: maxFiles,
    parentMaxRssKiB: process.resourceUsage().maxRSS, parserMaxRssKiB,
    limits: { workspaceLogicalBytes: 32 * 1024 * 1024, workspaceFiles: 128, directories: 32, depth: 4, workerDeadlineMs: 110000 },
    measurementScope: 'Controlled workspace logical file sizes sampled at intervals; not physical peak disk or OS quotas. RSS is per process.' };
  await outputs({ outcome: JSON.stringify(outcome), benchmark: JSON.stringify(benchmark) });
  console.log(JSON.stringify({ phase: 'worker', state: outcome.state, benchmark }));
}

try {
  if (process.argv.length !== 4 || process.argv[3] !== '--live' || !allowed.includes(phase ?? '') ||
      process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
      process.env.GITHUB_REPOSITORY !== 'rcreecy/winbin-mcp' || process.env.GITHUB_REF !== 'refs/heads/main') {
    throw new WinbinError('INVALID_INPUT', 'Explicit live opt-in and trusted main workflow context required');
  }
  const owner = { runId: process.env.GITHUB_RUN_ID ?? '', attempt: Number(process.env.GITHUB_RUN_ATTEMPT) };
  if (!/^[1-9][0-9]{0,19}$/.test(owner.runId)) throw new WinbinError('INVALID_INPUT', 'Invalid workflow owner');
  const context = { sourceRevision: process.env.GITHUB_SHA ?? '', owner };
  initialCheckpoint(context.sourceRevision, owner);
  if (phase === 'restore-only') {
    if (process.env.GH_TOKEN || context.sourceRevision !== process.env.EXPECTED_SOURCE) {
      throw new WinbinError('INVALID_INPUT', 'Restore-only requires the exact reviewed workflow revision and no control credential');
    }
    const store = new HostedStore((method, path) => {
      if (method !== 'GET') throw new WinbinError('INVALID_INPUT', 'Restore-only control reads require GET');
      return githubControlRequest('GET', path);
    });
    const digest = process.env.EXPECTED_CHECKPOINT_DIGEST ?? '';
    const stored = await readExactCompletedCheckpoint(store, process.env.EXPECTED_CHECKPOINT_HEAD ?? '', digest);
    const parent = await safeRoot(resolve('.local'));
    const root = await mkdtemp(join(parent, 'hosted-restore-'));
    const restored = await restoreHosted(stored.checkpoint, root);
    console.log(JSON.stringify({ phase, sourceRevision: context.sourceRevision, head: stored.commit,
      checkpointDigest: digest, checkpointSourceRevision: stored.checkpoint.sourceRevision,
      generation: stored.checkpoint.generation, ...restored, processingSkipped: true, packageDownloadBytes: 0 }));
  } else if (phase === 'worker') {
    if (process.env.GH_TOKEN) throw new WinbinError('INVALID_INPUT', 'Worker must not receive a write credential');
    const checkpoint = suppliedCheckpoint();
    if (checkpoint.processing.state !== 'processed_partial' && (checkpoint.processing.state !== 'processing' ||
        checkpoint.owner.runId !== owner.runId || checkpoint.owner.attempt !== owner.attempt || checkpoint.sourceRevision !== context.sourceRevision)) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Worker does not own this processing claim');
    }
    try { await worker(checkpoint); }
    catch (error) {
      const safe = errorResult(error);
      await outputs({ outcome: JSON.stringify({ state: 'failed', errorCode: safe.code }) });
      throw safe;
    }
  } else {
    if (!process.env.GH_TOKEN) throw new WinbinError('INVALID_INPUT', 'Trusted control job credential is required');
    const store = new HostedStore();
    if (phase === 'claim') {
      const result = await claimHosted(store, context, utc());
      await outputs({ head: result.stored.commit, reused: String(result.reused),
        checkpoint: encodeCheckpoint(result.stored.checkpoint).toString('utf8').trimEnd() });
      console.log(JSON.stringify({ phase, head: result.stored.commit, reused: result.reused,
        generation: result.stored.checkpoint.generation, processing: result.stored.checkpoint.processing }));
    } else {
      const head = process.env.CLAIM_HEAD;
      if (!head || !/^[a-f0-9]{40}$/.test(head)) throw new WinbinError('INVALID_INPUT', 'Invalid durable claim head');
      const result = await finalizeHosted(store, context, { commit: head, checkpoint: suppliedCheckpoint() },
        process.env.WORKER_STATUS ?? 'failure', process.env.WORKER_OUTCOME ?? '', utc());
      console.log(JSON.stringify({ phase, head: result.commit, generation: result.checkpoint.generation, processing: result.checkpoint.processing }));
      if (result.checkpoint.processing.state === 'failed') process.exitCode = 1;
    }
  }
} catch (error) {
  console.error(JSON.stringify(errorResult(error).toJSON()));
  process.exitCode = 1;
}
