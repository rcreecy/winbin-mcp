import { execFile, execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectFixtureProfiles } from './fixture-benchmark-profiles.js';
import { runSyntheticJobReceiptProof } from './fixture-job-receipt.js';

// Lane-local collector: no historical report conversion, package input or arbitrary worker.
export const FIXTURE_CAPS = Object.freeze({ inputBytes: 65_536, iterations: 256, wallMs: 10_000,
  cpuMicros: 5_000_000, sampledRssBytes: 1_073_741_824, scratchBytes: 65_568 });
export const FIXTURE_DEFAULTS = Object.freeze({ inputBytes: 4096, iterations: 16, wallMs: 10_000,
  cpuMicros: 1_000_000, sampledRssBytes: 536_870_912, scratchBytes: 4128 });
type Limits = { [K in keyof typeof FIXTURE_CAPS]: number };
type Scenario = 'complete' | 'fail-after-write' | 'timeout-after-write';
type Measurement = { status: 'measured'; value: number; unit: string; scope: string }
  | { status: 'unsupported' | 'unavailable' | 'skipped'; value: null; unit: string; scope: string; reason: string };
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const measured = (value: number, unit: string, scope: string): Measurement => ({ status: 'measured', value, unit, scope });
const absent = (status: 'unsupported' | 'unavailable' | 'skipped', unit: string, scope: string, reason: string): Measurement => ({ status, value: null, unit, scope, reason });

function limitsFor(options: Partial<Limits>): Limits {
  if (!options || typeof options !== 'object' || Array.isArray(options) ||
      Object.keys(options).some(key => !Object.hasOwn(FIXTURE_CAPS, key))) throw new Error('Invalid fixture limits.');
  const limits = { ...FIXTURE_DEFAULTS, ...options };
  for (const key of Object.keys(FIXTURE_CAPS) as Array<keyof Limits>) {
    if (!Number.isSafeInteger(limits[key]) || limits[key] < 1 || limits[key] > FIXTURE_CAPS[key]) {
      throw new Error(`Invalid fixture limit: ${key}.`);
    }
  }
  if (limits.inputBytes + 32 > limits.scratchBytes) throw new Error('Fixture scratch reservation exceeds cap.');
  return limits;
}

// Only project-authored inert bytes are processed. This fixed worker cannot spawn children.
// Sampling is cooperative; it is not a native job memory/CPU quota or process-family proof.
const WORKER = String.raw`
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, statSync } from 'node:fs';
const [limits, scenario, runId] = JSON.parse(process.argv[1]);
const sha = value => createHash('sha256').update(value).digest('hex');
const started = performance.now(), cpuStarted = process.cpuUsage();
let sampledRssBytes = 0, samples = 0;
function sample() {
  sampledRssBytes = Math.max(sampledRssBytes, process.memoryUsage().rss); samples++;
  const cpu = process.cpuUsage(cpuStarted);
  if (sampledRssBytes > limits.sampledRssBytes) throw new Error('sampled-rss-cap');
  if (cpu.user + cpu.system > limits.cpuMicros) throw new Error('cpu-cap');
}
sample();
const input = Buffer.alloc(limits.inputBytes, 0x61);
writeFileSync('input.bin', input, { flag: 'wx' });
if (scenario === 'fail-after-write') process.exit(7);
if (scenario === 'timeout-after-write') await new Promise(() => { setInterval(() => {}, 1000); });
const diskInput = readFileSync('input.bin');
const outputHash = createHash('sha256');
for (let i = 0; i < limits.iterations; i++) { outputHash.update(diskInput); sample(); }
const output = outputHash.digest();
writeFileSync('output.bin', output, { flag: 'wx' });
sample();
const cpu = process.cpuUsage(cpuStarted);
process.stdout.write(JSON.stringify({ runId, inputSha256: sha(diskInput), outputSha256: sha(output),
  wallMs: performance.now() - started, cpuUserMicros: cpu.user, cpuSystemMicros: cpu.system,
  sampledRssBytes, samples, scratchBytes: statSync('input.bin').size + statSync('output.bin').size }));
`;

interface WorkerResult {
  runId: string; inputSha256: string; outputSha256: string; wallMs: number;
  cpuUserMicros: number; cpuSystemMicros: number; sampledRssBytes: number; samples: number; scratchBytes: number;
}

