// Offline only: verify the existing authorized dialog capture, then project inert declarations.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { safeRoot } from '../src/acquisition.js';
import { projectCatalogDialog } from '../src/catalog-dialog.js';
import { WinbinError } from '../src/errors.js';
import { readRegularFile } from '../src/preview-files.js';

const captureSource = '5b7c87ef58e52d0e78ffe5ea28e02254e3a27ed0';
const bodySha256 = '36df25e3cb3b44d6dfce6be8d6bff8531e7334d5fe8b0d5852ff5e508d3d7ffa';
const url = 'https://www.catalog.update.microsoft.com/DownloadDialog.aspx';
const planSchema = z.object({ experiment: z.literal('HISTORICAL-CATALOG-DIALOG'), sourceRevision: z.literal(captureSource),
  urls: z.tuple([z.literal(url)]), budget: z.object({ maxRequests: z.literal(1), maxResponseBytes: z.literal(524288), maxBytes: z.literal(524288),
    maxMilliseconds: z.literal(60000), requestMilliseconds: z.literal(30000) }).strict(), methods: z.tuple([z.literal('GET')]),
  redirects: z.literal(false), retries: z.literal(0), credentials: z.literal(false), codeEvaluation: z.literal(false),
}).strict();
const reportSchema = planSchema.extend({ observedAt: z.iso.datetime(), receipts: z.tuple([z.object({ url: z.literal(url), entity: z.literal('0.txt'),
  httpStatus: z.literal(200), bytes: z.literal(34270), sha256: z.literal(bodySha256), contentType: z.literal('text/html; charset=utf-8'), retrievedAt: z.iso.datetime() }).strict()]),
  transfer: z.object({ requests: z.literal(1), receivedBytes: z.literal(34270), stopped: z.literal(false), elapsedMs: z.number().int().min(0).max(60000) }).strict(),
  failure: z.null(), failureObservations: z.tuple([]), bodiesPrivate: z.literal(true), payloadDownloads: z.literal(0), mutations: z.literal(0), publicationAuthorized: z.literal(false),
  limitations: z.array(z.string().max(512)).max(16),
}).strict();
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
if (process.argv.length !== 3 || process.argv[2] !== '--offline') {
  console.error('Usage: collect-historical-dialog.js --offline (existing authorized 5b7c87e capture only)'); process.exitCode = 2;
} else {
  try {
    const path = join('.local/historical-dialog', captureSource), before = await lstat(path);
    if (!before.isDirectory() || before.isSymbolicLink()) throw new WinbinError('INTEGRITY_FAILURE', 'Existing safe dialog capture required.');
    const root = await safeRoot(path);
    const reportBytes = await readRegularFile(join(root, 'capture.json'), 65536);
    const dispatchBytes = await readRegularFile(join(root, 'dispatch.json'), 65536);
    const report = reportSchema.parse(JSON.parse(reportBytes.toString('utf8')));
    const dispatch = planSchema.parse(JSON.parse(dispatchBytes.toString('utf8')));
    // Reconstruct only the fixed plan projection; never serialize opaque HTML/form values.
    const embeddedPlan = Object.fromEntries(Object.keys(dispatch).map(key => [key, report[key as keyof typeof report]]));
    if (JSON.stringify(embeddedPlan) !== JSON.stringify(dispatch)) throw new WinbinError('INTEGRITY_FAILURE', 'Dialog plan binding differs.');
    const bytes = await readRegularFile(join(root, '0.txt'), 524288);
    if (bytes.length !== report.receipts[0].bytes || hash(bytes) !== bodySha256) throw new WinbinError('INTEGRITY_FAILURE', 'Dialog body differs from its exact receipt.');
    const projection = projectCatalogDialog(bytes, bodySha256);
    const run = promisify(execFile);
    const sourceRevision = (await run('git', ['rev-parse', 'HEAD'], { timeout: 5000, maxBuffer: 4096, windowsHide: true })).stdout.trim();
    const workingTreeDirty = (await run('git', ['status', '--porcelain'], { timeout: 5000, maxBuffer: 16384, windowsHide: true })).stdout.length > 0;
    const modules = await Promise.all(['./collect-historical-dialog.js', '../src/catalog-dialog.js', '../src/preview-files.js', '../src/acquisition.js', '../src/errors.js']
      .map(async module => ({ module, sha256: hash(await readFile(new URL(module, import.meta.url))) })));
    const lockSha256 = hash(await readFile('package-lock.json'));
    console.log(JSON.stringify({ experiment: 'E-HIST-DIALOG-01-OFFLINE', observedAt: new Date().toISOString(), captureSource,
      sourceRevision, workingTreeDirty, captureReportSha256: hash(reportBytes), dispatchSha256: hash(dispatchBytes), report,
      projector: { node: process.version, lockSha256, modules, bundleSha256: hash(JSON.stringify({ node: process.version, lockSha256, modules })) },
      projection, networkRequests: 0, payloadDownloads: 0, publicationAuthorized: false,
      limitations: ['Raw HTML and opaque query/form values remain private; upstream code was not evaluated.',
        'Primary UI declarations do not establish a submitted request body, actual package files, file digest semantics, availability or authenticity.',
        'Source/field rights and public dataset acceptance remain separate.', 'Offline source cleanliness is reported independently from the earlier clean capture.'] }, null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, code: error instanceof WinbinError ? error.code : 'INTEGRITY_FAILURE', message: 'Offline dialog proof stopped safely.' }));
    process.exitCode = 1;
  }
}
