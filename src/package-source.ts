import { execFile } from 'node:child_process';
import type { ExecFileOptionsWithBufferEncoding } from 'node:child_process';
import { promisify } from 'node:util';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { safeRoot, validateCandidate } from './acquisition.js';
import type { Candidate, AcquisitionSource } from './acquisition.js';
import { WinbinError } from './errors.js';
import { parserWorkerEnvironment } from './worker-environment.js';

export const packageIdentity = {
  sha256: 'a34deafa4164f5560519bbc2b83a9ef63ebfd1b152140e37715016e06dfe1b03',
  updateId: '7e7e5118-da98-4337-bd58-690d91d98c12', kb: 'KB5045520',
  url: 'https://catalog.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/6aa930cb-ce0c-43bb-883a-5fa908915b4e/public/windows11.0-kb5045520-x64_db1a7d422be91f48a2740158f0bfb18f1e26eacc.cab',
};
const run = promisify(execFile);
type PackageExecutor = (command: string, args: readonly string[], options: ExecFileOptionsWithBufferEncoding) => Promise<{ stdout: Buffer }>;

export async function parseKnownPackage(root: string, action: 'metadata' | 'artifact', execute: PackageExecutor = run): Promise<Buffer> {
  const directory = await safeRoot(root);
  const packagePath = join(directory, 'package.cab');
  let file;
  try { file = await lstat(packagePath); } catch {
    throw new WinbinError('UPSTREAM_UNAVAILABLE', 'Known package missing; run the opt-in M1 experiment first');
  }
  if (file.isSymbolicLink() || !file.isFile() || file.nlink !== 1 || file.size !== 9333093) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Unsafe known package file');
  }
  const worker = fileURLToPath(new URL('../scripts/parse-package.js', import.meta.url));
  const compiledRoot = fileURLToPath(new URL('../', import.meta.url));
  try {
    const { stdout } = await execute(process.execPath, [
      '--permission', `--allow-fs-read=${compiledRoot}`, `--allow-fs-read=${packagePath}`,
      '--max-old-space-size=96', '--disable-proto=throw', '--disallow-code-generation-from-strings',
      worker, packagePath, action,
    ], { timeout: 15_000, maxBuffer: action === 'metadata' ? 32768 : 1024 * 1024,
      encoding: 'buffer', env: parserWorkerEnvironment(), windowsHide: true });
    return stdout;
  } catch (error) {
    const failure = error as { killed?: boolean; code?: string };
    if (failure.killed || failure.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
      throw new WinbinError('RESOURCE_LIMIT', 'Package parser exceeded worker limits');
    }
    throw new WinbinError('INTEGRITY_FAILURE', 'Known package parsing failed');
  }
}

export async function knownCandidate(root: string): Promise<Candidate> {
  let data;
  try { data = JSON.parse((await parseKnownPackage(root, 'metadata')).toString('utf8')); }
  catch (error) {
    if (error instanceof WinbinError) throw error;
    throw new WinbinError('INTEGRITY_FAILURE', 'Invalid package worker response');
  }
  const candidate: Candidate = {
    id: `sha256:${data.selected?.observed?.sha256}`, filename: data.selected?.filename,
    expected: data.selected?.observed, packageSha256: packageIdentity.sha256,
  };
  validateCandidate(candidate);
  if (candidate.id !== 'sha256:53395103ac4eccd6174c371d8d397233a7fbf1f440cd206807271703bd1f4160' ||
      candidate.filename !== 'compatctrl.dll' || data.packageSha256 !== packageIdentity.sha256) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Unknown package worker candidate');
  }
  return candidate;
}

export function knownSource(candidate: Candidate, root: string): AcquisitionSource {
  validateCandidate(candidate);
  if (candidate.packageSha256 !== packageIdentity.sha256 || candidate.filename !== 'compatctrl.dll' ||
      candidate.id !== 'sha256:53395103ac4eccd6174c371d8d397233a7fbf1f440cd206807271703bd1f4160') {
    throw new WinbinError('UNSUPPORTED', 'No validated package adapter for selected identity');
  }
  return { provider: 'microsoft-update-catalog', origin: packageIdentity.url,
    fetch: async maxBytes => {
      const bytes = await parseKnownPackage(root, 'artifact');
      if (bytes.length > maxBytes) throw new WinbinError('RESOURCE_LIMIT', 'Artifact exceeds cache budget');
      return bytes;
    },
  };
}
