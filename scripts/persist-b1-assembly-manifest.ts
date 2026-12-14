import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { WinbinError } from '../src/errors.js';
import { historicalAssemblyManifestResult } from '../src/historical-assembly-manifest.js';
import { cleanHistoricalAssemblyStage, isHistoricalAssemblyStagePath, stageHistoricalAssemblyInput, withHistoricalAssemblyStage } from '../src/historical-assembly-stage.js';
import { HistoricalLedger } from '../src/historical-ledger.js';
import { readRetainedEvidenceFile } from '../src/retained-evidence-file.js';
import { parserWorkerEnvironment } from '../src/worker-environment.js';

const args = process.argv.slice(2);
const mode = args[0]?.startsWith('--') ? args.shift() : undefined;
const reviewedSha256 = args.pop(), reviewedPath = args.pop();
const expectedArgs = mode === '--read-admitted' ? 1 : mode === '--cleanup' ? 3 : 2;
if ((mode !== undefined && !['--stage', '--cleanup', '--managed', '--read-admitted'].includes(mode)) || args.length !== expectedArgs ||
    !reviewedPath || !reviewedSha256 || !/^[a-f0-9]{64}$/.test(reviewedSha256)) {
  throw new Error([
    'Usage: persist-b1-assembly-manifest [--managed] <ledger> <retained-cab-or-stage> <result> <result-sha256>',
    '       persist-b1-assembly-manifest --stage <parent> <retained-cab> <result> <result-sha256>',
    '       persist-b1-assembly-manifest --cleanup <ledger> <stage> <retained-cab> <result> <result-sha256>',
    '       persist-b1-assembly-manifest --read-admitted <ledger> <result> <result-sha256>',
  ].join('\n'));
}
const [first, second, source] = args;
if (!first || (mode !== '--read-admitted' && !second) || (mode === '--cleanup' && !source)) {
  throw new Error('Empty path arguments are unsupported.');
}
const result = historicalAssemblyManifestResult.parse(JSON.parse(
  new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readRetainedEvidenceFile(reviewedPath, 16384, reviewedSha256))));
const identity = { resultSha256: reviewedSha256, packageSha256: result.packageSha256, packageBytes: result.packageBytes };

async function reduce(ledgerPath: string, packagePath: string) {
  const input = resolve(packagePath);
  if (process.platform === 'win32' && input.startsWith('\\\\')) throw new Error('A local retained CAB is required.');
  if (mode === undefined && isHistoricalAssemblyStagePath(await realpath(input).catch(() => input))) {
    throw new Error('Managed assembly inputs require --managed.');
  }
  const worker = fileURLToPath(new URL('./verify-b1-assembly-cab.js', import.meta.url));
  const compiled = fileURLToPath(new URL('../', import.meta.url));
  const receiptSchema = z.object({
    packageSha256: z.literal(result.packageSha256),
    memberSha256: z.literal(result.memberSha256),
    memberBytes: z.literal(result.memberBytes),
  }).strict();
  try {
    const { stdout } = await promisify(execFile)(process.execPath, [
      '--permission', `--allow-fs-read=${compiled}`, `--allow-fs-read=${input}`,
      '--max-old-space-size=96', '--disable-proto=throw', '--disallow-code-generation-from-strings',
      worker, input, String(result.packageBytes), result.packageSha256,
      result.memberName, String(result.memberBytes), result.memberSha256,
    ], { timeout: 15_000, maxBuffer: 2048, encoding: 'utf8', env: parserWorkerEnvironment(), windowsHide: true });
    receiptSchema.parse(JSON.parse(stdout));
  } catch {
    throw new Error('Retained CAB identity or size could not be verified by the isolated parser.');
  }
  const reader = new HistoricalLedger(ledgerPath, { readOnly: true });
  try { reader.checkAssemblyManifestAdmission(result); }
  finally { reader.close(); }
  const ledger = new HistoricalLedger(ledgerPath);
  try { return ledger.commitAssemblyManifest(result); }
  finally { ledger.close(); }
}

if (mode === '--read-admitted') {
  const ledger = new HistoricalLedger(first, { readOnly: true });
  try {
    const receipt = ledger.readAssemblyManifest(result);
    if (!receipt) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'No exact committed assembly manifest membership.');
    console.log(JSON.stringify(receipt));
  } finally { ledger.close(); }
} else if (mode === '--stage') {
  console.log(JSON.stringify({ stage: await stageHistoricalAssemblyInput(first, second!, identity) }));
} else if (mode === '--cleanup') {
  const receipt = await cleanHistoricalAssemblyStage(second!, source!, identity, () => {
    const ledger = new HistoricalLedger(first, { readOnly: true });
    try { return ledger.hasAssemblyManifest(result); }
    finally { ledger.close(); }
  });
  console.log(JSON.stringify(receipt));
} else {
  const receipt = mode === '--managed' ? await withHistoricalAssemblyStage(second!, identity, input => reduce(first, input)) :
    await reduce(first, second!);
  console.log(JSON.stringify(receipt));
}
