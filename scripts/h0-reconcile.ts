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
import { parseHistoricalInventory, reconcileHistoricalInventory } from '../src/historical-inventory.js';
import { h0Urls, h0FollowupUrls, h0HeldOutUrls, h0HeldOutBudget, historicalWindows10SearchUrls, historicalWindows10SearchBudget, historicalCatalogDetailResearchUrls, historicalCatalogCandidateDetailUrls } from '../src/historical-source.js';
import { readRegularFile } from '../src/preview-files.js';

const run = promisify(execFile);
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const receipt = z.object({ url: z.string(), sha256: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.number().int().min(0).max(2 * 1024 * 1024), retrievedAt: z.iso.datetime(), entity: z.string() });
const args = process.argv.slice(2);
const heldOut = args[1] === '--held-out';
const windows10Search = args[1] === '--windows10-search';
const candidateDetail = args[1] === '--candidate-detail';
const detail = !candidateDetail && args[1] === '--detail';
const followup = !candidateDetail && !detail && args[1] === '--followup';
const captureFlag = detail || followup || candidateDetail || heldOut || windows10Search ? 2 : 1;
if (args.length !== captureFlag + 2 || args[0] !== '--offline' || args[captureFlag] !== '--capture' || !/^[a-f0-9]{40}$/.test(args[captureFlag + 1]!)) {
  console.error('Usage: h0-reconcile.js --offline [--followup|--detail|--candidate-detail|--held-out|--windows10-search] --capture <capture-source-revision>');
  process.exitCode = 2;
} else {
  try {
    const captureRevision = args[captureFlag + 1]!;
    const urls = windows10Search ? historicalWindows10SearchUrls : heldOut ? h0HeldOutUrls : candidateDetail ? historicalCatalogCandidateDetailUrls : detail ? historicalCatalogDetailResearchUrls : followup ? h0FollowupUrls : h0Urls;
    const experiment = windows10Search ? 'HISTORICAL-WINDOWS10-SEARCH' : heldOut ? 'HISTORICAL-HELD-OUT-SOURCES' : candidateDetail ? 'HISTORICAL-CATALOG-CANDIDATE-DETAIL' : detail ? 'HISTORICAL-CATALOG-DETAIL-RESEARCH' : followup ? 'E-H0-02' : 'E-H0-01';
    const rootName = windows10Search ? '.local/h0-windows10-search' : heldOut ? '.local/h0-held-out' : candidateDetail ? '.local/historical-catalog-candidate-detail' : detail ? '.local/historical-catalog-detail-research' : followup ? '.local/h0-followup' : '.local/h0';
    const maxBytes = windows10Search ? historicalWindows10SearchBudget.maxBytes : heldOut ? h0HeldOutBudget.maxBytes : candidateDetail ? 2 * 1024 * 1024 : detail ? 6 * 1024 * 1024 : (followup ? 8 : 10) * 1024 * 1024;
    const maxElapsedMs = windows10Search ? historicalWindows10SearchBudget.maxMilliseconds : heldOut ? h0HeldOutBudget.maxMilliseconds : candidateDetail ? 30_000 : detail ? 300_000 : 900_000;
    const captureSchema = z.object({ experiment: z.literal(experiment), sourceRevision: z.string().regex(/^[a-f0-9]{40}$/),
      receipts: z.array(receipt).length(urls.length), failure: z.null(), payloadDownloads: z.literal(0),
      transfer: z.object({ requests: z.literal(urls.length), receivedBytes: z.number().int().max(maxBytes), elapsedMs: z.number().int().max(maxElapsedMs) }),
    });
    const rootPath = join(rootName, captureRevision);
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
      if (item.url !== urls[i] || item.entity !== `${i}.${detail || candidateDetail ? 'txt' : 'html'}`) throw new WinbinError('INTEGRITY_FAILURE', 'Capture location binding failed.');
      const body = await readRegularFile(join(root, item.entity), 2 * 1024 * 1024);
      if (body.length !== item.bytes) throw new WinbinError('INTEGRITY_FAILURE', 'Capture length mismatch.');
      const evidenceId = windows10Search ? `h0-windows10-search-${i}` : heldOut ? `h0-held-out-source-${i}` : candidateDetail ? `catalog-candidate-detail-source-${i}` : detail ? `catalog-detail-research-source-${i}` : followup ? `h0-followup-source-${i}` : `h0-source-${i}`;
      const parsed = parseH0Html(body, { id: evidenceId, url: item.url, sha256: item.sha256, retrievedAt: item.retrievedAt }, parserRevision);
      parts.push(parsed.inventory); diagnostics.push({ evidenceId, ...parsed.diagnostics, detailFields: parsed.detailFields });
    }
    const inventory = combineH0Inventory(parts);
    const reconciled = reconcileHistoricalInventory(inventory);
    let comparison = null;
    if (followup) {
      // Compare only with the exact previously proven private baseline; no new GET/reparse.
      const baseSha256 = 'd794a8ad70b97b41cbc44ae2c7ccadec9e1c8538f28616e7de5f2f15f26faf28';
      const basePath = '.local/h0/3e4d554a579e16d66ce24123e9444ed24cdfc032';
      const baseRoot = await safeRoot(basePath);
      const base = await readRegularFile(join(baseRoot, 'reconcile-c55a1c430b07462d37e4af5d4232422dc9c85b3e788f968d4832d0fe5f08730c.inventory.json'), 4 * 1024 * 1024);
      if (hash(base) !== baseSha256) throw new WinbinError('INTEGRITY_FAILURE', 'Previously proven base inventory digest mismatch.');
      const baseInventory = parseHistoricalInventory((JSON.parse(base.toString('utf8')) as { inventory: unknown }).inventory);
      const combinedInventory = combineH0Inventory([baseInventory, inventory]);
      const combinedReconciled = reconcileHistoricalInventory(combinedInventory);
      comparison = { baseSha256, role: 'prior-six-GET-inventory', combinedInventory, combinedReconciled };
    }
    const normalized = JSON.stringify(followup ? { inventory, reconciled, comparison } : { inventory, reconciled });
    const report = { experiment: `${experiment}-OFFLINE`, observedAt: new Date().toISOString(), captureRevision,
      captureReportSha256: hash(captureBytes), sourceRevision, workingTreeDirty, parserSha256,
      parserBundleSha256, executedModules, lockSha256, node: process.version,
      networkRequests: 0, payloadDownloads: 0, publicationAuthorized: false,
      normalizedSha256: hash(normalized), normalizedBytes: Buffer.byteLength(normalized),
      coverage: reconciled.coverage, diagnostics,
      releaseKbLinks: reconciled.links,
      ...(comparison ? { baseNormalizedSha256: comparison.baseSha256, combinedCoverage: comparison.combinedReconciled.coverage,
        combinedReleaseKbLinks: comparison.combinedReconciled.links,
        rawFieldVariants: comparison.combinedReconciled.updates.filter(update => update.conflicts.length > 0)
          .map(update => ({ identity: update.identity, fields: update.conflicts })) } : {}),
      limitations: ['Private declarations, not approved published metadata or verified artifacts.',
        'Catalog rows are update assertions; package file lists/revisions/availability remain unknown.',
        detail || candidateDetail || followup ? 'Detail update size/date are not package size/release date; n/a architecture remains unknown.' : 'Broad query first page is truncated; query matches do not establish product applicability.',
        heldOut ? 'Windows 10 release history selects only the bounded, dated 22H2 servicing row when its observed layout validates.' :
          detail || candidateDetail || followup ? 'Supersedence sections are not normalized into dependencies or reconstruction recipes.' : 'Checkpoint article semantics are not extracted; release history excludes hotpatch calendars.',
        ...(followup ? ['Combined source snapshots preserve raw field differences; localized title variants are not necessarily semantic contradictions.'] : []),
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
