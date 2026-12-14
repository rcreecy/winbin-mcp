import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { verifyHistoricalBenchmarkReport } from '../src/historical-benchmark.js';

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const partialGroup = () => ({ group: 'capability-boundary', status: 'partial', metrics: { samples: 2, wallMs: 4, cpuUserMicros: 3, cpuSystemMicros: 1, peakCommitBytes: 1000, transientBytes: 2000, outputBytes: 300, queryP95Ms: null, cacheHits: 1, cacheMisses: 1, cleanupFailures: 0, deferred: 1, failed: 0 }, failure: 'PSF remains unsupported.' });
function report(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const base = { schemaVersion: 1, sourceRevision: 'a'.repeat(40), codeSha256: 'b'.repeat(64), configurationSha256: 'c'.repeat(64), schemaSha256: 'd'.repeat(64),
    inputs: [{ role: 'baseline', kind: 'deployment-cab', sha256: 'e'.repeat(64), bytes: 100, evidenceSha256: 'f'.repeat(64) }, { role: 'descendant', kind: 'deployment-cab', sha256: '1'.repeat(64), bytes: 120, evidenceSha256: '2'.repeat(64) }],
    groups: [partialGroup()],
    skewFixture: true, malformedFixture: true, limitations: ['Synthetic fixture only.'], ...overrides };
  const digest = sha(JSON.stringify(base));
  return { ...base, reportSha256: digest };
}

test('benchmark report validates exact identities, partial groups and skew/malformed evidence', () => {
  const result = verifyHistoricalBenchmarkReport(report());
  assert.equal(result.groups[0]!.status, 'partial');
  assert.equal(result.skewFixture, true);
  assert.equal(result.malformedFixture, true);
});

test('benchmark report rejects incomplete identity, duplicate groups and inconsistent failure status', () => {
  assert.throws(() => verifyHistoricalBenchmarkReport(report({ inputs: [{ role: 'only', kind: 'cab', sha256: 'e'.repeat(64), bytes: 1, evidenceSha256: 'f'.repeat(64) }] })), { code: 'INVALID_INPUT' });
  assert.throws(() => verifyHistoricalBenchmarkReport(report({ groups: [partialGroup(), partialGroup()] })), { code: 'INVALID_INPUT' });
  assert.throws(() => verifyHistoricalBenchmarkReport(report({ groups: [{ ...partialGroup(), status: 'complete', failure: 'not complete' }] })), { code: 'INVALID_INPUT' });
});

test('benchmark report rejects digest drift and unsupported fields', () => {
  assert.throws(() => verifyHistoricalBenchmarkReport({ ...report(), reportSha256: '0'.repeat(64) }), { code: 'INVALID_INPUT' });
  assert.throws(() => verifyHistoricalBenchmarkReport({ ...report(), extra: true }), { code: 'INVALID_INPUT' });
});

test('version 2 preserves unmeasured counters and fractional query timing in partial evidence', () => {
  const query = { ...partialGroup(), group: 'query', failure: 'CPU and storage were unmeasured.',
    metrics: { ...partialGroup().metrics, samples: 30, wallMs: null, cpuUserMicros: null, cpuSystemMicros: null,
      peakCommitBytes: null, transientBytes: null, outputBytes: null, queryP95Ms: 0.1927 } };
  const evidence = verifyHistoricalBenchmarkReport(report({ schemaVersion: 2, groups: [query] }));
  assert.deepEqual(evidence.groups[0], query);
  assert.throws(() => verifyHistoricalBenchmarkReport(report({ groups: [query] })), { code: 'INVALID_INPUT' });
  assert.throws(() => verifyHistoricalBenchmarkReport(report({ schemaVersion: 2,
    groups: [{ ...query, status: 'complete', failure: null }] })), { code: 'INVALID_INPUT' });
  assert.throws(() => verifyHistoricalBenchmarkReport(report({ schemaVersion: 2,
    groups: [{ ...query, metrics: { ...query.metrics, samples: 0 } }] })), { code: 'INVALID_INPUT' });
});
