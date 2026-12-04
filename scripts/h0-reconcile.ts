// Offline only: validates an existing capture and derives private normalized declarations.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { safeRoot } from '../src/acquisition.js';
import { WinbinError } from '../src/errors.js';
import { combineH0Inventory, parseH0Html } from '../src/historical-html.js';
import { reconcileHistoricalInventory } from '../src/historical-inventory.js';
import { h0Urls } from '../src/historical-source.js';
import { readRegularFile } from '../src/preview-files.js';

const run = promisify(execFile);
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const receipt = z.object({ url: z.string(), sha256: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.number().int().min(0).max(2 * 1024 * 1024), retrievedAt: z.iso.datetime(), entity: z.string() });
const captureSchema = z.object({ experiment: z.literal('E-H0-01'), sourceRevision: z.string().regex(/^[a-f0-9]{40}$/),
  receipts: z.array(receipt).length(6), failure: z.null(), payloadDownloads: z.literal(0),
  transfer: z.object({ requests: z.literal(6), receivedBytes: z.number().int().max(10 * 1024 * 1024), elapsedMs: z.number().int().max(900000) }),
});
const args = process.argv.slice(2);
if (args.length !== 3 || args[0] !== '--offline' || args[1] !== '--capture' || !/^[a-f0-9]{40}$/.test(args[2]!)) {
  console.error('Usage: node dist/scripts/h0-reconcile.js --offline --capture <capture-source-revision>');
  process.exitCode = 2;
} else {
  try {
    const captureRevision = args[2]!;
    const rootPath = join('.local/h0', captureRevision);
    if (!(await lstat(rootPath)).isDirectory()) throw new WinbinError('INTEGRITY_FAILURE', 'Existing capture required.');
    const root = await safeRoot(rootPath);
    const captureBytes = await readRegularFile(join(root, 'capture.json'), 64 * 1024);
    const capture = captureSchema.parse(JSON.parse(captureBytes.toString('utf8')));
    if (capture.sourceRevision !== captureRevision || capture.receipts.reduce((sum, item) => sum + item.bytes, 0) !== capture.transfer.receivedBytes) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Capture identity/count binding failed.');
    }
    const parserSource = await readFile('src/historical-html.ts');
    const parserSha256 = hash(parserSource);
    const executedModules = await Promise.all(['../src/historical-html.js', '../src/historical-inventory.js',
      '../src/historical-source.js', './h0-reconcile.js'].map(async relative => ({
      module: relative, sha256: hash(await readFile(new URL(relative, import.meta.url))),
    })));
    const lockSha256 = hash(await readFile('package-lock.json'));
    const parserBundleSha256 = hash(JSON.stringify({ node: process.version, lockSha256, executedModules }));
    const parserRevision = `h0-bundle-sha256:${parserBundleSha256}`;
    const sourceRevision = (await run('git', ['rev-parse', 'HEAD'], { timeout: 5000, maxBuffer: 4096, windowsHide: true })).stdout.trim();
    const workingTreeDirty = (await run('git', ['status', '--porcelain'], { timeout: 5000, maxBuffer: 16384, windowsHide: true })).stdout.length > 0;
    const parts = [];
    const diagnostics = [];
    for (const [i, item] of capture.receipts.entries()) {
      if (item.url !== h0Urls[i] || item.entity !== `${i}.html`) throw new WinbinError('INTEGRITY_FAILURE', 'Capture location binding failed.');
      const body = await readRegularFile(join(root, item.entity), 2 * 1024 * 1024);
      if (body.length !== item.bytes) throw new WinbinError('INTEGRITY_FAILURE', 'Capture length mismatch.');
      const parsed = parseH0Html(body, { id: `h0-source-${i}`, url: item.url, sha256: item.sha256, retrievedAt: item.retrievedAt }, parserRevision);
      parts.push(parsed.inventory); diagnostics.push({ evidenceId: `h0-source-${i}`, ...parsed.diagnostics });
    }
    const inventory = combineH0Inventory(parts);
    const reconciled = reconcileHistoricalInventory(inventory);
    const normalized = JSON.stringify({ inventory, reconciled });
    const report = { experiment: 'E-H0-01-OFFLINE', observedAt: new Date().toISOString(), captureRevision,
      captureReportSha256: hash(captureBytes), sourceRevision, workingTreeDirty, parserSha256,
      parserBundleSha256, executedModules, lockSha256, node: process.version,
      networkRequests: 0, payloadDownloads: 0, publicationAuthorized: false,
      normalizedSha256: hash(normalized), normalizedBytes: Buffer.byteLength(normalized),
      coverage: reconciled.coverage, diagnostics,
      releaseKbLinks: reconciled.links,
      limitations: ['Private declarations, not approved published metadata or verified artifacts.',
        'Catalog rows are update assertions; package file lists/revisions/availability remain unknown.',
        'Broad query first page is truncated; query matches do not establish product applicability.',
        'Checkpoint article semantics are not extracted; release history excludes hotpatch calendars.',
        'KB links are candidates, not installed-state or architecture applicability assertions.'] };
    const basename = `reconcile-${parserBundleSha256}`;
    // Identical replay uses stdout only; never overwrite a previous private result.
    try { await writeFile(join(root, `${basename}.inventory.json`), normalized, { flag: 'wx', mode: 0o600 }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (hash(await readRegularFile(join(root, `${basename}.inventory.json`), 4 * 1024 * 1024)) !== hash(normalized)) {
        throw new WinbinError('INTEGRITY_FAILURE', 'Offline replay conflicts with prior normalized output.');
      }
    }
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, code: error instanceof WinbinError ? error.code : 'INTEGRITY_FAILURE',
      message: 'Offline H0 reconciliation failed safely; no network or overwrite.' }));
    process.exitCode = 1;
  }
}
