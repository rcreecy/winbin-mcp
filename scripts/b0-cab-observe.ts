import { basename, isAbsolute } from 'node:path';
import { createInterface } from 'node:readline';
import { WinbinError } from '../src/errors.js';
import { parseReviewedEvidenceJson, readRetainedEvidenceFile } from '../src/retained-evidence-file.js';
import { verifyHistoricalCabDirectory, verifyHistoricalCabMember } from '../src/historical-streaming-identity.js';

const sha256 = /^[a-f0-9]{64}$/u;
const sourceRevision = process.env.B0_SOURCE_REVISION;
const planKeys = ['schemaVersion', 'operation', 'inputPath', 'packageBytes', 'packageSha256', 'sourceEvidenceSha256', 'memberOrdinal'];

function invalid(message: string): never {
  throw new WinbinError('INVALID_INPUT', message);
}

function readPlan(path: string, digest: string, input: string) {
  const value = parseReviewedEvidenceJson(readRetainedEvidenceFile(path, 8192, digest));
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('Invalid CAB observation plan.');
  const plan = value as Record<string, unknown>;
  if (Object.keys(plan).length !== planKeys.length || !planKeys.every(key => Object.hasOwn(plan, key)) ||
      plan.schemaVersion !== 1 ||
      plan.inputPath !== input || !isAbsolute(input) || !/^[a-z0-9][a-z0-9_.-]{0,127}\.(?:cab|msu|bin)$/iu.test(basename(input)) ||
      typeof plan.packageBytes !== 'number' ||
      !Number.isSafeInteger(plan.packageBytes) || plan.packageBytes < 1 || plan.packageBytes > 2 * 1024 ** 3 ||
      typeof plan.packageSha256 !== 'string' || !sha256.test(plan.packageSha256) ||
      typeof plan.sourceEvidenceSha256 !== 'string' || !sha256.test(plan.sourceEvidenceSha256)) {
    return invalid('CAB observation plan does not bind the supplied input.');
  }
  const { operation, memberOrdinal } = plan;
  if ((operation === 'directory' && memberOrdinal === null) ||
      (operation === 'member' && typeof memberOrdinal === 'number' && Number.isInteger(memberOrdinal) && memberOrdinal >= 0 && memberOrdinal < 16)) {
    return { bytes: plan.packageBytes, sha256: plan.packageSha256, sourceEvidenceSha256: plan.sourceEvidenceSha256, memberOrdinal };
  }
  return invalid('CAB observation plan has an unsupported operation or member ordinal.');
}

try {
  const [input, plan, planSha256] = process.argv.slice(2);
  if (process.argv.length !== 5 || !input || !plan || !planSha256 || !sha256.test(planSha256) ||
      !sourceRevision || !/^[a-f0-9]{40}$/u.test(sourceRevision)) {
    invalid('Expected an exact reviewed CAB observation plan and input.');
  }
  const inputStream = createInterface({ input: process.stdin, terminal: false });
  const line = await new Promise<string>(resolve => {
    inputStream.once('line', resolve);
    inputStream.once('close', () => resolve(''));
  });
  inputStream.close();
  if (line !== 'B0-JOB-ASSIGNED') throw new WinbinError('UNSUPPORTED', 'Run CAB observation through the reviewed native resource supervisor.');
  const { bytes, sha256: expectedSha256, sourceEvidenceSha256, memberOrdinal } = readPlan(plan, planSha256, input);
  const identity = { bytes, sha256: expectedSha256 };
  const result = memberOrdinal === null ? verifyHistoricalCabDirectory(input, identity) : verifyHistoricalCabMember(input, identity, memberOrdinal);
  console.log(JSON.stringify({ experiment: 'B0-CAB-OBSERVATION', schemaVersion: 1, sourceRevision, planSha256, sourceEvidenceSha256, ...result }));
} catch (error) {
  const failure = error instanceof WinbinError ? error : new WinbinError('INTEGRITY_FAILURE', 'Reviewed CAB observation could not be completed safely.');
  console.error(JSON.stringify({ code: failure.code, message: failure.message }));
  process.exitCode = 1;
}
