import { createHash } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { extractCabFile } from '../src/cab.js';
import { historicalAssemblyManifestResult } from '../src/historical-assembly-manifest.js';
import { HistoricalLedger } from '../src/historical-ledger.js';

function readBounded(path: string, size: number, digest: string, exact = false): Buffer {
  const before = lstatSync(path);
  if (!before.isFile() || before.nlink !== 1) throw new Error('Expected a regular retained input.');
  const fd = openSync(path, 'r');
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.dev !== before.dev || info.ino !== before.ino ||
        info.size < 1 || info.size > size || (exact && info.size !== size)) {
      throw new Error('Retained input identity or size is outside its bounds.');
    }
    const data = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const n = readSync(fd, data, offset, data.length - offset, offset);
      if (n === 0) break;
      offset += n;
    }
    const bytes = data.subarray(0, offset);
    if (offset !== info.size || createHash('sha256').update(bytes).digest('hex') !== digest) {
      throw new Error('Retained input does not match its reviewed digest.');
    }
    return bytes;
  } finally { closeSync(fd); }
}

const args = process.argv.slice(2);
const [ledgerPath, packagePath, resultPath, resultSha256] = args;
if (args.length !== 4 || !ledgerPath || !packagePath || !resultPath || !resultSha256 || !/^[a-f0-9]{64}$/.test(resultSha256)) {
  throw new Error('Usage: persist-b1-assembly-manifest <ledger> <retained-cab> <reviewed-result.json> <result-sha256>');
}
const result = historicalAssemblyManifestResult.parse(JSON.parse(readBounded(resultPath, 16384, resultSha256).toString('utf8')));
const source = readBounded(packagePath, result.packageBytes, result.packageSha256, true);
if (source.length < 36 || source.toString('ascii', 0, 4) !== 'MSCF') throw new Error('Missing retained CAB header.');
const declared = source.readUInt32LE(8);
if (declared < 36 || declared > source.length) throw new Error('Retained CAB extent is invalid.');
const member = extractCabFile(source.subarray(0, declared), result.memberName);
if (member.length !== result.memberBytes || createHash('sha256').update(member).digest('hex') !== result.memberSha256) {
  throw new Error('Retained CAB member does not match the reviewed projection.');
}
const ledger = new HistoricalLedger(ledgerPath);
try {
  process.stdout.write(`${JSON.stringify(ledger.commitAssemblyManifest(result))}\n`);
} finally { ledger.close(); }
