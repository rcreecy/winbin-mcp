// Digest preparation only. This process has no signing token permissions, API transport or upload operation.
import { execFile } from 'node:child_process';
import { appendFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { safeRoot } from '../src/acquisition.js';
import { decodeCheckpoint, encodeCheckpoint } from '../src/checkpoint.js';
import { WinbinError } from '../src/errors.js';
import { publishPreviewBytes, readRegularFile } from '../src/preview-files.js';
import { decodePublicationManifest, validatePublicationCandidate } from '../src/publication-manifest.js';
import { preparePublication } from '../src/publication-preparation.js';
import { buildLocalBundle } from '../src/shard.js';
import { checkV2SigningInputs, requireV2SigningWorkflow } from '../src/v2-signing.js';

async function sourceFile(relative: string, maximum: number): Promise<Buffer> {
  const path = fileURLToPath(new URL(relative, import.meta.url));
  return readRegularFile(join(await safeRoot(dirname(path)), basename(path)), maximum);
}

if (process.argv.slice(2).join(' ') !== '--github-actions') {
  console.error('Opt-in required: m4-v2-subject.js --github-actions (fixed reviewed-candidate workflow only).');
  process.exitCode = 2;
} else {
  try {
    const revision = (await promisify(execFile)('git', ['rev-parse', 'HEAD'],
      { timeout: 5000, maxBuffer: 4096, windowsHide: true })).stdout.trim();
    requireV2SigningWorkflow(process.env, revision);
    if ((await promisify(execFile)('git', ['status', '--porcelain'],
      { timeout: 5000, maxBuffer: 16384, windowsHide: true })).stdout.length !== 0) {
      throw new WinbinError('INTEGRITY_FAILURE', 'V2 subject requires a clean checked-out source revision.');
    }
    const input = checkV2SigningInputs({ reviewJson: process.env.WINBIN_REVIEW_JSON,
      approvedReviewSha256: process.env.WINBIN_APPROVED_REVIEW_SHA256,
      releaseId: process.env.WINBIN_RELEASE_ID, shardAssetId: process.env.WINBIN_SHARD_ASSET_ID }, revision);
    const evidence = JSON.parse((await sourceFile('../../docs/development/evidence/m3-hosted-maintenance.json', 32768)).toString('utf8'));
    if (!evidence || evidence.experiment !== 'E-M3-03' || !evidence.durableState ||
        evidence.sourceRevision !== evidence.durableState.checkpoint?.sourceRevision) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Invalid fixed metadata source evidence.');
    }
    const checkpoint = decodeCheckpoint(encodeCheckpoint(evidence.durableState.checkpoint));
    const root = await safeRoot(resolve('.local/m4/v2-reviewed-preflight'));
    const local = await buildLocalBundle(checkpoint, join(root, 'scratch'), revision);
    const documents = new Map<string, Buffer>([
      ['LICENSE-DATABASE.txt', await sourceFile('../../LICENSES/ODC-By-1.0.txt', 65536)],
      ['LICENSE-DOCUMENTATION.txt', await sourceFile('../../LICENSES/CC-BY-4.0.txt', 65536)],
      ['NOTICE.txt', await sourceFile('../../NOTICE', 65536)],
      ['CITATION.cff', await sourceFile('../../CITATION.cff', 65536)], ['rights-review.json', input.reviewBytes],
    ]);
    const prepared = await preparePublication(local, documents, input.binding, join(root, 'check'), input.approvedReviewSha256);
    const manifestBytes = prepared.assets.get('catalog.json')!;
    await publishPreviewBytes(await safeRoot(join(root, 'preview')), `catalog-${prepared.signingSubject.sha256}.json`, manifestBytes);
    const manifest = decodePublicationManifest(manifestBytes);
    // Preview I/O may outlast eligibility. Publish no signing output until the fresh final check passes.
    validatePublicationCandidate(manifestBytes, documents, input.approvedReviewSha256, new Date().toISOString());
    await appendFile(process.env.GITHUB_OUTPUT!, `sha256=${prepared.signingSubject.sha256}\nsubject_name=catalog.json\n`);
    console.log(JSON.stringify({ profile: 'v2-reviewed-candidate', sourceRevision: revision,
      manifestSha256: prepared.signingSubject.sha256, datasetSha256: manifest.datasetSha256,
      reviewSha256: input.approvedReviewSha256, generation: 1, publication: 'candidate-only',
      actualReleaseVerified: false, releasePublicationAuthorized: false,
      engines: { node: process.version, sqlite: process.versions.sqlite, zlib: process.versions.zlib } }));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, code: error instanceof WinbinError ? error.code : 'INTERNAL',
      message: 'Reviewed v2 subject preparation failed; no valid signing output was emitted.' }));
    process.exitCode = 1;
  }
}
