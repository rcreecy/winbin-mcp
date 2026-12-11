import { realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { readRegularFile } from '../src/preview-files.js';
import { verifyWindowsSandboxProfile, windowsSandboxProfileMaxBytes } from '../src/windows-sandbox-profile.js';

const [planArg, expectedPlanSha256, profileArg] = process.argv.slice(2);
if (process.argv.length !== 5 || !planArg || !expectedPlanSha256 || !profileArg) {
  throw new Error('Usage: verify-windows-sandbox-profile <review-plan.json> <review-plan-sha256> <candidate-preview>');
}

async function readPreview(path: string) {
  const absolute = resolve(path);
  const supplied = dirname(absolute);
  const root = await realpath(supplied);
  if (process.platform === 'win32' ? root.toLowerCase() !== supplied.toLowerCase() : root !== supplied) {
    throw new Error('Sandbox preview input parent differs from its canonical path.');
  }
  return readRegularFile(join(root, basename(absolute)), windowsSandboxProfileMaxBytes);
}

try {
  const [planBytes, profileBytes] = await Promise.all([readPreview(planArg), readPreview(profileArg)]);
  console.log(JSON.stringify(verifyWindowsSandboxProfile(planBytes, expectedPlanSha256, profileBytes)));
} catch {
  console.error('Windows Sandbox offline profile verification failed.');
  process.exitCode = 1;
}
