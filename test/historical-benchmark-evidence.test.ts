import assert from 'node:assert/strict';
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
