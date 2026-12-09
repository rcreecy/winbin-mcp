import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { HistoricalLedger } from '../src/historical-ledger.js';

const POSITIVE = { filename: 'UpdateAgent.dll', branch: '24H2', architecture: 'x64' };
const UNKNOWN = { filename: '__missing__', branch: '24H2', architecture: 'x64' };
const WRONG_ARCHITECTURE = { filename: 'UpdateAgent.dll', branch: '24H2', architecture: 'x86' };
const EXPECTED_ARTIFACT = '99387a0f32a866afa54029762532e3767ce02e7a266bb288f3ba7906ca5679b8';

function fail(message: string): never { throw new Error(message); }
function identity(path: string): { bytes: number; sha256: string } {
  const stat = statSync(path, { bigint: false });
  if (!stat.isFile()) fail('Database path is not a regular file.');
  const bytes = readFileSync(path);
  return { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}
function percentile(values: readonly number[], percentileValue: number): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.ceil(sorted.length * percentileValue) - 1]!;
}
function run(ledger: HistoricalLedger, query: { filename: string; branch: string; architecture: string }, samples: number, expectedCount: number, expectedArtifact?: string) {
  const timings: number[] = []; let first: Array<Record<string, unknown>> | null = null;
  for (let index = 0; index < samples; index++) {
    const started = performance.now();
    const rows = ledger.find(query.filename, query.branch, query.architecture);
    timings.push(performance.now() - started);
    if (!first) first = rows;
    if (rows.length !== expectedCount || JSON.stringify(rows) !== JSON.stringify(first)) fail(`Query result changed or returned ${rows.length} rows instead of ${expectedCount}.`);
    if (expectedArtifact && (rows.length !== 1 || rows[0]!.artifact_sha256 !== expectedArtifact || rows[0]!.filename !== query.filename || rows[0]!.branch !== query.branch || rows[0]!.architecture !== query.architecture)) fail('Positive query returned an unexpected identity.');
  }
  return { samples, resultCount: first?.length ?? 0, stableResults: true, minMs: Math.min(...timings), p95Ms: percentile(timings, 0.95), maxMs: Math.max(...timings), meanMs: timings.reduce((sum, value) => sum + value, 0) / timings.length, row: first?.[0] ?? null };
}

if (process.argv.length !== 4 || process.argv[2] !== '--database') fail('Usage: historical-query-replay.js --database <retained-construction.sqlite>');
const database = realpathSync(process.argv[3]!);
if (basename(database).toLowerCase() !== 'construction.sqlite') fail('Database basename must be construction.sqlite.');
const before = identity(database);
const ledger = new HistoricalLedger(database, { readOnly: true });
let output: Record<string, unknown>;
try {
  output = {
    database: { path: database, before },
    positive: run(ledger, POSITIVE, 30, 1, EXPECTED_ARTIFACT),
    negative: [run(ledger, UNKNOWN, 10, 0), run(ledger, WRONG_ARCHITECTURE, 10, 0)],
    summary: ledger.summary(),
    structuralSummary: ledger.structuralSummary(),
  };
} finally { ledger.close(); }
const after = identity(database);
if (before.bytes !== after.bytes || before.sha256 !== after.sha256) fail('Read-only query changed the database identity.');
(output.database as Record<string, unknown>).after = after;
console.log(JSON.stringify(output, null, 2));
