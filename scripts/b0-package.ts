// Fixed local B0 parser child: Node read-only permission model, no dependencies outside compiled code.
import { readHistoricalPackage } from '../src/historical-input.js';
import { inspectHistoricalPackage, inspectHistoricalPackageMembers } from '../src/historical-package.js';
import { packageIdentity } from '../src/package-source.js';
import { readHistoricalPackageManifest } from '../src/historical-manifest.js';
import { WinbinError } from '../src/errors.js';
const profiles = ['--structural', '--structural-intelligence', '--structural-debug', '--structural-version', '--structural-load-configuration', '--structural-signed-envelope', '--structural-similarity', '--structural-checksum'] as const;
const args = process.argv.slice(2), packagePath = args[0];
if (!packagePath || args.length > 4) throw new WinbinError('INVALID_INPUT', 'One existing B0 package is required.');
let profile: typeof profiles[number] | undefined;
let manifestPath: string | undefined;
for (let index = 1; index < args.length; index++) {
  const value = args[index];
  if (profiles.includes(value as typeof profiles[number]) && !profile) profile = value as typeof profiles[number];
  else if (value === '--manifest' && !manifestPath && args[index + 1]) manifestPath = args[++index];
  else throw new WinbinError('INVALID_INPUT', 'Invalid B0 package worker arguments.');
}
if (manifestPath && !profile) throw new WinbinError('UNSUPPORTED', 'A package manifest requires a structural B0 profile.');
const manifest = manifestPath ? readHistoricalPackageManifest(manifestPath) : undefined;
const descriptor = manifest?.descriptor ?? { schemaVersion: 1 as const, packageId: null, updateId: packageIdentity.updateId, revision: null,
  sourceUrl: packageIdentity.url, sha256: packageIdentity.sha256, size: 9333093 };
const packageBytes = readHistoricalPackage(packagePath, descriptor.size, descriptor.sha256);
const intelligence = profile === '--structural-checksum' ? 'checksum' : profile === '--structural-similarity' ? 'similarity' : profile === '--structural-signed-envelope' ? 'signed-envelope' : profile === '--structural-load-configuration' ? 'load-configuration' : profile === '--structural-version' ? 'version' : profile === '--structural-debug' ? 'debug' : profile === '--structural-intelligence' ? true : false;
const descriptorOptions = { allowNestedContainer: manifest?.schemaVersion === 2 };
console.log(JSON.stringify(profile ? inspectHistoricalPackageMembers(packageBytes, descriptor, intelligence, descriptorOptions) : inspectHistoricalPackage(packageBytes, descriptor, 'compatctrl.dll', descriptorOptions)));
