import { closeSync, existsSync, lstatSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { reconcileHistoricalContainerClosure } from '../src/historical-container.js';

function usage(): never { throw new Error('Usage: reconcile-b1-container <closure.json> <adapter-report.json> [output.json]'); }
const [closurePath, adapterPath, outputPath] = process.argv.slice(2);
if (!closurePath || !adapterPath) usage();
for (const path of [closurePath, adapterPath]) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 128 * 1024) throw new Error('Input must be a bounded regular file.');
}
const rawAdapter = JSON.parse(readFileSync(adapterPath, 'utf8')) as Record<string, unknown>;
const adapter = { packageSha256: rawAdapter.packageSha256, packageBytes: rawAdapter.packageBytes, memberCount: rawAdapter.memberCount,
  aggregateMemberBytes: rawAdapter.aggregateMemberBytes, members: rawAdapter.members };
const summary = reconcileHistoricalContainerClosure(JSON.parse(readFileSync(closurePath, 'utf8')), adapter);
const bytes = Buffer.from(JSON.stringify(summary) + '\n', 'utf8');
if (bytes.length > 128 * 1024) throw new Error('Output exceeds the bounded receipt limit.');
if (outputPath) {
  if (existsSync(outputPath)) throw new Error('Output already exists.');
  const fd = openSync(outputPath, 'wx');
  try { writeFileSync(fd, bytes); } finally { closeSync(fd); }
}
process.stdout.write(bytes);
