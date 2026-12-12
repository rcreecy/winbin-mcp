import { isUtf8 } from 'node:buffer';
import { resolve } from 'node:path';
import { z } from 'zod';
import { reconcileHistoricalMemberSize } from '../src/historical-member-reconciliation.js';
import { readRetainedEvidenceFile } from '../src/retained-evidence-file.js';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const envelope = z.object({
  experiment: z.literal('B0-NATIVE-JOB'),
  result: z.object({ experiment: z.literal('B0-OFFLINE'), schemaVersion: z.literal(1),
    mode: z.literal('structural'), workerRuns: z.literal(1), reused: z.literal(false),
    manifest: z.unknown(), result: z.unknown() }).passthrough(),
}).passthrough();

try {
  const [reportPath, reportSha256, declarationPath, declarationSha256] = process.argv.slice(2);
  if (process.argv.length !== 6 || !reportPath || !declarationPath || !reportSha256 || !declarationSha256) {
    throw new Error('Expected exact reviewed report and declaration.');
  }
  const read = (path: string, maximum: number, expected: string): unknown => {
    const localPath = resolve(path);
    if (process.platform === 'win32' && localPath.startsWith('\\\\')) throw new Error('Expected local retained evidence.');
    const bytes = readRetainedEvidenceFile(localPath, maximum, digest.parse(expected));
    if (!isUtf8(bytes)) throw new Error('Expected UTF-8 evidence.');
    return JSON.parse(bytes.toString('utf8')) as unknown;
  };
  const { result } = envelope.parse(read(reportPath, 128 * 1024, reportSha256));
  const declaration = read(declarationPath, 4096, declarationSha256);
  console.log(JSON.stringify(reconcileHistoricalMemberSize(declaration, result.manifest, result.result, reportSha256)));
} catch {
  console.error('Expected bounded, digest-bound B0 structural evidence and a vendor size declaration.');
  process.exitCode = 1;
}
