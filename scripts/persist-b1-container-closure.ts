import { HistoricalLedger, validateHistoricalContainerProfileIdentity } from '../src/historical-ledger.js';
import { reconcileHistoricalContainerReceiptFiles } from '../src/historical-container.js';

function usage(): never {
  throw new Error('Usage: persist-b1-container-closure [--read-admitted] <ledger.sqlite> <package-sha256> <closure.json> <closure-sha256> <adapter-report.json> <adapter-sha256> <adapter-id> <profile-version> <parser-result> [fresh|reused|replayed] [true|false]');
}
const args = process.argv.slice(2);
const readAdmitted = args[0] === '--read-admitted';
if (readAdmitted) args.shift();
const [ledgerPath, packageSha256, closurePath, closureSha256, adapterPath, adapterSha256, adapterId, profileVersion, parserResult,
  reuseState = 'fresh', reacquisition = 'false'] = args;
if ((readAdmitted && args.length !== 9) || args.length > 11 || !ledgerPath || !packageSha256 || !closurePath || !closureSha256 || !adapterPath || !adapterSha256 ||
    !adapterId || !profileVersion || !parserResult || !['fresh', 'reused', 'replayed'].includes(reuseState) ||
    !['true', 'false'].includes(reacquisition)) usage();
const profile = { adapterId, profileVersion, parserResult };
validateHistoricalContainerProfileIdentity(profile);
const { closure } = reconcileHistoricalContainerReceiptFiles(closurePath, adapterPath, { closureSha256, adapterSha256 });
const reader = new HistoricalLedger(ledgerPath, { readOnly: true });
if (readAdmitted) {
  try {
    const result = reader.readReviewedContainerMembers(packageSha256, closure, profile);
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } finally { reader.close(); }
} else {
  try { reader.checkContainerClosurePackage(packageSha256, closure); }
  finally { reader.close(); }
  const ledger = new HistoricalLedger(ledgerPath);
  try {
    const result = ledger.commitContainerClosure(packageSha256, closure, { ...profile,
      reuseState: reuseState as 'fresh' | 'reused' | 'replayed', reacquisitionRequired: reacquisition === 'true' });
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } finally { ledger.close(); }
}
