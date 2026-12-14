import { verifyHistoricalCabDirectory, verifyHistoricalCabMember, verifyHistoricalFile } from '../src/historical-streaming-identity.js';
import { WinbinError } from '../src/errors.js';

const [mode, file, length, digest, ...ranges] = process.argv.slice(2);
const count = (text: string | undefined) => text && /^\d{1,10}$/.test(text) ? Number(text) : NaN;

try {
  const directory = mode === '--offline-cab-inventory';
  const member = mode === '--offline-cab-member';
  const rangesMode = mode === '--offline';
  const ordinal = count(ranges[0]);
  if ((!directory && !member && !rangesMode) || !file || !digest ||
      (rangesMode && (ranges.length % 3 || ranges.length > 48)) || (directory && ranges.length) ||
      (member && (ranges.length !== 1 || !Number.isInteger(ordinal) || ordinal >= 16))) {
    throw new WinbinError('INVALID_INPUT', 'Expected --offline with optional range triples, --offline-cab-inventory, or --offline-cab-member with one ordinal. Supply the local file and expected byte count and SHA-256.');
  }
  const expectedRanges = [];
  for (let index = 0; rangesMode && index < ranges.length; index += 3) {
    expectedRanges.push({ offset: count(ranges[index]), bytes: count(ranges[index + 1]), sha256: ranges[index + 2]! });
  }
  const started = performance.now(), cpu = process.cpuUsage();
  const expected = { bytes: count(length), sha256: digest };
  const verified = member ? verifyHistoricalCabMember(file, expected, ordinal) : directory ? verifyHistoricalCabDirectory(file, expected) :
    verifyHistoricalFile(file, expected, expectedRanges);
  console.log(JSON.stringify({ schemaVersion: 1, ...verified, elapsedMs: performance.now() - started,
    cpuMicros: process.cpuUsage(cpu), peakProcessRssKiB: process.resourceUsage().maxRSS }));
} catch (error) {
  const failure = error instanceof WinbinError ? error : new WinbinError('INTEGRITY_FAILURE', 'Retained historical file cannot be verified safely.');
  console.error(JSON.stringify({ code: failure.code, message: failure.message }));
  process.exitCode = 1;
}
