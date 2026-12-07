import { createHash } from 'node:crypto';
import { download } from '../src/download.js';
import { inspectPe } from '../src/pe.js';

const args = process.argv.slice(2);
if (args.length !== 1 || args[0] !== '--live') {
  console.error('Opt-in required: node dist/scripts/symbol-validation.js --live (one fixed read-only symbol request).');
  process.exit(2);
}

const url = 'https://msdl.microsoft.com/download/symbols/compatctrl.dll/DFD5C9432e000/compatctrl.dll';
const expected = {
  sha256: '53395103ac4eccd6174c371d8d397233a7fbf1f440cd206807271703bd1f4160',
  machine: 34404, timestamp: 3755329859, sizeOfImage: 188416, format: 'PE32+' as const,
};
const started = Date.now();
try {
  const bytes = await download(url, 256 * 1024, 30_000);
  const actual = inspectPe(bytes);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const structuralMatch = actual.machine === expected.machine && actual.timestamp === expected.timestamp &&
    actual.sizeOfImage === expected.sizeOfImage && actual.format === expected.format;
  const result = {
    schemaVersion: 1, observedAt: new Date().toISOString(), url, bytes: bytes.length, sha256,
    machine: actual.machine, timestamp: actual.timestamp, sizeOfImage: actual.sizeOfImage, format: actual.format,
    structuralOutcome: structuralMatch ? 'PASS' : 'FAIL', rawIdentityOutcome: sha256 === expected.sha256 ? 'PASS' : 'FAIL',
    elapsedMs: Date.now() - started,
    limitations: ['Fixed read-only request; no retry, cache write, PDB parsing or execution.', 'Raw identity is exact-byte equality, not authenticity or semantic equivalence.'],
  };
  console.log(JSON.stringify(result));
  if (!structuralMatch || sha256 !== expected.sha256) process.exitCode = 1;
} catch (error) {
  console.error(JSON.stringify({ schemaVersion: 1, observedAt: new Date().toISOString(), url, outcome: 'UNKNOWN', code: error instanceof Error && 'code' in error ? (error as Error & { code?: string }).code : 'INTERNAL', elapsedMs: Date.now() - started }));
  process.exitCode = 1;
}
