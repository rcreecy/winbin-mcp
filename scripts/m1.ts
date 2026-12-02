import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { download } from '../src/download.js';
import { acquireFromSource, sha256 } from '../src/acquisition.js';
import type { Candidate } from '../src/acquisition.js';
import { WinbinError } from '../src/errors.js';

if (process.argv.slice(2).join(' ') !== '--live') {
  console.error('Opt-in required: npm run experiment:m1 -- --live (one fixed 9.3 MB package; no backfill)');
  process.exitCode = 2;
} else {
  const run = promisify(execFile);
  const started = performance.now();
  const root = resolve('.local/m1');
  await mkdir(root, { recursive: true, mode: 0o700 });
  const packagePath = join(root, 'package.cab');
  const packageUrl = 'https://catalog.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/6aa930cb-ce0c-43bb-883a-5fa908915b4e/public/windows11.0-kb5045520-x64_db1a7d422be91f48a2740158f0bfb18f1e26eacc.cab';
  const expected = 'a34deafa4164f5560519bbc2b83a9ef63ebfd1b152140e37715016e06dfe1b03';
  let packageCacheHit = false;
  let packageBytes: Buffer;
  try {
    if ((await stat(packagePath)).size > 10_000_000) throw new WinbinError('RESOURCE_LIMIT', 'Package cache too large');
    packageBytes = await readFile(packagePath);
    packageCacheHit = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    packageBytes = await download(packageUrl, 10_000_000, 60_000);
    if (sha256(packageBytes) !== expected) throw new WinbinError('INTEGRITY_FAILURE', 'Package digest mismatch');
    await writeFile(packagePath, packageBytes, { flag: 'wx', mode: 0o600 });
  }
  if (sha256(packageBytes) !== expected) throw new WinbinError('INTEGRITY_FAILURE', 'Package cache digest mismatch');
  const worker = fileURLToPath(new URL('./parse-package.js', import.meta.url));
  const compiledRoot = fileURLToPath(new URL('../', import.meta.url));
  const parse = async (action: 'metadata' | 'artifact') => {
    const { stdout } = await run(process.execPath, [
      '--permission', `--allow-fs-read=${compiledRoot}`, `--allow-fs-read=${packagePath}`,
      '--max-old-space-size=96', '--disable-proto=throw', '--disallow-code-generation-from-strings',
      worker, packagePath, action,
    ], { timeout: 15_000, maxBuffer: action === 'metadata' ? 32768 : 1024 * 1024, encoding: 'buffer',
      env: { ...process.env, NODE_OPTIONS: '' }, windowsHide: true });
    return stdout;
  };
  const metadata = JSON.parse((await parse('metadata')).toString('utf8'));
  const candidate: Candidate = {
    id: `sha256:${metadata.selected.observed.sha256}`,
    filename: metadata.selected.filename,
    expected: metadata.selected.observed,
    packageSha256: expected,
  };
  // Do not repeat the known digest-mismatch experiment without a changed hypothesis.
  const symbolAttempt = { state: 'not_attempted', priorEvidence: 'docs/development/RESEARCH.md#e-m1-01',
    reason: 'Known symbol raw-digest mismatch; package-origin acquisition is explicitly selected' };
  const packageSource = {
    provider: 'microsoft-update-catalog' as const,
    origin: packageUrl,
    fetch: async (maxBytes: number) => {
      const bytes = await parse('artifact');
      if (bytes.length > maxBytes) throw new WinbinError('RESOURCE_LIMIT', 'Selected artifact exceeds cache budget');
      return bytes;
    },
  };
  const first = await acquireFromSource(candidate, join(root, 'package-cache-v1'), packageSource);
  const repeat = await acquireFromSource(candidate, join(root, 'package-cache-v1'), packageSource);
  const portable = ({ path: _privatePath, ...result }: typeof first) => result;
  const report = {
    experiment: 'E-M1-01', schemaVersion: 1, observedAt: new Date().toISOString(),
    generatorRevision: (await run('git', ['rev-parse', 'HEAD'], { windowsHide: true })).stdout.trim(),
    workingTreeDirty: (await run('git', ['status', '--porcelain'], { windowsHide: true })).stdout.length !== 0,
    node: process.version, packageUrl, packageCacheHit, metadata, candidate,
    symbolAttempt,
    packageAcquisition: portable(first), repeatAcquisition: portable(repeat),
    elapsedMs: Math.round(performance.now() - started), parentMaxRssKiB: process.resourceUsage().maxRSS,
    payloadDiskBytes: packageBytes.length + metadata.selected.rawBytes,
    resourceLimits: { packageDownloadBytes: 10_000_000, packageDeadlineMs: 60_000,
      parserDeadlineMs: 15_000, parserOldSpaceMiB: 96, parserOutputBytes: 1024 * 1024,
      cabExpandedBytes: 64 * 1024 * 1024, cabFiles: 512, cabFolders: 64, cabBlocks: 2048,
      cacheBytes: 64 * 1024 * 1024, cacheObjects: 16, symbolProbeCount: 0 },
    limitations: ['package_adapter_uses_verified_local_package', 'single_package_only', 'no_historical_coverage',
      'no_OS_memory_or_disk_quota', 'max_RSS_is_per_process', 'payload_disk_excludes_filesystem_allocation_and_evidence_JSON'],
  };
  await writeFile(join(root, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}
