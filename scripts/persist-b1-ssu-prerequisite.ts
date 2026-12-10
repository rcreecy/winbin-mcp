import { join } from 'node:path';
import { safeRoot } from '../src/acquisition.js';
import { readHistoricalPackage } from '../src/historical-input.js';
import { HistoricalLedger } from '../src/historical-ledger.js';
import { readHistoricalPackageManifest, readHistoricalPackageManifestDocument } from '../src/historical-manifest.js';

const [ledgerPath, sourcePath, targetPath, packageRoot, ...extra] = process.argv.slice(2);
if (!ledgerPath || !sourcePath || !targetPath || !packageRoot || extra.length) {
  throw new Error('Usage: persist-b1-ssu-prerequisite <ledger.sqlite> <admitted-source-manifest.json> <target-manifest.json> <retained-member-root>');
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
const ledger = new HistoricalLedger(ledgerPath);
try {
  const edge = ledger.admitRetainedServicingStack(source.descriptor.sha256, source.context.sourceEvidenceSha256, target, bytes);
  process.stdout.write(JSON.stringify(edge) + '\n');
} finally {
  ledger.close();
}
