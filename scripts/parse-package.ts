// Fixed-input parser subprocess: read-only Node permission model, bounded by parent deadline.
import { readFileSync, statSync } from 'node:fs';
import { inspectCab, extractCabFile } from '../src/cab.js';
import { inspectPe } from '../src/pe.js';
import { sha256 } from '../src/acquisition.js';
import { WinbinError } from '../src/errors.js';

const path = process.argv[2];
const action = process.argv[3];
const expectedPackage = 'a34deafa4164f5560519bbc2b83a9ef63ebfd1b152140e37715016e06dfe1b03';
if (!path || !['metadata', 'artifact'].includes(action ?? '') || statSync(path).size !== 9333093) {
  throw new WinbinError('INVALID_INPUT', 'Fixed experiment package required');
}
const packageBytes = readFileSync(path);
if (sha256(packageBytes) !== expectedPackage) throw new WinbinError('INTEGRITY_FAILURE', 'Package digest mismatch');
const bodyBytes = packageBytes.readUInt32LE(8);
if (bodyBytes !== 9323293) throw new WinbinError('UNSUPPORTED', 'Unknown package envelope');
const body = packageBytes.subarray(0, bodyBytes);
const inventory = inspectCab(body);
const artifact = extractCabFile(body, 'compatctrl.dll');
if (action === 'artifact') {
  // Binary output stays inside the local subprocess pipe; never persisted as evidence.
  process.stdout.write(artifact);
} else {
  console.log(JSON.stringify({
    schemaVersion: 1,
    packageSha256: expectedPackage,
    packageBytes: packageBytes.length, cabinetBodyBytes: bodyBytes,
    unresolvedTrailerBytes: packageBytes.length - bodyBytes,
    fileCount: inventory.files.length, folders: inventory.folders,
    declaredExpandedBytes: inventory.expandedBytes,
    selected: { filename: 'compatctrl.dll', rawBytes: artifact.length, observed: inspectPe(artifact) },
    manifestFiles: inventory.files.filter(file => /\.(man|mum|manifest)$/i.test(file.name)).length,
    parserMaxRssKiB: process.resourceUsage().maxRSS,
    limitations: ['signature_not_checked', 'trailer_unparsed', 'manifest_semantics_unsupported', 'single_selected_PE_only'],
  }));
}
