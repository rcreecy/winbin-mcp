import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { collectFixtureBenchmark, FIXTURE_CAPS, FIXTURE_DEFAULTS } from '../scripts/fixture-benchmark.js';

const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
// Known-answer evidence: 4096 ASCII 'a' bytes, SHA-256 streamed 16 times, then hash the raw 32-byte digest.
const expected = {
  inputSha256: 'c93eee2d0db02f10acc7460d9576e122dcf8cd53c4bf8dfcae1b3e74ebcfff5a',
  outputSha256: 'b08436e754e78d8edd1fbf2a7914d90363ecdf0fd99366b5676d9180989b16ca',
};

test('fixture collector measures a fresh worker and reproduces deterministic byte evidence', async t => {
  const parent = mkdtempSync(join(tmpdir(), 'winbin-collection-test-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  writeFileSync(join(parent, 'keep.txt'), 'unrelated caller data');
  const first = await collectFixtureBenchmark({}, 'complete', parent);
  const second = await collectFixtureBenchmark({}, 'complete', parent);
  assert.equal(first.status, 'complete');
  assert.equal(second.status, 'complete');
  assert.notEqual(first.runId, second.runId);
  assert.deepEqual(first.replay, second.replay);
  assert.equal(first.replay?.inputSha256, expected.inputSha256);
  assert.equal(first.replay?.outputSha256, expected.outputSha256);
  assert.equal(first.replay?.codeSha256, sha(readFileSync(new URL('../scripts/fixture-benchmark.js', import.meta.url))));
  assert.equal(first.replay?.configurationSha256, sha(JSON.stringify(first.configuration)));
  for (const evidence of [first, second]) {
    const { evidenceSha256, ...body } = evidence;
    assert.equal(evidenceSha256, sha(JSON.stringify(body)));
    assert.deepEqual(evidence.cleanup, { status: 'complete', remainingScratchBytes: 0 });
    for (const key of ['wallMs', 'workerElapsedMs', 'workloadWallMs', 'cpuUserMicros', 'cpuSystemMicros', 'sampledRssBytes', 'memorySamples', 'scratchBytes'] as const) {
      const metric = evidence.metrics[key];
      assert.equal(metric.status, 'measured');
      assert.ok(metric.value !== null && Number.isFinite(metric.value) && metric.value >= 0, key);
    }
    assert.ok(evidence.metrics.sampledRssBytes.value! > 0);
    assert.ok(evidence.metrics.sampledRssBytes.value! <= FIXTURE_DEFAULTS.sampledRssBytes);
    assert.ok(evidence.metrics.cpuUserMicros.value! + evidence.metrics.cpuSystemMicros.value! <= FIXTURE_DEFAULTS.cpuMicros);
    assert.ok(evidence.metrics.wallMs.value! >= evidence.metrics.workerElapsedMs.value!);
    assert.equal(evidence.metrics.memorySamples.value, 18);
    assert.equal(evidence.metrics.scratchBytes.value, 4128);
    for (const key of ['peakCommitBytes', 'physicalDiskBytes'] as const) {
      assert.equal(evidence.metrics[key].status, 'unsupported');
      assert.equal(evidence.metrics[key].value, null);
    }
    assert.equal(evidence.metrics.queryP95Ms.status, 'skipped');
    assert.equal(evidence.metrics.queryP95Ms.value, null);
    assert.ok(!JSON.stringify(evidence).includes(parent));
  }
  assert.deepEqual(readdirSync(parent), ['keep.txt']);
  assert.equal(readFileSync(join(parent, 'keep.txt'), 'utf8'), 'unrelated caller data');
});

test('all fixture caps are finite and rejected before scratch creation', async t => {
  const parent = mkdtempSync(join(tmpdir(), 'winbin-caps-test-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  for (const [key, maximum] of Object.entries(FIXTURE_CAPS)) {
    for (const value of [0, -1, NaN, Infinity, 0.5, maximum + 1]) {
      await assert.rejects(collectFixtureBenchmark({ [key]: value }, 'complete', parent), /Invalid fixture limit/);
    }
  }
  await assert.rejects(collectFixtureBenchmark({ scratchBytes: 4096 }, 'complete', parent), /scratch reservation/);
  await assert.rejects(collectFixtureBenchmark({ unexpected: 1 } as never, 'complete', parent), /Invalid fixture limits/);
  await assert.rejects(collectFixtureBenchmark({}, 'unexpected' as never, parent), /Invalid fixture scenario/);
  assert.deepEqual(readdirSync(parent), []);
});

test('maximum admitted input/iteration workload stays within logical disk reservation', async () => {
  const result = await collectFixtureBenchmark({ inputBytes: FIXTURE_CAPS.inputBytes, iterations: FIXTURE_CAPS.iterations,
    scratchBytes: FIXTURE_CAPS.scratchBytes });
  assert.equal(result.status, 'complete');
  assert.equal(result.metrics.scratchBytes.value, FIXTURE_CAPS.scratchBytes);
  assert.equal(result.metrics.memorySamples.value, FIXTURE_CAPS.iterations + 2);
  assert.notEqual(result.replay?.inputSha256, expected.inputSha256);
  assert.notEqual(result.replay?.outputSha256, expected.outputSha256);
  assert.deepEqual(result.cleanup, { status: 'complete', remainingScratchBytes: 0 });
});

test('worker failure after writing reports unavailable counters and cleans scratch', async t => {
  const parent = mkdtempSync(join(tmpdir(), 'winbin-failure-test-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const result = await collectFixtureBenchmark({}, 'fail-after-write', parent);
  assert.equal(result.status, 'failed');
  assert.equal(result.failure, 'worker-failed');
  assert.equal(result.replay, null);
  assert.equal(result.metrics.scratchBytes.value, FIXTURE_DEFAULTS.inputBytes);
  for (const key of ['workloadWallMs', 'cpuUserMicros', 'cpuSystemMicros', 'sampledRssBytes'] as const) {
    assert.equal(result.metrics[key].status, 'unavailable');
    assert.equal(result.metrics[key].value, null);
  }
  assert.deepEqual(result.cleanup, { status: 'complete', remainingScratchBytes: 0 });
  assert.deepEqual(readdirSync(parent), []);
});

test('finite deadline terminates the inert waiting worker and cleans scratch', async t => {
  const parent = mkdtempSync(join(tmpdir(), 'winbin-timeout-test-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const result = await collectFixtureBenchmark({ wallMs: 100 }, 'timeout-after-write', parent);
  assert.equal(result.status, 'failed');
  assert.equal(result.failure, 'worker-terminated');
  assert.equal(result.replay, null);
  assert.equal(result.metrics.cpuUserMicros.status, 'unavailable');
  assert.deepEqual(result.cleanup, { status: 'complete', remainingScratchBytes: 0 });
  assert.deepEqual(readdirSync(parent), []);
});

test('sampled memory cap failure never produces a successful replay', async () => {
  const result = await collectFixtureBenchmark({ sampledRssBytes: 1 });
  assert.equal(result.status, 'failed');
  assert.equal(result.replay, null);
  assert.equal(result.metrics.sampledRssBytes.status, 'unavailable');
  assert.equal(result.metrics.sampledRssBytes.value, null);
  assert.equal(result.metrics.scratchBytes.value, 0);
  assert.deepEqual(result.cleanup, { status: 'complete', remainingScratchBytes: 0 });
});
