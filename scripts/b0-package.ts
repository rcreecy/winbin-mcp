// Fixed local B0 parser child: Node read-only permission model, no dependencies outside compiled code.
import { readHistoricalPackage } from '../src/historical-input.js';
import { inspectHistoricalPackage, inspectHistoricalPackageMembers } from '../src/historical-package.js';
import { packageIdentity } from '../src/package-source.js';
import { WinbinError } from '../src/errors.js';
if (process.argv.length < 3 || process.argv.length > 4 || !process.argv[2] || (process.argv[3] && !['--structural', '--structural-intelligence', '--structural-debug', '--structural-version', '--structural-load-configuration', '--structural-signed-envelope', '--structural-similarity', '--structural-checksum'].includes(process.argv[3]))) throw new WinbinError('INVALID_INPUT', 'One existing B0 package is required.');
const descriptor = { schemaVersion: 1 as const, packageId: null, updateId: packageIdentity.updateId, revision: null,
  sourceUrl: packageIdentity.url, sha256: packageIdentity.sha256, size: 9333093 };
const packageBytes = readHistoricalPackage(process.argv[2], descriptor.size, descriptor.sha256);
console.log(JSON.stringify(process.argv[3] ? inspectHistoricalPackageMembers(packageBytes, descriptor, process.argv[3] === '--structural-checksum' ? 'checksum' : process.argv[3] === '--structural-similarity' ? 'similarity' : process.argv[3] === '--structural-signed-envelope' ? 'signed-envelope' : process.argv[3] === '--structural-load-configuration' ? 'load-configuration' : process.argv[3] === '--structural-version' ? 'version' : process.argv[3] === '--structural-debug' ? 'debug' : process.argv[3] === '--structural-intelligence') : inspectHistoricalPackage(packageBytes, descriptor, 'compatctrl.dll')));
