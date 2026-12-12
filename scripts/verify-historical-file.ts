import { verifyHistoricalFile } from '../src/historical-streaming-identity.js';
import { WinbinError } from '../src/errors.js';

const [mode, file, length, digest, ...ranges] = process.argv.slice(2);
const count = (text: string | undefined) => text && /^\d{1,10}$/.test(text) ? Number(text) : NaN;

try {
  if (mode !== '--offline' || !file || !digest || ranges.length % 3 || ranges.length > 48) {
    throw new WinbinError('INVALID_INPUT', 'Usage: verify-historical-file --offline <file> <bytes> <sha256> [<offset> <bytes> <sha256> ...]');
  }
  const expectedRanges = [];
  for (let index = 0; index < ranges.length; index += 3) {
    expectedRanges.push({ offset: count(ranges[index]), bytes: count(ranges[index + 1]), sha256: ranges[index + 2]! });
  }
  const started = performance.now(), cpu = process.cpuUsage();
  const verified = verifyHistoricalFile(file, { bytes: count(length), sha256: digest }, expectedRanges);
  console.log(JSON.stringify({ schemaVersion: 1, ...verified, elapsedMs: performance.now() - started,
    cpuMicros: process.cpuUsage(cpu), peakProcessRssKiB: process.resourceUsage().maxRSS }));
} catch (error) {
  const failure = error instanceof WinbinError ? error : new WinbinError('INTEGRITY_FAILURE', 'Retained historical file cannot be verified safely.');
  console.error(JSON.stringify({ code: failure.code, message: failure.message }));
  process.exitCode = 1;
}
