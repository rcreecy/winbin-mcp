import { lstatSync, readFileSync } from 'node:fs';
import { HistoricalLedger } from '../src/historical-ledger.js';
import { reconcileHistoricalContainerClosure } from '../src/historical-container.js';

function usage(): never {
  throw new Error('Usage: persist-b1-container-closure <ledger.sqlite> <package-sha256> <closure.json> <adapter-report.json> <adapter-id> <profile-version> <parser-result> [fresh|reused|replayed] [true|false]');
}
const [ledgerPath, packageSha256, closurePath, adapterPath, adapterId, profileVersion, parserResult, reuseState = 'fresh', reacquisition = 'false'] = process.argv.slice(2);
if (!ledgerPath || !packageSha256 || !closurePath || !adapterPath || !adapterId || !profileVersion || !parserResult || !['fresh', 'reused', 'replayed'].includes(reuseState) || !['true', 'false'].includes(reacquisition)) usage();
for (const path of [closurePath, adapterPath]) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 128 * 1024) throw new Error('Input must be a bounded regular file.');
}
const rawAdapter = JSON.parse(readFileSync(adapterPath, 'utf8')) as Record<string, unknown>;
const adapter = { packageSha256: rawAdapter.packageSha256, packageBytes: rawAdapter.packageBytes, memberCount: rawAdapter.memberCount,
  aggregateMemberBytes: rawAdapter.aggregateMemberBytes, members: rawAdapter.members };
const closure = reconcileHistoricalContainerClosure(JSON.parse(readFileSync(closurePath, 'utf8')), adapter).closure;
const reader = new HistoricalLedger(ledgerPath, { readOnly: true });
try { reader.checkContainerClosurePackage(packageSha256, closure); }
finally { reader.close(); }
const ledger = new HistoricalLedger(ledgerPath);
try {
  const result = ledger.commitContainerClosure(packageSha256, closure, { adapterId, profileVersion, parserResult, reuseState: reuseState as 'fresh' | 'reused' | 'replayed', reacquisitionRequired: reacquisition === 'true' });
  process.stdout.write(`${JSON.stringify(result)}\n`);
} finally { ledger.close(); }
