import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { download, observeSymbolRedirect } from '../src/download.js';
import { inspectPe } from '../src/pe.js';
import { createPdb7VerificationReceipt, MAX_PDB_BYTES } from '../src/symbols.js';
import { pdbSymbolUrl } from '../src/acquisition.js';

const args = process.argv.slice(2);
if (args.length !== 1 || !['--live', '--live-pdb', '--live-updateagent-pdb', '--inspect-updateagent-redirect'].includes(args[0]!)) {
  console.error('Opt-in required: node dist/scripts/symbol-validation.js --live|--live-pdb|--live-updateagent-pdb|--inspect-updateagent-redirect (one fixed read-only symbol request).');
  process.exit(2);
}

if (args[0] === '--live-pdb' || args[0] === '--live-updateagent-pdb' || args[0] === '--inspect-updateagent-redirect') {
  const subject = args[0] === '--live-pdb' ? {
    basename: 'compatctrl.pdb',
    artifactSha256: '53395103ac4eccd6174c371d8d397233a7fbf1f440cd206807271703bd1f4160',
    expected: { format: 'RSDS' as const, guid: '15b27a54-9167-08e4-8aae-4c327008ec0e', age: 1,
      pathSha256: 'd5ee2387c35af5db5fbfcd926d6c3df8fd8bed4ad58bf584d28e452ca10b7eb9', pathBytes: 14 },
  } : {
    basename: 'UpdateAgent.pdb',
    artifactSha256: '8a64f74e2d1335583745b99b56bdf9338caee454471536cb83055a89a4306212',
    expected: { format: 'RSDS' as const, guid: '795050fc-4c60-403b-ebce-d79f76d1092b', age: 1,
      pathSha256: '71f54adabe211d09473b2d40bad41d48386c74f6584abcf43be4aa453b01102a', pathBytes: 15 },
  };
  const { expected, artifactSha256 } = subject;
  const url = pdbSymbolUrl(subject.basename, expected);
  const started = Date.now();
  try {
    if (args[0] === '--inspect-updateagent-redirect') {
      const response = await observeSymbolRedirect(url);
      console.log(JSON.stringify({ schemaVersion: 1, observedAt: new Date().toISOString(), artifactSha256,
        response, networkRequests: 1, redirectsFollowed: 0, responseBodyBytesConsumed: 0, elapsedMs: Date.now() - started }));
      process.exit();
    }
    const implementation = await readFile(new URL('../src/symbols.js', import.meta.url));
    const verifierSha256 = createHash('sha256').update(implementation).digest('hex');
    const bytes = await download(url, MAX_PDB_BYTES, 30_000);
    const receipt = createPdb7VerificationReceipt(expected, bytes, { artifactSha256, verifierSha256 });
    const result = { ...receipt, observedAt: new Date().toISOString(), url, elapsedMs: Date.now() - started,
      limitations: ['Fixed read-only request with bounded redirects and no retry, cache write, staging, execution or PDB symbol parsing.',
        'Identity verification does not establish authenticity or symbol-content quality.'] };
    console.log(JSON.stringify(result));
    if (result.identityOutcome !== 'matched') process.exitCode = 1;
  } catch (error) {
    console.error(JSON.stringify({ schemaVersion: 1, observedAt: new Date().toISOString(), url, outcome: 'UNKNOWN',
      code: error instanceof Error && 'code' in error ? (error as Error & { code?: string }).code : 'INTERNAL', elapsedMs: Date.now() - started }));
    process.exitCode = 1;
  }
  process.exit();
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
