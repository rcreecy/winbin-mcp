import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { verifyHistoricalBenchmarkReport } from '../src/historical-benchmark.js';

test('retained deployment replay validates as an explicit partial benchmark record', () => {
  const path = fileURLToPath(new URL('../../docs/development/evidence/historical-b1-deployment-benchmark-partial-2026-12-09.json', import.meta.url));
  const report = verifyHistoricalBenchmarkReport(JSON.parse(readFileSync(path, 'utf8')));
  assert.equal(report.sourceRevision, '68f4b2bd3a47a22ed70a447c522b962b5d14c565');
  assert.equal(report.groups.find(group => group.group === 'sections')?.status, 'complete');
  assert.equal(report.groups.find(group => group.group === 'capability-boundary')?.status, 'partial');
  assert.equal(report.groups.find(group => group.group === 'query')?.status, 'unsupported');
  assert.equal(report.skewFixture, false);
  assert.equal(report.malformedFixture, false);
  assert.ok(report.limitations.some(value => value.includes('No qualified continuity')));
});

test('retained query benchmark binds the source receipt and preserves its measured p95', () => {
  const reportUrl = new URL('../../docs/development/evidence/historical-b1-relational-query-benchmark-partial-2026-12-09.json', import.meta.url);
  const report = verifyHistoricalBenchmarkReport(JSON.parse(readFileSync(reportUrl, 'utf8')));
  const receiptBytes = readFileSync(new URL('historical-b1-relational-query-2026-12-09.json', reportUrl));
  const receipt = JSON.parse(receiptBytes.toString('utf8'));
  const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
  assert.equal(report.schemaVersion, 2);
  assert.equal(report.sourceRevision, receipt.executionSourceRevision);
  assert.equal(report.inputs.find(input => input.role === 'query-observation')?.sha256, sha(receiptBytes));
  assert.equal(report.inputs.find(input => input.role === 'construction-ledger')?.sha256, receipt.database.sha256);
  assert.equal(report.configurationSha256, sha(JSON.stringify({
    entryPoint: receipt.entryPoint, query: receipt.query, samples: receipt.positive.samples,
  })));
  const [group] = report.groups;
  assert.equal(group?.status, 'partial');
  assert.equal(group?.metrics.samples, receipt.positive.samples);
  assert.equal(group?.metrics.queryP95Ms, receipt.positive.p95Ms);
  for (const field of ['cpuUserMicros', 'peakCommitBytes', 'transientBytes', 'outputBytes', 'cacheHits'] as const) {
    assert.equal(group?.metrics[field], null);
  }
});

test('the earlier MSU benchmark reports preserve separately measured process-family counters', () => {
  for (const [phase, digest, wallMs, peakCommitBytes] of [
    ['outer-inventory', 'f5186c4ba1ece0ab3ddad39cddf682e0c17799ca677923f44ee3748e486fd25e', 2109.2806, 23322624],
    ['nested-member', '55940a8e1d0e13832a248789252f24c410c013ec0909fca796b051ad7b77d564', 2225.7669, 71794688],
  ] as const) {
    const url = new URL(`../../docs/development/evidence/historical-h3-kb5041585-${phase}-benchmark-2026-12-12.json`, import.meta.url);
    const report = verifyHistoricalBenchmarkReport(JSON.parse(readFileSync(url, 'utf8')));
    assert.equal(report.reportSha256, digest);
    assert.equal(report.schemaVersion, 2);
    assert.equal(report.inputs.find(input => input.role === 'verified-parent')?.bytes, 768099976);
    assert.equal(report.groups.length, 1);
    const group = report.groups[0]!;
    assert.equal(group.status, 'partial');
    assert.deepEqual(group.metrics, {
      samples: 1, wallMs, cpuUserMicros: null, cpuSystemMicros: null, peakCommitBytes,
      transientBytes: null, outputBytes: null, queryP95Ms: null, cacheHits: null, cacheMisses: null,
      cleanupFailures: null, deferred: null, failed: null,
    });
  }
});
