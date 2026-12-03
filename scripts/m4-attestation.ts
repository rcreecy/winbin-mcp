// Developer-only genuine build-attestation proof. No release, acquisition or runtime sync transport.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { safeRoot } from '../src/acquisition.js';
import { decodeSnappyBundle, downloadAttestationBundle } from '../src/attestation-source.js';
import { decodeCatalog, encodeCatalog } from '../src/catalog.js';
import { decodeCheckpoint, encodeCheckpoint } from '../src/checkpoint.js';
import { WinbinError } from '../src/errors.js';
import { readRegularFile } from '../src/preview-files.js';
import { trustedRootSha256, verifyCatalogOffline, verifyUnpublishedCatalogOffline } from '../src/provenance.js';
import { buildLocalBundle } from '../src/shard.js';

const run = promisify(execFile);
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const args = process.argv.slice(2);
const subject = args.length === 1 && args[0] === '--subject';
const verify = args.length === 3 && args[0] === '--live' && args[1] === '--run' && /^[1-9][0-9]{0,19}$/.test(args[2]!);

async function managedFile(path: string, maximum: number): Promise<Buffer> {
  const parent = await safeRoot(dirname(path));
  return readRegularFile(join(parent, basename(path)), maximum);
}
async function api(path: string, maxBuffer: number): Promise<unknown> {
  const response = await run('gh', ['api', '--hostname', 'github.com', '-H', 'X-GitHub-Api-Version: 2026-03-10',
    `repos/rcreecy/winbin-mcp/${path}`], { timeout: 15000, maxBuffer, windowsHide: true });
  return JSON.parse(response.stdout);
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function rejected(code: string) {
  return (error: unknown) => error instanceof WinbinError && error.code === code;
}

if (!subject && !verify) {
  console.error('Opt-in required: m4-attestation.js --subject | --live --run <successful-main-provenance-run-id>');
  process.exitCode = 2;
} else {
  try {
    const root = await safeRoot(resolve('.local/m4'));
    if (subject) {
      const proof = JSON.parse((await managedFile(join(root, 'report.json'), 32768)).toString('utf8'));
      if (!record(proof) || proof.experiment !== 'E-M4-01' || proof.workingTreeDirty !== false ||
          proof.publication !== 'unpublished' || typeof proof.catalogSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(proof.catalogSha256)) {
        throw new WinbinError('INTEGRITY_FAILURE', 'Attestation subject requires a clean unpublished metadata build.');
      }
      const revision = (await run('git', ['rev-parse', 'HEAD'], { timeout: 5000, maxBuffer: 4096, windowsHide: true })).stdout.trim();
      const bytes = await managedFile(join(root, 'preview', `catalog-${proof.catalogSha256}.json`), 65536);
      const catalog = decodeCatalog(bytes);
      if (digest(bytes) !== proof.catalogSha256 || proof.generatorRevision !== revision ||
          catalog.generator.revision !== revision || catalog.publication.state !== 'unpublished') {
        throw new WinbinError('INTEGRITY_FAILURE', 'Attestation subject differs from its exact source and metadata build.');
      }
      if (process.env.GITHUB_ACTIONS === 'true') {
        if (process.env.GITHUB_REPOSITORY_ID !== '1480954989' || process.env.GITHUB_REF !== 'refs/heads/main' ||
            process.env.GITHUB_SHA !== revision || !process.env.GITHUB_OUTPUT) {
          throw new WinbinError('INTEGRITY_FAILURE', 'Unexpected attestation workflow identity.');
        }
        await appendFile(process.env.GITHUB_OUTPUT, `sha256=${proof.catalogSha256}\n`);
      }
      console.log(JSON.stringify({ catalogSha256: proof.catalogSha256, sourceRevision: revision, publication: 'unpublished' }));
    } else {
      const metadata = await api(`actions/runs/${args[2]!}`, 65536);
      if (!record(metadata) || metadata.status !== 'completed' || metadata.conclusion !== 'success' ||
          metadata.path !== '.github/workflows/publish-data.yml' || metadata.head_branch !== 'main' ||
          metadata.event !== 'workflow_dispatch' || !record(metadata.repository) || metadata.repository.id !== 1480954989 ||
          !Number.isSafeInteger(metadata.run_attempt) || (metadata.run_attempt as number) < 1 || (metadata.run_attempt as number) > 999999 ||
          typeof metadata.head_sha !== 'string' || !/^[a-f0-9]{40}$/.test(metadata.head_sha)) {
        throw new WinbinError('INTEGRITY_FAILURE', 'Expected a successful manual main-branch metadata provenance run.');
      }
      const sourcePath = fileURLToPath(new URL('../../docs/development/evidence/m3-hosted-maintenance.json', import.meta.url));
      const source = JSON.parse((await managedFile(sourcePath, 32768)).toString('utf8'));
      if (!record(source) || source.experiment !== 'E-M3-03' || !record(source.durableState)) {
        throw new WinbinError('INTEGRITY_FAILURE', 'Invalid fixed metadata source evidence.');
      }
      const checkpoint = decodeCheckpoint(encodeCheckpoint(source.durableState.checkpoint));
      if (source.sourceRevision !== checkpoint.sourceRevision) throw new WinbinError('INTEGRITY_FAILURE', 'Source metadata revision mismatch.');
      const started = performance.now();
      const local = await buildLocalBundle(checkpoint, join(root, 'genuine-build-scratch'), metadata.head_sha);
      const catalogHash = digest(local.catalogBytes);
      const response = await api(`attestations/sha256:${catalogHash}?per_page=4`, 2 * 1024 * 1024);
      if (!record(response) || !Array.isArray(response.attestations) || response.attestations.length < 1 || response.attestations.length > 4) {
        throw new WinbinError('INTEGRITY_FAILURE', 'No bounded genuine attestation set for the reproduced catalog.');
      }
      const lines: string[] = [];
      let totalBundleBytes = 0;
      for (const item of response.attestations) {
        if (!record(item) || item.repository_id !== 1480954989 || typeof item.bundle_url !== 'string') {
          throw new WinbinError('INTEGRITY_FAILURE', 'Missing fixed-repository attestation bundle location.');
        }
        const fetched = decodeSnappyBundle(await downloadAttestationBundle(item.bundle_url), 1024 * 1024 - totalBundleBytes);
        let parsed: unknown;
        try { parsed = JSON.parse(fetched.toString('utf8')); }
        catch { throw new WinbinError('INTEGRITY_FAILURE', 'Malformed genuine attestation bundle.'); }
        if (!record(parsed)) throw new WinbinError('INTEGRITY_FAILURE', 'Invalid genuine attestation bundle.');
        const line = JSON.stringify(parsed);
        totalBundleBytes += Buffer.byteLength(line) + 1;
        if (totalBundleBytes >= 1024 * 1024) throw new WinbinError('RESOURCE_LIMIT', 'Genuine attestation set exceeds 1 MiB.');
        lines.push(line);
      }
      const bundle = Buffer.from(lines.join('\n') + '\n');
      if (bundle.length > 1024 * 1024) throw new WinbinError('RESOURCE_LIMIT', 'Genuine attestation bundle exceeds 1 MiB.');
      const roots = await managedFile(fileURLToPath(new URL('../../trust/github-2026-12-02.jsonl', import.meta.url)), 256 * 1024);
      const invocation = `https://github.com/rcreecy/winbin-mcp/actions/runs/${args[2]!}/attempts/${metadata.run_attempt as number}`;
      const receipt = await verifyUnpublishedCatalogOffline(local.catalogBytes, bundle, roots, join(root, 'genuine-verifier-scratch'), invocation);
      const changed = decodeCatalog(local.catalogBytes); changed.generation++;
      await assert.rejects(verifyUnpublishedCatalogOffline(encodeCatalog(changed), bundle, roots,
        join(root, 'genuine-verifier-scratch'), invocation), rejected('INTEGRITY_FAILURE'));
      const wrongAttempt = invocation.replace(/\/attempts\/[0-9]+$/, `/attempts/${metadata.run_attempt === 1 ? 2 : 1}`);
      await assert.rejects(verifyUnpublishedCatalogOffline(local.catalogBytes, bundle, roots,
        join(root, 'genuine-verifier-scratch'), wrongAttempt), rejected('INTEGRITY_FAILURE'));
      const corrupted = JSON.parse(lines[0]!) as Record<string, unknown>;
      if (!record(corrupted.dsseEnvelope) || !Array.isArray(corrupted.dsseEnvelope.signatures) ||
          !record(corrupted.dsseEnvelope.signatures[0]) || typeof corrupted.dsseEnvelope.signatures[0].sig !== 'string' ||
          corrupted.dsseEnvelope.signatures[0].sig.length === 0) throw new WinbinError('INTEGRITY_FAILURE', 'Missing genuine bundle signature.');
      const signature = corrupted.dsseEnvelope.signatures[0].sig;
      corrupted.dsseEnvelope.signatures[0].sig = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);
      await assert.rejects(verifyUnpublishedCatalogOffline(local.catalogBytes, Buffer.from(JSON.stringify(corrupted) + '\n'), roots,
        join(root, 'genuine-verifier-scratch'), invocation), rejected('INTEGRITY_FAILURE'));
      await assert.rejects(verifyCatalogOffline(local.catalogBytes, bundle, roots,
        join(root, 'genuine-verifier-scratch')), rejected('UNSUPPORTED'));
      const verifierRevision = (await run('git', ['rev-parse', 'HEAD'], { timeout: 5000, maxBuffer: 4096, windowsHide: true })).stdout.trim();
      if (!/^[a-f0-9]{40}$/.test(verifierRevision)) throw new WinbinError('INTEGRITY_FAILURE', 'Invalid verifier source revision.');
      const verifierWorkingTreeDirty = (await run('git', ['status', '--porcelain'], { timeout: 5000, maxBuffer: 65536, windowsHide: true })).stdout.length !== 0;
      console.log(JSON.stringify({ experiment: 'E-M4-03', observedAt: new Date().toISOString(),
        runId: args[2], runUrl: `https://github.com/rcreecy/winbin-mcp/actions/runs/${args[2]!}`,
        sourceRevision: metadata.head_sha, verifierRevision, verifierWorkingTreeDirty, verifiedRunInvocationURI: invocation,
        localEngines: { node: process.version, sqlite: process.versions.sqlite, zlib: process.versions.zlib },
        catalogSha256: catalogHash, bundleSha256: digest(bundle), bundleSize: bundle.length,
        trustedRootSha256, receipt, genuinePositiveBuildAttestationVerified: true, tamperedCanonicalCatalogRejected: true,
        wrongAttemptRejected: true, corruptedGenuineSignatureRejected: true,
        publishedCatalogGateRejectsBuild: true, publication: 'unpublished', syntheticPublicationFixture: false,
        elapsedMs: Math.round(performance.now() - started),
        limitations: ['Fixed GitHub API and bounded Azure bundle fetch preceded local verification; no OS network isolation was measured.',
          'No release or asset was created; immutable-publication and clean-client release acceptance remain unverified.',
          'Catalog reproduced on the recorded local engine profile; no Microsoft payload was downloaded or uploaded.'],
      }, null, 2));
    }
  } catch (error) {
    const safe = error instanceof WinbinError ? error : new WinbinError('INTERNAL', 'Metadata attestation experiment failed.');
    console.error(JSON.stringify(safe.toJSON())); process.exitCode = 1;
  }
}
