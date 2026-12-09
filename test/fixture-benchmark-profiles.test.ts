import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { collectFixtureProfiles } from '../scripts/fixture-benchmark-profiles.js';
import type { collectFixtureBenchmark } from '../scripts/fixture-benchmark.js';
import { verifyHistoricalBenchmarkRun } from '../src/historical-benchmark-run.js';

type Report = Awaited<ReturnType<typeof collectFixtureProfiles>>;
type Receipt = Awaited<ReturnType<typeof collectFixtureBenchmark>>;
const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');

test('existing benchmark entry point compares fixed balanced, skewed and incomplete profiles', async t => {
  const temporaryParent = realpathSync(tmpdir());
  const scratchParent = mkdtempSync(join(temporaryParent, 'winbin-profile-test-'));
  t.after(() => {
    assert.equal(dirname(scratchParent), temporaryParent);
    rmSync(scratchParent, { recursive: true, force: true });
  });
  writeFileSync(join(scratchParent, 'keep.txt'), 'unrelated caller bytes');
  const cwd = fileURLToPath(new URL('../../', import.meta.url));
  const report = JSON.parse(execFileSync(process.execPath, ['dist/scripts/fixture-benchmark.js', '--synthetic-profiles'], {
    cwd, env: { ...process.env, TEMP: scratchParent, TMP: scratchParent, TMPDIR: scratchParent },
    windowsHide: true, encoding: 'utf8', maxBuffer: 512 * 1024, timeout: 240_000,
  })) as Report;
  const [balanced, skewed, incomplete] = report.profiles;
  assert.ok(balanced && skewed && incomplete);
  const receipts = report.profiles.flatMap(profile => profile.items.flatMap(item => item.attempts));

  await t.test('equal totals preserve distinct item sizes and partial scope', () => {
    assert.equal(report.status, 'verified');
    assert.deepEqual(report.profiles.map(profile => profile.name), ['balanced', 'skewed', 'incomplete']);
    assert.deepEqual(report.profiles.map(profile => profile.status), ['complete', 'complete', 'partial']);
    assert.deepEqual(report.profiles.map(profile => profile.plannedInputBytes), [16384, 16384, 16384]);
    assert.deepEqual(report.profiles.map(profile => profile.completedInputBytesPerAttempt), [16384, 16384, 3072]);
    assert.deepEqual(report.profiles.map(profile => profile.unavailableInputBytes), [0, 0, 13312]);
    assert.deepEqual(balanced.items.map(item => item.declaration.bytes), [4096, 4096, 4096, 4096]);
    assert.deepEqual(skewed.items.map(item => item.declaration.bytes), [1024, 1024, 1024, 13312]);
    assert.deepEqual(report.profiles.map(profile => profile.observedScratchMaxBytes), [4128, 13344, 1056]);
    assert.equal(incomplete.items[3]!.status, 'unavailable');
    assert.equal(incomplete.items[3]!.attempts.length, 0);
    assert.equal(incomplete.items[3]!.replayMatches, null);
    assert.ok(incomplete.items[3]!.reason?.includes('no worker started'));
    assert.equal(report.bounds.workerStarts, 22);
    assert.equal(receipts.length, 22);
    assert.equal(new Set(receipts.map(receipt => receipt.runId)).size, 22);
  });

  await t.test('independent per-item known answers and deterministic replay bind observed outputs', () => {
    assert.equal(report.sourceRevision, execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8', timeout: 5000 }).trim());
    assert.equal(report.collectorCodeSha256, sha(readFileSync(new URL('../scripts/fixture-benchmark.js', import.meta.url))));
    assert.equal(report.profileCodeSha256, sha(readFileSync(new URL('../scripts/fixture-benchmark-profiles.js', import.meta.url))));
    assert.equal(new Set(report.profiles.map(profile => profile.fingerprint)).size, 3);
    for (const profile of report.profiles) {
      assert.equal(profile.fingerprint, profile.expectedFingerprint);
      assert.equal(profile.replayFingerprint, profile.expectedFingerprint);
      for (const item of profile.items) {
        // Independent one-shot construction; the worker streams the input 16 times.
        const inputSha256 = sha(Buffer.alloc(item.declaration.bytes, 0x61));
        const outputSha256 = sha(createHash('sha256').update(Buffer.alloc(item.declaration.bytes * 16, 0x61)).digest());
        assert.equal(item.declaration.inputSha256, inputSha256);
        assert.equal(item.declaration.outputSha256, outputSha256);
        for (const receipt of item.attempts) {
          assert.equal(receipt.replay?.inputSha256, inputSha256);
          assert.equal(receipt.replay?.outputSha256, outputSha256);
          assert.equal(receipt.configuration.limits.inputBytes, item.declaration.bytes);
          assert.equal(receipt.metrics.scratchBytes.value, item.declaration.bytes + 32);
        }
        if (item.status === 'complete') assert.equal(item.replayMatches, true);
      }
    }
    const { evidenceSha256, ...body } = report;
    assert.equal(evidenceSha256, sha(JSON.stringify(body)));
  });

  await t.test('resource availability and cleanup remain honest without speed or RSS ordering', () => {
    for (const receipt of receipts) {
      for (const key of ['wallMs', 'workerElapsedMs', 'workloadWallMs', 'cpuUserMicros', 'cpuSystemMicros', 'sampledRssBytes', 'memorySamples', 'scratchBytes'] as const) {
        const metric = receipt.metrics[key];
        assert.equal(metric.status, 'measured');
        assert.ok(metric.value !== null && Number.isFinite(metric.value) && metric.value >= 0, key);
      }
      assert.ok(receipt.metrics.sampledRssBytes.value! <= receipt.configuration.limits.sampledRssBytes);
      assert.ok(receipt.metrics.cpuUserMicros.value! + receipt.metrics.cpuSystemMicros.value! <= receipt.configuration.limits.cpuMicros);
      assert.ok(receipt.metrics.workloadWallMs.value! <= receipt.configuration.limits.wallMs);
      assert.equal(receipt.metrics.peakCommitBytes.status, 'unsupported');
      assert.equal(receipt.metrics.peakCommitBytes.value, null);
      assert.equal(receipt.metrics.physicalDiskBytes.status, 'unsupported');
      assert.equal(receipt.metrics.physicalDiskBytes.value, null);
      assert.equal(receipt.metrics.queryP95Ms.status, 'skipped');
      assert.equal(receipt.metrics.queryP95Ms.value, null);
      assert.deepEqual(receipt.cleanup, { status: 'complete', remainingScratchBytes: 0 });
    }
    assert.deepEqual(readdirSync(scratchParent), ['keep.txt']);
    assert.equal(readFileSync(join(scratchParent, 'keep.txt'), 'utf8'), 'unrelated caller bytes');
    assert.ok(!JSON.stringify(report).includes(scratchParent));
  });

  await t.test('#92 rejects the actual null-counter projection without laundering synthetic acceptance', () => {
    for (const profile of report.profiles) {
      const validation = profile.historicalValidation;
      assert.equal(validation.status, 'unsupported');
      assert.equal(validation.candidate.report.groups[0]!.metrics.peakCommitBytes, null);
      assert.throws(() => verifyHistoricalBenchmarkRun(validation.candidate, validation.anchors), {
        code: 'INVALID_INPUT', message: 'Peak commit bytes is outside its bound.',
      });
    }
    assert.ok(report.limitations.includes('Synthetic cohort evidence only; V-HIST-01 remains unpassed.'));
  });

  await t.test('repeated but substituted outputs cannot become verified profile evidence', async () => {
    const cached = new Map<number, Receipt>(receipts.map(receipt => [receipt.configuration.limits.inputBytes, receipt]));
    const substitute: typeof collectFixtureBenchmark = async options => {
      const receipt = structuredClone(cached.get(options!.inputBytes!)!);
      if (options!.inputBytes === 4096) receipt.replay!.outputSha256 = 'a'.repeat(64);
      return receipt;
    };
    const tampered = await collectFixtureProfiles(substitute, report.sourceRevision, scratchParent);
    assert.equal(tampered.status, 'failed');
    assert.equal(tampered.profiles[0]!.status, 'failed');
    assert.notEqual(tampered.profiles[0]!.fingerprint, tampered.profiles[0]!.expectedFingerprint);
  });
});

test('invalid source revision refuses profiles before any worker starts', async () => {
  let calls = 0;
  const unused: typeof collectFixtureBenchmark = async () => { calls++; throw new Error('Must not start'); };
  for (const revision of ['', 'g'.repeat(40), 'a'.repeat(39)]) {
    await assert.rejects(collectFixtureProfiles(unused, revision), /Invalid fixture source revision/);
  }
  assert.equal(calls, 0);
});