function parseWorker(stdout: string, runId: string, limits: Limits): WorkerResult {
  const result = JSON.parse(stdout) as WorkerResult;
  if (!result || result.runId !== runId || !/^[a-f0-9]{64}$/.test(result.inputSha256) ||
      !/^[a-f0-9]{64}$/.test(result.outputSha256)) throw new Error('Invalid fixture worker identity.');
  for (const key of ['wallMs', 'cpuUserMicros', 'cpuSystemMicros', 'sampledRssBytes', 'samples', 'scratchBytes'] as const) {
    if (!Number.isFinite(result[key]) || result[key] < 0) throw new Error('Invalid fixture measurement.');
  }
  if (result.wallMs > limits.wallMs || result.cpuUserMicros + result.cpuSystemMicros > limits.cpuMicros ||
      result.sampledRssBytes > limits.sampledRssBytes || result.samples !== limits.iterations + 2 ||
      result.scratchBytes !== limits.inputBytes + 32) throw new Error('Fixture measurement exceeds cap.');
  return result;
}

function removeScratch(scratch: string, parent: string): 'complete' | 'failed' {
  if (dirname(scratch) !== parent || !scratch.startsWith(join(parent, 'winbin-fixture-benchmark-'))) return 'failed';
  try {
    rmSync(scratch, { recursive: true, force: false });
    return existsSync(scratch) ? 'failed' : 'complete';
  } catch { return 'failed'; }
}

