import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createSyntheticJobProjector, runSyntheticJobReceiptProof, syntheticJobFixture } from '../scripts/fixture-job-receipt.js';
import { verifyHistoricalBenchmarkReport } from '../src/historical-benchmark.js';

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const packet = () => JSON.parse(syntheticJobFixture('available').raw) as {
  kind: string; binding: { runId: string; sourceRevision: string; configurationSha256: string; workloadSha256: string; scope: { kind: string; group: string } };
  receipt: Record<string, unknown>;
};

test('normal synthetic entry point projects only a bound job peak and exposes remaining schema gaps', () => {
  const cwd = fileURLToPath(new URL('../../', import.meta.url));
  const result = JSON.parse(execFileSync(process.execPath, ['dist/scripts/fixture-benchmark.js', '--synthetic-job-receipt'], {
    cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024, timeout: 10_000,
  })) as ReturnType<typeof runSyntheticJobReceiptProof> & { implementationRevision: string; adapterCodeSha256: string };
  assert.equal(result.implementationRevision, execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8', timeout: 5000 }).trim());
  assert.match(result.adapterCodeSha256, /^[a-f0-9]{64}$/);
  assert.equal(result.nativeExecutions, 0);
  assert.deepEqual(result.cases.map(item => item.name), ['available', 'absent-peak', 'absent-all']);
  assert.deepEqual(result.cases.map(item => item.projection.metrics.peakCommitBytes), [8388608, null, null]);
  assert.deepEqual(result.cases.map(item => item.missingNumericFields.length), [15, 16, 20]);
  const available = result.cases[0]!;
  assert.equal(available.projection.peakCommit.status, 'available-fixture');
  assert.equal(available.projection.evidenceKind, 'hand-built-synthetic-only');
  assert.equal(available.projection.metrics.wallMs, 13); // rounded up from fixture 12.25 ms
  assert.equal(available.projection.metrics.cpuUserMicros, 4500);
  assert.equal(available.projection.metrics.cpuSystemMicros, 2250);
  assert.equal(available.projection.metrics.transientBytes, 256);
  assert.equal(available.projection.jobIo.readTransferBytes, 8192);
  assert.equal(available.projection.jobIo.writeTransferBytes, 4096);
  assert.equal(available.projection.jobIo.physicalDiskBytes, null);
  assert.match(available.projection.jobIo.scope, /not physical disk traffic/);
  assert.deepEqual(available.missingNumericFields.filter(name => name.startsWith('identity.')),
    ['identity.outputBytes', 'identity.cacheHits', 'identity.cacheMisses', 'identity.cleanupFailures', 'identity.deferred', 'identity.failed']);
  assert.equal(available.missingNumericFields.filter(name => name.startsWith('query.')).length, 9);
  for (const item of result.cases) {
    assert.equal(item.replayRejected, true);
    const candidate = item.historicalValidation.candidate;
    assert.equal(candidate.groups.filter(group => group.metrics.peakCommitBytes !== null).length, item.name === 'available' ? 1 : 0);
    assert.equal(candidate.groups[1]!.metrics.peakCommitBytes, null);
    assert.equal(candidate.groups[1]!.status, 'unsupported');
    assert.throws(() => verifyHistoricalBenchmarkReport(candidate), item.historicalValidation.refusal);
  }
  assert.equal(available.historicalValidation.refusal.message, 'Output bytes is outside its bound.');
  assert.equal(result.cases[1]!.historicalValidation.refusal.message, 'Peak commit bytes is outside its bound.');
  assert.equal(result.cases[2]!.historicalValidation.refusal.message, 'Wall milliseconds is outside its bound.');
  assert.ok(result.limitations.some(text => text.includes('V-HIST-01 remains unpassed')));
});

test('known pins bind exact fixture bytes and independently defined config/workload identities', () => {
  for (const name of ['available', 'absent-peak', 'absent-all'] as const) {
    const fixture = syntheticJobFixture(name);
    assert.equal(sha(fixture.raw), fixture.pin.receiptSha256);
    assert.equal(fixture.pin.binding.configurationSha256, sha('synthetic-job-v1;workers=1;group=identity'));
    assert.equal(fixture.pin.binding.workloadSha256, sha('synthetic-ascii-a:4096:iterations=16'));
    assert.equal(fixture.pin.supervisorSha256, sha('hand-built-supervisor-fixture-v1'));
  }
});

test('wrong run/source/config/workload or group claims cannot override independent pins', () => {
  const fixture = syntheticJobFixture('available');
  for (const key of ['runId', 'sourceRevision', 'configurationSha256', 'workloadSha256'] as const) {
    const changed = packet();
    changed.binding[key] = key === 'runId' ? 'replayed-job' : 'f'.repeat(key === 'sourceRevision' ? 40 : 64);
    assert.throws(() => createSyntheticJobProjector(fixture.pin)(JSON.stringify(changed), 'identity'), /binding mismatch/);
  }
  for (const scope of [{ kind: 'dedicated-group', group: 'query' }, { kind: 'shared-job', group: 'identity' }]) {
    const changed = packet(); changed.binding.scope = scope;
    assert.throws(() => createSyntheticJobProjector(fixture.pin)(JSON.stringify(changed), 'identity'), /binding mismatch/);
  }
  const changed = packet(); changed.receipt.familyPeakCommittedBytes = 16777216;
  // A self-computed digest inside a packet is not an independent evidence anchor.
  const selfAttested = { ...changed, receiptSha256: sha(JSON.stringify(changed)) };
  assert.throws(() => createSyntheticJobProjector(fixture.pin)(JSON.stringify(selfAttested), 'identity'), /independently pinned bytes/);
});

test('one receipt cannot serve another run or group, or be reused in a projector', () => {
  const fixture = syntheticJobFixture('available');
  const project = createSyntheticJobProjector(fixture.pin);
  assert.throws(() => project(fixture.raw, 'headers'), /not dedicated/);
  const originalSource = fixture.pin.binding.sourceRevision;
  fixture.pin.binding.sourceRevision = 'e'.repeat(40); // caller mutation must not modify the captured expectation
  const value = project(fixture.raw, 'identity');
  assert.equal(value.binding.sourceRevision, originalSource);
  assert.throws(() => project(fixture.raw, 'identity'), /already been consumed/);
  assert.throws(() => project(fixture.raw, 'headers'), /already been consumed/);
  const otherRun = syntheticJobFixture('available');
  otherRun.pin.binding.runId = 'synthetic-job-identity-999';
  assert.throws(() => createSyntheticJobProjector(otherRun.pin)(otherRun.raw, 'identity'), /binding mismatch/);
  const otherGroup = syntheticJobFixture('available');
  otherGroup.pin.binding.scope.group = 'query' as never;
  assert.throws(() => createSyntheticJobProjector(otherGroup.pin), /Invalid independent synthetic pin/);
});

test('absent counters stay null even with RSS present; absent I/O never becomes disk traffic', () => {
  for (const name of ['absent-peak', 'absent-all'] as const) {
    const fixture = syntheticJobFixture(name);
    assert.equal(JSON.parse(fixture.raw).receipt.sampledRssBytes, 67108864);
    const projection = createSyntheticJobProjector(fixture.pin)(fixture.raw, 'identity');
    assert.equal(projection.peakCommit.status, 'unavailable');
    assert.equal(projection.metrics.peakCommitBytes, null);
    assert.equal(projection.jobIo.physicalDiskBytes, null);
    if (name === 'absent-all') {
      for (const key of ['wallMs', 'cpuUserMicros', 'cpuSystemMicros', 'transientBytes'] as const) assert.equal(projection.metrics[key], null);
      assert.equal(projection.jobIo.readTransferBytes, null);
      assert.equal(projection.jobIo.writeTransferBytes, null);
    }
  }
});

test('malformed pinned counters and provenance fail; an explicitly pinned zero differs from absence', () => {
  const fixture = syntheticJobFixture('available');
  // Test-only trusted pins for malformed hand-built cases exercise checks beyond digest matching.
  for (const value of [-1, 0.5, 2147483649, '8388608']) {
    const changed = packet(); changed.receipt.familyPeakCommittedBytes = value;
    const raw = JSON.stringify(changed);
    assert.throws(() => createSyntheticJobProjector({ ...fixture.pin, receiptSha256: sha(raw) })(raw, 'identity'), /Invalid synthetic counter/);
  }
  for (const change of [
    { sourceWorkingTreeDirty: true }, { supervisorSha256: 'f'.repeat(64) }, { result: { sourceRevision: 'f'.repeat(40) } },
  ]) {
    const changed = packet(); Object.assign(changed.receipt, change); const raw = JSON.stringify(changed);
    assert.throws(() => createSyntheticJobProjector({ ...fixture.pin, receiptSha256: sha(raw) })(raw, 'identity'), /provenance mismatch/);
  }
  const zero = packet(); zero.receipt.familyPeakCommittedBytes = 0; const raw = JSON.stringify(zero);
  assert.equal(createSyntheticJobProjector({ ...fixture.pin, receiptSha256: sha(raw) })(raw, 'identity').peakCommit.value, 0);
  assert.throws(() => createSyntheticJobProjector(fixture.pin)('x'.repeat(16385), 'identity'), /exceeds its bound/);
  assert.throws(() => createSyntheticJobProjector(fixture.pin)('{', 'identity'), /Invalid synthetic receipt JSON/);
});
