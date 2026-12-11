import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { historicalAssemblyManifestResult } from '../src/historical-assembly-manifest.js';
import { HistoricalLedger } from '../src/historical-ledger.js';
import { readRetainedEvidenceFile } from '../src/retained-evidence-file.js';
import { parserWorkerEnvironment } from '../src/worker-environment.js';

const args = process.argv.slice(2);
const [ledgerPath, packagePath, resultPath, resultSha256] = args;
if (args.length !== 4 || !ledgerPath || !packagePath || !resultPath || !resultSha256 || !/^[a-f0-9]{64}$/.test(resultSha256)) {
  throw new Error('Usage: persist-b1-assembly-manifest <ledger> <retained-cab> <reviewed-result.json> <result-sha256>');
}
const result = historicalAssemblyManifestResult.parse(JSON.parse(readRetainedEvidenceFile(resultPath, 16384, resultSha256).toString('utf8')));
const input = resolve(packagePath);
if (process.platform === 'win32' && input.startsWith('\\\\')) throw new Error('A local retained CAB is required.');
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
const ledger = new HistoricalLedger(ledgerPath);
try {
  process.stdout.write(`${JSON.stringify(ledger.commitAssemblyManifest(result))}\n`);
} finally { ledger.close(); }
