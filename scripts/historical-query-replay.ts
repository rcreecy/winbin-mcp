import { performance } from 'node:perf_hooks';
import { basename, resolve } from 'node:path';
import { WinbinError } from '../src/errors.js';
import { HistoricalLedger } from '../src/historical-ledger.js';
import { verifyHistoricalFile } from '../src/historical-streaming-identity.js';

const POSITIVE = { filename: 'UpdateAgent.dll', branch: '24H2', architecture: 'x64' };
const UNKNOWN = { filename: '__missing__', branch: '24H2', architecture: 'x64' };
const WRONG_ARCHITECTURE = { filename: 'UpdateAgent.dll', branch: '24H2', architecture: 'x86' };
const EXPECTED_ARTIFACT = '99387a0f32a866afa54029762532e3767ce02e7a266bb288f3ba7906ca5679b8';
const EXPECTED_DATABASE = { bytes: 839_680, sha256: '7339b90677038b830c83b88e41e08b115ea82d6536f22b21c0fe9af3a57a6634' };

function fail(message: string): never { throw new WinbinError('INTEGRITY_FAILURE', message); }
function identity(path: string) {
  const { bytes, sha256 } = verifyHistoricalFile(path, EXPECTED_DATABASE, []);
  return { bytes, sha256 };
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
  const row = first?.[0];
  return {
    samples, resultCount: first?.length ?? 0, stableResults: true, minMs: Math.min(...timings), p95Ms: percentile(timings, 0.95),
    maxMs: Math.max(...timings), meanMs: timings.reduce((sum, value) => sum + value, 0) / timings.length,
    row: row ? { filename: row.filename, product: row.product, branch: row.branch, architecture: row.architecture,
      artifactSha256: row.artifact_sha256, artifactBytes: row.size, machine: row.machine, format: row.format } : null,
  };
}

try {
  if (process.argv.length !== 4 || process.argv[2] !== '--database') {
    throw new WinbinError('INVALID_INPUT', 'Usage: historical-query-replay.js --database <retained-construction.sqlite>');
  }
  const database = resolve(process.argv[3]!);
  if (basename(database).toLowerCase() !== 'construction.sqlite') {
    throw new WinbinError('INVALID_INPUT', 'Database basename must be construction.sqlite.');
  }
  const before = identity(database);
  const ledger = new HistoricalLedger(database, { readOnly: true });
  let observations;
  try {
    observations = {
      positive: run(ledger, POSITIVE, 30, 1, EXPECTED_ARTIFACT),
      negative: [run(ledger, UNKNOWN, 10, 0), run(ledger, WRONG_ARCHITECTURE, 10, 0)],
      summary: ledger.summary(),
      structuralSummary: ledger.structuralSummary(),
    };
  } finally { ledger.close(); }
  const after = identity(database);
  console.log(JSON.stringify({ database: { before, after }, ...observations }, null, 2));
} catch (error) {
  const failure = error instanceof WinbinError ? error : new WinbinError('INTERNAL', 'Historical query replay failed.');
  console.error(JSON.stringify({ code: failure.code, message: failure.message }));
  process.exitCode = 1;
}
