import { readFileSync } from 'node:fs';
import { HistoricalLedger } from '../src/historical-ledger.js';
import { reconcileHistoricalContainerClosure } from '../src/historical-container.js';

function usage(): never {
  throw new Error('Usage: persist-b1-container-closure <ledger.sqlite> <package-sha256> <closure.json> <adapter-report.json> <adapter-id> <profile-version> <parser-result> [fresh|reused|replayed] [true|false]');
}
const [ledgerPath, packageSha256, closurePath, adapterPath, adapterId, profileVersion, parserResult, reuseState = 'fresh', reacquisition = 'false'] = process.argv.slice(2);
if (!ledgerPath || !packageSha256 || !closurePath || !adapterPath || !adapterId || !profileVersion || !parserResult || !['fresh', 'reused', 'replayed'].includes(reuseState) || !['true', 'false'].includes(reacquisition)) usage();
const closure = reconcileHistoricalContainerClosure(JSON.parse(readFileSync(closurePath, 'utf8')), JSON.parse(readFileSync(adapterPath, 'utf8'))).closure;
const ledger = new HistoricalLedger(ledgerPath);
try {
  const result = ledger.commitContainerClosure(packageSha256, closure, { adapterId, profileVersion, parserResult, reuseState: reuseState as 'fresh' | 'reused' | 'replayed', reacquisitionRequired: reacquisition === 'true' });
  process.stdout.write(`${JSON.stringify(result)}\n`);
} finally { ledger.close(); }
