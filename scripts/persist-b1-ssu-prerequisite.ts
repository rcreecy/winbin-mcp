import { join } from 'node:path';
import { safeRoot } from '../src/acquisition.js';
import { inspectCabLayout } from '../src/cab.js';
import { WinbinError } from '../src/errors.js';
import { readHistoricalPackage } from '../src/historical-input.js';
import { HistoricalLedger, historicalStructuralPackageId, retainedServicingStackReason } from '../src/historical-ledger.js';
import { readHistoricalPackageManifest, readHistoricalPackageManifestDocument } from '../src/historical-manifest.js';
import type { HistoricalPackageManifest } from '../src/historical-manifest.js';
import { assertHistoricalDrivePath } from '../src/retained-evidence-file.js';

function endpointId(manifest: HistoricalPackageManifest): string {
  const { descriptor, context } = manifest;
  return historicalStructuralPackageId({ packageSha256: descriptor.sha256, upstreamPackageId: descriptor.packageId,
    updateId: descriptor.updateId, upstreamRevision: descriptor.revision, sourceUrl: descriptor.sourceUrl,
    sourceEvidenceSha256: context.sourceEvidenceSha256 }, manifest.schemaVersion === 2 ? manifest.container : null);
}

try {
  const [ledgerPath, sourcePath, sourceSha256, targetPath, targetSha256, packageRoot, mode, ...extra] = process.argv.slice(2);
  const readAdmitted = packageRoot === '--read-admitted';
  if (!ledgerPath || !sourcePath || !sourceSha256 || !targetPath || !targetSha256 || !packageRoot || extra.length ||
      (mode !== undefined && (readAdmitted || mode !== '--inspect-layout'))) {
    throw new WinbinError('INVALID_INPUT', 'Usage: persist-b1-ssu-prerequisite <ledger.sqlite> <admitted-source-manifest.json> <source-manifest-sha256> <target-manifest.json> <target-manifest-sha256> <retained-member-root> [--inspect-layout] or --read-admitted in place of the member root');
  }
  const source = readHistoricalPackageManifest(sourcePath, sourceSha256);
  const target = readHistoricalPackageManifestDocument(targetPath, targetSha256);
  if (source.schemaVersion !== 2 || target.schemaVersion !== 2 ||
      source.prerequisites.status !== 'declared' || target.context.kb === null ||
      !source.prerequisites.ids.includes(target.context.kb) ||
      source.context.product !== target.context.product || source.context.branch !== target.context.branch ||
      source.context.architecture !== target.context.architecture) {
    throw new WinbinError('INVALID_INPUT', 'A reviewed source manifest must declare the retained servicing-stack update in the same product scope.');
  }
  let bytes: Buffer | null = null;
  if (!readAdmitted) {
    assertHistoricalDrivePath(packageRoot);
    const retainedRoot = await safeRoot(packageRoot, { createMissing: false });
    bytes = readHistoricalPackage(join(retainedRoot, target.packageFile), target.descriptor.size, target.descriptor.sha256);
  }
  if (mode === undefined && !readAdmitted) {
    const reader = new HistoricalLedger(ledgerPath, { readOnly: true });
    try { reader.checkRetainedServicingStackAdmission(source.descriptor.sha256, source.context.sourceEvidenceSha256, target); }
    finally { reader.close(); }
  }
  const ledger = new HistoricalLedger(ledgerPath, { readOnly: readAdmitted || mode === '--inspect-layout' });
  try {
    if (readAdmitted || mode === '--inspect-layout') {
      const fromId = endpointId(source), toId = endpointId(target);
      const reason = retainedServicingStackReason(target.context.kb);
      const edge = ledger.readExactDependency(source.descriptor.sha256, source.context.sourceEvidenceSha256, {
        type: 'metadata', status: 'corroborated', fromPackageId: fromId, toPackageId: toId,
        targetPackageSha256: target.descriptor.sha256, targetSourceEvidenceSha256: target.context.sourceEvidenceSha256,
        architecture: target.context.architecture, build: target.context.build, language: null, branch: target.context.branch, reason,
      });
      if (!edge) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Readback requires one exact corroborated servicing-stack dependency.');
      if (edge.evidenceSha256 !== target.context.sourceEvidenceSha256) {
        throw new WinbinError('INTEGRITY_FAILURE', 'Recorded servicing-stack dependency evidence does not match the reviewed manifest.');
      }

      if (bytes === null) {
        process.stdout.write(JSON.stringify(edge) + '\n');
      } else {
        if (bytes.length < 36 || bytes.toString('ascii', 0, 4) !== 'MSCF') throw new WinbinError('INTEGRITY_FAILURE', 'Missing retained CAB header.');
        const bodyBytes = bytes.readUInt32LE(8);
        if (bodyBytes < 36 || bodyBytes > bytes.length) throw new WinbinError('INTEGRITY_FAILURE', 'CAB body exceeds the verified package envelope.');
        const layout = inspectCabLayout(bytes.subarray(0, bodyBytes));
        const manifests = layout.files.filter(file => file.name.toLowerCase() === '_manifest_.cix.xml');
        process.stdout.write(JSON.stringify({ schemaVersion: 1, profile: 'retained-ssu-cab-layout-v1', edgeId: edge.id,
          inputSha256: target.descriptor.sha256, inputBytes: bytes.length, bodyBytes, unresolvedTrailerBytes: bytes.length - bodyBytes,
          fileCount: layout.files.length, folderCompressionCodes: layout.folderCompressionCodes, declaredExpandedBytes: layout.expandedBytes,
          declaredManifest: manifests[0] ?? null, semanticExtraction: false }) + '\n');
      }
    } else if (bytes !== null) {
      const edge = ledger.admitRetainedServicingStack(source.descriptor.sha256, source.context.sourceEvidenceSha256, target, bytes);
      process.stdout.write(JSON.stringify(edge) + '\n');
    }
  } finally {
    ledger.close();
  }
} catch (error) {
  const failure = error instanceof WinbinError ? error : new WinbinError('INTEGRITY_FAILURE', 'Servicing-stack prerequisite could not be handled safely.');
  console.error(JSON.stringify({ code: failure.code, message: failure.message }));
  process.exitCode = 1;
}
