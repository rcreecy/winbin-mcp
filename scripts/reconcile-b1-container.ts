import { closeSync, existsSync, openSync, writeFileSync } from 'node:fs';
import { historicalContainerReceiptMaxBytes, reconcileHistoricalContainerReceiptFiles } from '../src/historical-container.js';

function usage(): never { throw new Error('Usage: reconcile-b1-container <closure.json> <adapter-report.json> [output.json]'); }
const [closurePath, adapterPath, outputPath] = process.argv.slice(2);
if (!closurePath || !adapterPath) usage();
const summary = reconcileHistoricalContainerReceiptFiles(closurePath, adapterPath);
const bytes = Buffer.from(JSON.stringify(summary) + '\n', 'utf8');
if (bytes.length > historicalContainerReceiptMaxBytes) throw new Error('Output exceeds the bounded receipt limit.');
if (outputPath) {
  if (existsSync(outputPath)) throw new Error('Output already exists.');
  const fd = openSync(outputPath, 'wx');
  try { writeFileSync(fd, bytes); } finally { closeSync(fd); }
}
process.stdout.write(bytes);
