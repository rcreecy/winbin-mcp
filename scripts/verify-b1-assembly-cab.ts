import { createHash } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { extractCabFile } from '../src/cab.js';
import { readRetainedEvidenceFile } from '../src/retained-evidence-file.js';

const args = process.argv.slice(2);
const [packagePath, packageSize, packageSha256, memberName, memberSize, memberSha256] = args;
const size = Number(packageSize), expected = Number(memberSize);
const sha = /^[a-f0-9]{64}$/;
if (args.length !== 6 || !packagePath || !isAbsolute(packagePath) ||
    !packageSha256 || !sha.test(packageSha256) || !memberSha256 || !sha.test(memberSha256) ||
    !memberName || memberName.length > 128 || !Number.isSafeInteger(size) || size < 36 || size > 10_000_000 ||
    !Number.isSafeInteger(expected) || expected < 1 || expected > 4096 ||
    !process.permission?.has('fs.read', packagePath) || process.permission.has('fs.write', packagePath) ||
    process.permission.has('child')) {
  throw new Error('A restricted verifier and exact bounded CAB identity are required.');
}
const source = readRetainedEvidenceFile(packagePath, size, packageSha256, true);
if (source.toString('ascii', 0, 4) !== 'MSCF') throw new Error('Missing retained CAB header.');
const declared = source.readUInt32LE(8);
if (declared < 36 || declared > source.length) throw new Error('Retained CAB extent is invalid.');
const member = extractCabFile(source.subarray(0, declared), memberName);
const actual = createHash('sha256').update(member).digest('hex');
if (member.length !== expected || actual !== memberSha256) throw new Error('Retained CAB member does not match the reviewed projection.');
process.stdout.write(`${JSON.stringify({ packageSha256, memberSha256: actual, memberBytes: member.length })}\n`);
