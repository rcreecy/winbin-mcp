import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { verifyHistoricalBenchmarkRun } from '../src/historical-benchmark-run.js';
import type { HistoricalBenchmarkRunAnchors } from '../src/historical-benchmark-run.js';

const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const report = {
  schemaVersion: 1 as const, sourceRevision: 'a'.repeat(40), codeSha256: 'b'.repeat(64), configurationSha256: 'c'.repeat(64), schemaSha256: 'd'.repeat(64),
  inputs: [{ role: 'baseline', kind: 'synthetic-metadata', sha256: 'e'.repeat(64), bytes: 10, evidenceSha256: 'f'.repeat(64) }, { role: 'descendant', kind: 'synthetic-metadata', sha256: '1'.repeat(64), bytes: 12, evidenceSha256: '2'.repeat(64) }, { role: 'query-evidence', kind: 'synthetic-query', sha256: '3'.repeat(64), bytes: 8, evidenceSha256: '4'.repeat(64) }],
  groups: [{ group: 'query' as const, status: 'unsupported' as const, metrics: { samples: 0, wallMs: 0, cpuUserMicros: 0, cpuSystemMicros: 0, peakCommitBytes: 0, transientBytes: 0, outputBytes: 0, queryP95Ms: null, cacheHits: 0, cacheMisses: 0, cleanupFailures: 0, deferred: 1, failed: 0 }, failure: 'Synthetic query was intentionally unavailable.' }],
  skewFixture: true, malformedFixture: true, limitations: ['Synthetic fixture only.'],
};
const withDigest = (base: object) => ({ ...base, reportSha256: sha(base) });
const anchors: HistoricalBenchmarkRunAnchors = { replayOutputSha256: '5'.repeat(64), queryResultSha256: null };
function run() {
  const verifiedReport = withDigest(report);
  const base = { schemaVersion: 1 as const, runId: 'synthetic-run-1', report: verifiedReport, replay: { sourceRevision: report.sourceRevision, codeSha256: report.codeSha256, configurationSha256: report.configurationSha256, schemaSha256: report.schemaSha256, inputSha256s: report.inputs.map(input => input.sha256), outputSha256: '5'.repeat(64) }, query: { status: 'unsupported' as const, evidenceSha256: '4'.repeat(64), resultSha256: null } };
  return { ...base, runSha256: sha(base) };
}

test('run envelope binds replay, query scope and partial synthetic report', () => {
  const result = verifyHistoricalBenchmarkRun(run(), anchors);
  assert.equal(result.report.groups[0]!.status, 'unsupported');
  assert.equal(result.query.resultSha256, null);
  assert.deepEqual(result.replay.inputSha256s, report.inputs.map(input => input.sha256));
});

test('run envelope rejects cross-run identity or query mixing', () => {
  const original = run();
  const replayMix = { ...original, replay: { ...original.replay, sourceRevision: '9'.repeat(40) } };
  assert.throws(() => verifyHistoricalBenchmarkRun({ ...replayMix, runSha256: sha({ ...replayMix, runSha256: undefined }) }, anchors), { code: 'INVALID_INPUT' });
  const queryMix = { ...original, query: { ...original.query, evidenceSha256: '5'.repeat(64) } };
  assert.throws(() => verifyHistoricalBenchmarkRun({ ...queryMix, runSha256: sha({ ...queryMix, runSha256: undefined }) }, anchors), { code: 'INVALID_INPUT' });
  const outputMix = { ...original, replay: { ...original.replay, outputSha256: '6'.repeat(64) } };
  assert.throws(() => verifyHistoricalBenchmarkRun({ ...outputMix, runSha256: sha({ ...outputMix, runSha256: undefined }) }, anchors), { code: 'INVALID_INPUT' });
  const resultMix = { ...original, query: { ...original.query, resultSha256: '7'.repeat(64) } };
  assert.throws(() => verifyHistoricalBenchmarkRun({ ...resultMix, runSha256: sha({ ...resultMix, runSha256: undefined }) }, { ...anchors, queryResultSha256: '7'.repeat(64) }), { code: 'INVALID_INPUT' });
});

test('complete query accepts only the independently anchored result', () => {
  const completeReport = { ...report, groups: [{ ...report.groups[0]!, status: 'complete' as const, failure: null,
    metrics: { ...report.groups[0]!.metrics, samples: 1, queryP95Ms: 0, deferred: 0 } }] };
  const verifiedReport = withDigest(completeReport);
  const base = { schemaVersion: 1 as const, runId: 'synthetic-run-complete', report: verifiedReport, replay: { sourceRevision: report.sourceRevision, codeSha256: report.codeSha256, configurationSha256: report.configurationSha256, schemaSha256: report.schemaSha256, inputSha256s: report.inputs.map(input => input.sha256), outputSha256: '8'.repeat(64) }, query: { status: 'complete' as const, evidenceSha256: '4'.repeat(64), resultSha256: '9'.repeat(64) } };
  const expected = { replayOutputSha256: '8'.repeat(64), queryResultSha256: '9'.repeat(64) };
  for (const metrics of [{ samples: 0, queryP95Ms: 1 }, { samples: 1, queryP95Ms: null }]) {
    const unmeasuredReport = withDigest({ ...completeReport, groups: [{ ...completeReport.groups[0]!,
      metrics: { ...completeReport.groups[0]!.metrics, ...metrics } }] });
    const unmeasured = { ...base, report: unmeasuredReport };
    assert.throws(() => verifyHistoricalBenchmarkRun({ ...unmeasured, runSha256: sha(unmeasured) }, expected), {
      code: 'INVALID_INPUT', message: 'Complete historical query evidence requires measured samples and p95 latency.',
    });
  }
  const envelope = { ...base, runSha256: sha(base) };
  const result = verifyHistoricalBenchmarkRun(envelope, expected);
  assert.equal(result.query.resultSha256, '9'.repeat(64));
  const substituted = { ...envelope, query: { ...envelope.query, resultSha256: 'a'.repeat(64) } };
  assert.throws(() => verifyHistoricalBenchmarkRun({ ...substituted, runSha256: sha({ ...substituted, runSha256: undefined }) }, { replayOutputSha256: '8'.repeat(64), queryResultSha256: '9'.repeat(64) }), { code: 'INVALID_INPUT' });
});

test('benchmark replay rejects a mismatched input count before reading any digest', () => {
  const candidate = run();
  const inputSha256s = new Array<string>(candidate.replay.inputSha256s.length + 1);
  Object.defineProperty(inputSha256s, 0, {
    get() { assert.fail('an out-of-scope replay input was read'); },
  });
  candidate.replay.inputSha256s = inputSha256s;
  assert.throws(() => verifyHistoricalBenchmarkRun(candidate, anchors), { code: 'INVALID_INPUT' });
});
