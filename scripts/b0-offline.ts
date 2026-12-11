// B0 only: existing fixed package, no downloader, one read-only parser process and one durable writer.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, open, readFile, statfs, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { safeRoot } from '../src/acquisition.js';
import { HistoricalLedger } from '../src/historical-ledger.js';
import type { HistoricalObservation } from '../src/historical-ledger.js';
import { readHistoricalPackage } from '../src/historical-input.js';
import type { HistoricalPackageResult } from '../src/historical-package.js';
import type { HistoricalStructuralResult } from '../src/historical-package.js';
import { admitHistoricalPackageResult } from '../src/historical-result.js';
import { admitHistoricalStructuralResult } from '../src/historical-structural.js';
import { assertB0StructuralResultBounds, historicalManifestContext, readHistoricalPackageManifest } from '../src/historical-manifest.js';
import { packageIdentity, parseKnownPackage } from '../src/package-source.js';
import { parserWorkerEnvironment } from '../src/worker-environment.js';
import { WinbinError } from '../src/errors.js';

const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const artifactSha256 = '53395103ac4eccd6174c371d8d397233a7fbf1f440cd206807271703bd1f4160';
const profiles = ['--structural', '--structural-intelligence', '--structural-debug', '--structural-version', '--structural-load-configuration', '--structural-signed-envelope', '--structural-similarity', '--structural-checksum'] as const;
const args = process.argv.slice(2);
if (args.length >= 3 && args.length <= 6 && args[0] === '--offline') {
  let profile: typeof profiles[number] | undefined;
  let manifestPath: string | undefined;
  for (let index = 3; index < args.length; index++) {
    const value = args[index];
    if (profiles.includes(value as typeof profiles[number]) && !profile) profile = value as typeof profiles[number];
    else if (value === '--manifest' && !manifestPath && args[index + 1]) manifestPath = resolve(args[++index]!);
    else { console.error('Usage: native B0 supervisor required; --offline <existing-package-root> <construction-root> [profile] [--manifest <path>]'); process.exitCode = 2; }
  }
  if (process.exitCode) process.exit();
  if (manifestPath && !profile) throw new WinbinError('UNSUPPORTED', 'A package manifest requires a structural B0 profile.');
  // Supervisor assigns this process to its bounded native job before releasing this barrier.
  const input = createInterface({ input: process.stdin, terminal: false });
  const line = await new Promise<string>(resolveLine => { input.once('line', resolveLine); input.once('close', () => resolveLine('')); });
  input.close();
  if (line !== 'B0-JOB-ASSIGNED') throw new WinbinError('UNSUPPORTED', 'Run B0 through the reviewed native resource supervisor.');
  const started = performance.now(), cpu = process.cpuUsage();
  const packageRoot = await safeRoot(args[1]!), root = await safeRoot(args[2]!);
  const manifest = manifestPath ? readHistoricalPackageManifest(manifestPath) : undefined;
  const descriptor = manifest?.descriptor ?? { schemaVersion: 1 as const, packageId: null, updateId: packageIdentity.updateId,
    revision: null, sourceUrl: packageIdentity.url, sha256: packageIdentity.sha256, size: 9333093 };
  const structural = Boolean(profile);
  const intelligence = profile === '--structural-intelligence';
  const debug = profile === '--structural-debug';
  const version = profile === '--structural-version';
  const loadConfiguration = profile === '--structural-load-configuration';
  const signedEnvelope = profile === '--structural-signed-envelope';
  const similarity = profile === '--structural-similarity';
  const checksum = profile === '--structural-checksum';
  const capacity = await statfs(root);
  if (capacity.bavail * capacity.bsize < 26 * 1024 ** 3) throw new WinbinError('RESOURCE_LIMIT', 'B0 needs its 2 GiB reservation plus 24 GiB free-space floor.');
  const lockPath = join(root, '.b0.lock');
  const lock = await open(lockPath, 'wx', 0o600).catch(() => { throw new WinbinError('RESOURCE_LIMIT', 'B0 is locked; inspect stopped processes and retained state before recovery.'); });
  const lockIdentity = await lock.stat();
  let ledger: HistoricalLedger | undefined;
  try {
    const packagePath = join(packageRoot, manifest?.packageFile ?? 'package.cab');
    const verificationStart = performance.now(); readHistoricalPackage(packagePath, descriptor.size, descriptor.sha256);
    const verificationMs = performance.now() - verificationStart;
    const modules = [
      'b0-offline.js', 'b0-package.js', 'parse-package.js',
      '../src/historical-input.js', '../src/historical-package.js', '../src/historical-manifest.js',
      '../src/historical-result.js', '../src/historical-structural.js', '../src/historical-ledger.js',
      '../src/historical-assembly-manifest.js', '../src/historical-inventory.js',
      '../src/cab.js', '../src/pe.js', '../src/pe-checksum.js', '../src/pe-similarity.js',
      '../src/package-source.js', '../src/download.js', '../src/acquisition.js',
      '../src/errors.js', '../src/worker-environment.js',
    ];
    const implementation = await Promise.all(modules.map(async module => ({ module, sha256: hash(await readFile(new URL(module, import.meta.url))) })));
    const implementationRuntime = { node: process.version, lockSha256: hash(await readFile(new URL('../../package-lock.json', import.meta.url))) };
    const extractorSha256 = hash(JSON.stringify({ modules: implementation, ...implementationRuntime }));
    const configurationSha256 = hash(JSON.stringify({ profile: 'cab-selected-pe-v1', selectedFilename: 'compatctrl.dll' }));
    const structuralProfile = checksum ? 'cab-structural-v8' : similarity ? 'cab-structural-v7' : signedEnvelope ? 'cab-structural-v6' : loadConfiguration ? 'cab-structural-v5' : version ? 'cab-structural-v4' : debug ? 'cab-structural-v3' : intelligence ? 'cab-structural-v2' : 'cab-structural-v1';
    const structuralConfigurationSha256 = hash(JSON.stringify({ profile: structuralProfile, eligibleExtensions: ['.cpl', '.dll', '.exe', '.ocx', '.scr', '.sys'], maxBytes: 32 * 1024 * 1024 }));
    const sourceEvidenceSha256 = manifest?.context.sourceEvidenceSha256 ?? hash(await readFile('docs/development/evidence/m1-package-first.json'));
    const structuralContext = manifest ? historicalManifestContext(manifest, extractorSha256, structuralConfigurationSha256) : { packageSha256: descriptor.sha256, packageSize: descriptor.size, upstreamPackageId: descriptor.packageId, updateId: descriptor.updateId, upstreamRevision: descriptor.revision,
      sourceUrl: descriptor.sourceUrl, sourceEvidenceSha256, product: 'Windows 11', branch: '24H2', architecture: 'x64', build: null, kb: 'KB5045520', extractorSha256, configurationSha256: structuralConfigurationSha256 };
    const expectedObservation: HistoricalObservation | null = manifest ? null : { packageSha256: descriptor.sha256, packageSize: descriptor.size, upstreamPackageId: null,
      updateId: descriptor.updateId, upstreamRevision: null, sourceUrl: descriptor.sourceUrl,
      sourceEvidenceSha256,
      product: 'Windows 11', branch: '24H2', architecture: 'x64', build: null, kb: 'KB5045520', filename: 'compatctrl.dll',
      artifactSha256, artifactSize: 198088, machine: 34404, timestamp: 3755329859, sizeOfImage: 188416, format: 'PE32+', extractorSha256, configurationSha256 };
    const databasePath = join(root, 'construction.sqlite');
    const dbStart = performance.now(); ledger = new HistoricalLedger(databasePath);
    const reusedStructuralOutcomes = structural ? ledger.reusableStructuralOutcomes(structuralContext) : null;
    const reused = structural ? reusedStructuralOutcomes !== null : expectedObservation ? ledger.canReuse(expectedObservation) : false;
    let result: HistoricalPackageResult | null = null;
    let structuralResult: HistoricalStructuralResult | null = null;
    let baseline: unknown = null;
    let databaseMs = performance.now() - dbStart;
    if (!reused) {
      const attempt = ledger.reserve(descriptor.sha256);
      // Legacy feasibility adapter is unchanged and remains the independent regression reference.
      if (!structural) baseline = JSON.parse((await parseKnownPackage(packageRoot, 'metadata')).toString('utf8')) as unknown;
      const script = fileURLToPath(new URL('b0-package.js', import.meta.url)), compiled = fileURLToPath(new URL('../', import.meta.url));
      const dependencies = resolve(compiled, '..', 'node_modules');
      const childArgs = ['--permission', `--allow-fs-read=${compiled}`, `--allow-fs-read=${dependencies}`, `--allow-fs-read=${packagePath}`, ...(manifestPath ? [`--allow-fs-read=${manifestPath}`] : []), '--max-old-space-size=96', '--disable-proto=throw', '--disallow-code-generation-from-strings', script, packagePath];
      if (structural) childArgs.push(checksum ? '--structural-checksum' : similarity ? '--structural-similarity' : signedEnvelope ? '--structural-signed-envelope' : loadConfiguration ? '--structural-load-configuration' : version ? '--structural-version' : debug ? '--structural-debug' : intelligence ? '--structural-intelligence' : '--structural', ...(manifestPath ? ['--manifest', manifestPath] : []));
      const output = await promisify(execFile)(process.execPath, childArgs,
      { timeout: 15000, maxBuffer: intelligence || debug || version || loadConfiguration || signedEnvelope || similarity || checksum ? 4 * 1024 * 1024 : 65536, windowsHide: true, env: parserWorkerEnvironment() });
      const persist = performance.now();
      if (structural) structuralResult = admitHistoricalStructuralResult(JSON.parse(output.stdout), descriptor, { allowNestedContainer: manifest?.schemaVersion === 2 });
      else result = admitHistoricalPackageResult(JSON.parse(output.stdout), descriptor, baseline);
      if (manifestPath) {
        const currentManifest = readHistoricalPackageManifest(manifestPath);
        if (JSON.stringify(currentManifest) !== JSON.stringify(manifest)) throw new WinbinError('INTEGRITY_FAILURE', 'Historical package manifest changed during worker execution.');
      }
      if (structural) {
        const structuralValue = structuralResult; if (!structuralValue) throw new WinbinError('INTEGRITY_FAILURE', 'Structural worker emitted no result.');
        assertB0StructuralResultBounds(structuralValue);
        ledger.commitStructural(attempt, structuralContext, structuralValue);
      }
      if (!structural) {
      // The fixed B0 reducer admits only the independently known raw identity, never worker-selected inputs.
      const selectedResult = result; if (!selectedResult) throw new WinbinError('INTEGRITY_FAILURE', 'B0 worker emitted no result.');
      const selected = selectedResult.selected;
      if (selectedResult.schemaVersion !== 1 || selectedResult.input.actualSha256 !== descriptor.sha256 || selectedResult.input.size !== descriptor.size ||
          selectedResult.profile.configurationSha256 !== configurationSha256 || selected.rawSha256 !== artifactSha256 || selected.rawBytes !== 198088 ||
          selected.filename !== 'compatctrl.dll' || selected.status !== 'observed-pe' || selected.pe?.sha256 !== artifactSha256) throw new WinbinError('INTEGRITY_FAILURE', 'B0 worker result differs from fixed input/identity constraints.');
      if (!expectedObservation) throw new WinbinError('INTEGRITY_FAILURE', 'Legacy B0 observation context is missing.');
      ledger.commit(attempt, { ...expectedObservation, artifactSize: selected.rawBytes, machine: selected.pe.machine, timestamp: selected.pe.timestamp,
        sizeOfImage: selected.pe.sizeOfImage, format: selected.pe.format });
      }
      databaseMs += performance.now() - persist;
    }
    const summary = ledger.summary(); const structuralSummary = structural ? ledger.structuralSummary() : undefined; ledger.close(); ledger = undefined;
    const inventory = structuralResult?.inventory;
    const structuralOutcomes = inventory ? {
      observedMembers: inventory.eligibleMembers - inventory.unsupportedMembers - inventory.malformedMembers,
      unsupportedMembers: inventory.unsupportedMembers,
      malformedMembers: inventory.malformedMembers,
      coverage: inventory.coverage,
    } : reusedStructuralOutcomes ?? undefined;
    const databaseBytes = (await lstat(databasePath)).size;
    const usage = process.cpuUsage(cpu);
    const limitations = [...(manifest ? ['manifest_source_evidence_is_a_bound_declaration_not_upstream_authentication', 'historical_pair_requires_an_independent_second_observation'] : ['one-small-Setup-DU-not-historical-pair']),
      ...(descriptor.revision === null ? ['build-and-package-revision-unknown'] : []), 'signature-trailer-manifest-semantics-unverified',
      'no-new-field-rights-or-publication-approval', 'database-cost-is-one-small-sample', 'deferred-fields-require-future-reacquisition', 'native-job-metrics-reported-separately'];
    console.log(JSON.stringify({ experiment: 'B0-OFFLINE', schemaVersion: 1, networkRequests: 0, payloadDownloads: 0,
      packageSha256: descriptor.sha256, artifactSha256: structural ? null : artifactSha256, sourceRevision: process.env.B0_SOURCE_REVISION ?? null,
      manifest: manifest ? { schemaVersion: manifest.schemaVersion, packageFile: manifest.packageFile, descriptor: manifest.descriptor, context: manifest.context, prerequisites: manifest.prerequisites, ...(manifest.schemaVersion === 2 ? { container: manifest.container } : {}) } : null,
      extractorSha256, implementation, implementationRuntime, reused, workerRuns: reused ? 0 : structural ? 1 : 2, mode: checksum ? 'structural-checksum' : similarity ? 'structural-similarity' : signedEnvelope ? 'structural-signed-envelope' : loadConfiguration ? 'structural-load-configuration' : version ? 'structural-version' : debug ? 'structural-debug' : intelligence ? 'structural-intelligence' : structural ? 'structural' : 'selected-pe', summary,
      structuralSummary, structuralOutcomes, databaseBytes, databaseMs,
      packageVerificationMs: verificationMs, wallMs: performance.now() - started,
      coordinatorCpuMicros: usage.user + usage.system, result: structural ? structuralResult : result, baseline,
      limitations }));
  } finally {
    ledger?.close();
    await lock.close();
    const present = await lstat(lockPath);
    await (async () => {
      if (present.isSymbolicLink() || !present.isFile() || present.ino !== lockIdentity.ino || present.dev !== lockIdentity.dev) throw new WinbinError('INTEGRITY_FAILURE', 'B0 lock changed; retained for inspection.');
      await unlink(lockPath);
    })();
  }
} else {
  console.error('Usage: native B0 supervisor required; --offline <existing-package-root> <construction-root>'); process.exitCode = 2;
}
