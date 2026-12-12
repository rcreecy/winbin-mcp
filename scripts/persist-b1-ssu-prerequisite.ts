import { join } from 'node:path';
import { safeRoot } from '../src/acquisition.js';
import { inspectCabLayout } from '../src/cab.js';
import { WinbinError } from '../src/errors.js';
import { readHistoricalPackage } from '../src/historical-input.js';
import { HistoricalLedger, historicalStructuralPackageId, retainedServicingStackReason } from '../src/historical-ledger.js';
import { readHistoricalPackageManifest, readHistoricalPackageManifestDocument } from '../src/historical-manifest.js';
import type { HistoricalPackageManifest } from '../src/historical-manifest.js';

function endpointId(manifest: HistoricalPackageManifest): string {
  const { descriptor, context } = manifest;
  return historicalStructuralPackageId({ packageSha256: descriptor.sha256, upstreamPackageId: descriptor.packageId,
    updateId: descriptor.updateId, upstreamRevision: descriptor.revision, sourceUrl: descriptor.sourceUrl,
    sourceEvidenceSha256: context.sourceEvidenceSha256 }, manifest.schemaVersion === 2 ? manifest.container : null);
}

const [ledgerPath, sourcePath, targetPath, packageRoot, mode, ...extra] = process.argv.slice(2);
if (!ledgerPath || !sourcePath || !targetPath || !packageRoot || (mode !== undefined && mode !== '--inspect-layout') || extra.length) {
  throw new Error('Usage: persist-b1-ssu-prerequisite <ledger.sqlite> <admitted-source-manifest.json> <target-manifest.json> <retained-member-root> [--inspect-layout]');
}
const source = readHistoricalPackageManifest(sourcePath);
const target = readHistoricalPackageManifestDocument(targetPath);
if (source.schemaVersion !== 2 || target.schemaVersion !== 2 ||
    source.prerequisites.status !== 'declared' || target.context.kb === null ||
    !source.prerequisites.ids.includes(target.context.kb) ||
    source.context.product !== target.context.product || source.context.branch !== target.context.branch ||
    source.context.architecture !== target.context.architecture) {
  throw new Error('A reviewed source manifest must declare the retained servicing-stack update in the same product scope.');
}
const bytes = readHistoricalPackage(join(await safeRoot(packageRoot), target.packageFile), target.descriptor.size, target.descriptor.sha256);
if (mode === undefined) {
  const reader = new HistoricalLedger(ledgerPath, { readOnly: true });
  try { reader.checkRetainedServicingStackAdmission(source.descriptor.sha256, source.context.sourceEvidenceSha256, target); }
  finally { reader.close(); }
}
const ledger = new HistoricalLedger(ledgerPath, { readOnly: mode === '--inspect-layout' });
try {
  if (mode === '--inspect-layout') {
    const fromId = endpointId(source), toId = endpointId(target);
    const reason = retainedServicingStackReason(target.context.kb);
    const edges = ledger.dependenciesForPackage(source.descriptor.sha256, source.context.sourceEvidenceSha256)
      .filter(edge => edge.type === 'metadata' && edge.status === 'corroborated' && edge.fromPackageId === fromId && edge.toPackageId === toId &&
        edge.targetPackageSha256 === target.descriptor.sha256 && edge.targetSourceEvidenceSha256 === target.context.sourceEvidenceSha256 &&
        edge.architecture === target.context.architecture && edge.build === target.context.build && edge.branch === target.context.branch &&
        edge.reason === reason);
    if (edges.length !== 1) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'CAB layout requires one exact corroborated servicing-stack dependency.');
    if (bytes.length < 36 || bytes.toString('ascii', 0, 4) !== 'MSCF') throw new WinbinError('INTEGRITY_FAILURE', 'Missing retained CAB header.');
    const bodyBytes = bytes.readUInt32LE(8);
    if (bodyBytes < 36 || bodyBytes > bytes.length) throw new WinbinError('INTEGRITY_FAILURE', 'CAB body exceeds the verified package envelope.');
    const layout = inspectCabLayout(bytes.subarray(0, bodyBytes));
    const manifests = layout.files.filter(file => file.name.toLowerCase() === '_manifest_.cix.xml');
    process.stdout.write(JSON.stringify({ schemaVersion: 1, profile: 'retained-ssu-cab-layout-v1', edgeId: edges[0]!.id,
      inputSha256: target.descriptor.sha256, inputBytes: bytes.length, bodyBytes, unresolvedTrailerBytes: bytes.length - bodyBytes,
      fileCount: layout.files.length, folderCompressionCodes: layout.folderCompressionCodes, declaredExpandedBytes: layout.expandedBytes,
      declaredManifest: manifests[0] ?? null, semanticExtraction: false }) + '\n');
  } else {
    const edge = ledger.admitRetainedServicingStack(source.descriptor.sha256, source.context.sourceEvidenceSha256, target, bytes);
    process.stdout.write(JSON.stringify(edge) + '\n');
  }
} finally {
  ledger.close();
}