/** Two calls replay the same deterministic workload in distinct fresh scratch directories. */
export async function collectFixtureBenchmark(options: Partial<Limits> = {}, scenario: Scenario = 'complete', scratchParent = tmpdir()) {
  const limits = limitsFor(options);
  if (!['complete', 'fail-after-write', 'timeout-after-write'].includes(scenario)) throw new Error('Invalid fixture scenario.');
  const parent = realpathSync(scratchParent);
  const scratch = mkdtempSync(join(parent, 'winbin-fixture-benchmark-'));
  const runId = randomUUID();
  let result: WorkerResult | null = null;
  let failure: string | null;
  let scratchBytes: number | null = null;
  let cleanup: 'complete' | 'failed';
  const started = performance.now();
  let workerElapsedMs = 0;
  try {
    // Do not inherit Node injection flags or credentials into this fixture process.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(SystemRoot|WINDIR|TEMP|TMP|TMPDIR)$/i.test(key)));
    const outcome = await new Promise<{ stdout: string; failure: string | null }>(resolveOutcome => {
      execFile(process.execPath, ['--input-type=module', '--eval', WORKER, JSON.stringify([limits, scenario, runId])],
        { cwd: scratch, env, windowsHide: true, timeout: limits.wallMs, killSignal: 'SIGKILL', maxBuffer: 4096, encoding: 'utf8' },
        (error, stdout) => resolveOutcome({ stdout, failure: error ? (error.killed ? 'worker-terminated' : 'worker-failed') : null }));
    });
    workerElapsedMs = performance.now() - started;
    failure = outcome.failure;
    if (!failure) {
      result = parseWorker(outcome.stdout, runId, limits);
      // Independently read actual files before cleanup; never trust worker hashes alone.
      if (hash(readFileSync(join(scratch, 'input.bin'))) !== result.inputSha256 ||
          hash(readFileSync(join(scratch, 'output.bin'))) !== result.outputSha256) throw new Error('Fixture disk identity mismatch.');
    }
    let observedBytes = 0;
    for (const name of ['input.bin', 'output.bin']) {
      const path = join(scratch, name);
      if (existsSync(path)) observedBytes += statSync(path).size;
    }
    scratchBytes = observedBytes;
    if (scratchBytes > limits.scratchBytes) throw new Error('Fixture scratch cap exceeded.');
  } catch {
    failure = 'collection-failed';
    result = null;
  } finally {
    // Only remove the newly created child after the worker has exited. Never remove caller roots.
    cleanup = removeScratch(scratch, parent);
  }
  const wallMs = performance.now() - started;
  const unavailable = (unit: string, scope: string) => absent('unavailable', unit, scope, 'Worker did not return validated measurements.');
  const configuration = { generator: 'ascii-a-v1', limits, scenario };
  const replay = result ? { inputSha256: result.inputSha256, outputSha256: result.outputSha256,
    configurationSha256: hash(JSON.stringify(configuration)), codeSha256: hash(readFileSync(fileURLToPath(import.meta.url))) } : null;
  const evidence = {
    schemaVersion: 1, kind: 'synthetic-fixture-collection', runId, runtime: { node: process.version, platform: process.platform, arch: process.arch },
    status: failure || cleanup === 'failed' ? 'failed' : 'complete', failure, configuration, replay,
    metrics: {
      wallMs: measured(wallMs, 'ms', 'parent: spawn through scratch cleanup'),
      workerElapsedMs: measured(workerElapsedMs, 'ms', 'parent: spawn through worker exit'),
      workloadWallMs: result ? measured(result.wallMs, 'ms', 'worker: allocation, hashing and file I/O') : unavailable('ms', 'worker workload'),
      cpuUserMicros: result ? measured(result.cpuUserMicros, 'microseconds', 'worker workload delta') : unavailable('microseconds', 'worker workload delta'),
      cpuSystemMicros: result ? measured(result.cpuSystemMicros, 'microseconds', 'worker workload delta') : unavailable('microseconds', 'worker workload delta'),
      sampledRssBytes: result ? measured(result.sampledRssBytes, 'bytes', 'worker RSS maximum across boundary/iteration samples, not peak commit') : unavailable('bytes', 'worker sampled RSS'),
      memorySamples: result ? measured(result.samples, 'samples', 'worker boundary/iteration samples') : unavailable('samples', 'worker boundary/iteration samples'),
      peakCommitBytes: absent('unsupported', 'bytes', 'process family peak commit', 'No native process-family committed-memory counter in this fixture runner.'),
      scratchBytes: scratchBytes === null ? absent('unavailable', 'bytes', 'logical scratch files', 'Collection failed before file sizes were measured.')
        : measured(scratchBytes, 'bytes', 'logical file sizes after worker exit; high-water only for complete append-only fixture'),
      physicalDiskBytes: absent('unsupported', 'bytes', 'physical disk I/O', 'Logical file lengths do not measure physical I/O or allocated blocks.'),
      queryP95Ms: absent('skipped', 'ms', 'historical query', 'No historical database or query workload is opened.'),
    },
    cleanup: { status: cleanup, remainingScratchBytes: cleanup === 'complete' ? 0 : null },
    limitations: ['Synthetic only; V-HIST-01 remains unpassed.', 'CPU and RSS caps are sampled cooperative checks, not native hard quotas.',
      'Wall timeout bounds worker execution; process termination and filesystem cleanup can take longer.',
      'Replay is byte identity in fresh workers, not cache reuse, crash recovery or durable historical receipt proof.'],
  };
  return { ...evidence, evidenceSha256: hash(JSON.stringify(evidence)) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3 || !['--synthetic', '--synthetic-profiles', '--synthetic-job-receipt'].includes(process.argv[2]!)) {
    throw new Error('Usage: fixture-benchmark.js --synthetic | --synthetic-profiles | --synthetic-job-receipt');
  }
  if (process.argv[2] !== '--synthetic') {
    const sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: fileURLToPath(new URL('../../', import.meta.url)), encoding: 'utf8', timeout: 5000, maxBuffer: 128, windowsHide: true,
    }).trim();
    if (process.argv[2] === '--synthetic-job-receipt') {
      const report = { implementationRevision: sourceRevision,
        adapterCodeSha256: hash(readFileSync(new URL('./fixture-job-receipt.js', import.meta.url))), ...runSyntheticJobReceiptProof() };
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      const report = await collectFixtureProfiles(collectFixtureBenchmark, sourceRevision);
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      if (report.status !== 'verified') process.exitCode = 1;
    }
  } else {
    const first = await collectFixtureBenchmark();
    const replay = await collectFixtureBenchmark();
    const replayMatches = first.replay !== null && JSON.stringify(first.replay) === JSON.stringify(replay.replay);
    process.stdout.write(`${JSON.stringify({ first, replay, replayMatches }, null, 2)}\n`);
    if (first.status !== 'complete' || replay.status !== 'complete' || !replayMatches) process.exitCode = 1;
  }
}
