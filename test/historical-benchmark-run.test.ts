import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { verifyHistoricalBenchmarkRun } from '../src/historical-benchmark-run.js';

const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const report = {
  schemaVersion: 1 as const, sourceRevision: 'a'.repeat(40), codeSha256: 'b'.repeat(64), configurationSha256: 'c'.repeat(64), schemaSha256: 'd'.repeat(64),
  inputs: [{ role: 'baseline', kind: 'synthetic-metadata', sha256: 'e'.repeat(64), bytes: 10, evidenceSha256: 'f'.repeat(64) }, { role: 'descendant', kind: 'synthetic-metadata', sha256: '1'.repeat(64), bytes: 12, evidenceSha256: '2'.repeat(64) }, { role: 'query-evidence', kind: 'synthetic-query', sha256: '3'.repeat(64), bytes: 8, evidenceSha256: '4'.repeat(64) }],
  groups: [{ group: 'query' as const, status: 'unsupported' as const, metrics: { samples: 0, wallMs: 0, cpuUserMicros: 0, cpuSystemMicros: 0, peakCommitBytes: 0, transientBytes: 0, outputBytes: 0, queryP95Ms: null, cacheHits: 0, cacheMisses: 0, cleanupFailures: 0, deferred: 1, failed: 0 }, failure: 'Synthetic query was intentionally unavailable.' }],
  skewFixture: true, malformedFixture: true, limitations: ['Synthetic fixture only.'],
};
const withDigest = (base: object) => ({ ...base, reportSha256: sha(base) });
function run() {
  const verifiedReport = withDigest(report);
  const base = { schemaVersion: 1 as const, runId: 'synthetic-run-1', report: verifiedReport, replay: { sourceRevision: report.sourceRevision, codeSha256: report.codeSha256, configurationSha256: report.configurationSha256, schemaSha256: report.schemaSha256, inputSha256s: report.inputs.map(input => input.sha256), outputSha256: '5'.repeat(64) }, query: { status: 'unsupported' as const, evidenceSha256: '4'.repeat(64), resultSha256: null } };
  return { ...base, runSha256: sha(base) };
}

test('run envelope binds replay, query scope and partial synthetic report', () => {
  const result = verifyHistoricalBenchmarkRun(run());
  assert.equal(result.report.groups[0]!.status, 'unsupported');
  assert.equal(result.query.resultSha256, null);
  assert.deepEqual(result.replay.inputSha256s, report.inputs.map(input => input.sha256));
});

test('run envelope rejects cross-run identity or query mixing', () => {
  const original = run();
  const replayMix = { ...original, replay: { ...original.replay, sourceRevision: '9'.repeat(40) } };
  assert.throws(() => verifyHistoricalBenchmarkRun({ ...replayMix, runSha256: sha({ ...replayMix, runSha256: undefined }) }), { code: 'INVALID_INPUT' });
  const queryMix = { ...original, query: { ...original.query, evidenceSha256: '5'.repeat(64) } };
  assert.throws(() => verifyHistoricalBenchmarkRun({ ...queryMix, runSha256: sha({ ...queryMix, runSha256: undefined }) }), { code: 'INVALID_INPUT' });
});
