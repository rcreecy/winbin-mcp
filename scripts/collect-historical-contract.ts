// Read-only proof for the original stopped two-GET attempt. Never retry, fetch or repair capture state.
import { createHash } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { safeRoot } from '../src/acquisition.js';
import { readRegularFile } from '../src/preview-files.js';
import { historicalContractUrls, historicalContractBudget } from '../src/historical-source.js';
import { WinbinError } from '../src/errors.js';

const source = 'd02ea29e619b3926acb2598f79cbefb83b21cd5b';
const planSchema = z.object({ experiment: z.literal('HISTORICAL-CATALOG-CONTRACT'), sourceRevision: z.literal(source),
  urls: z.tuple([z.literal(historicalContractUrls[0]!), z.literal(historicalContractUrls[1]!)]),
  budget: z.object({ maxRequests: z.literal(2), maxResponseBytes: z.literal(524288), maxBytes: z.literal(1048576),
    maxMilliseconds: z.literal(120000), requestMilliseconds: z.literal(30000) }).strict(),
  methods: z.tuple([z.literal('GET')]), redirects: z.literal(false), retries: z.literal(0), credentials: z.literal(false), codeEvaluation: z.literal(false),
}).strict();
const reportSchema = planSchema.extend({ observedAt: z.iso.datetime(), receipts: z.tuple([]),
  transfer: z.object({ requests: z.literal(1), receivedBytes: z.literal(0), stopped: z.literal(true), elapsedMs: z.number().int().min(0).max(120000) }).strict(),
  failure: z.literal('UPSTREAM_UNAVAILABLE'), bodiesPrivate: z.literal(true), payloadDownloads: z.literal(0), mutations: z.literal(0), publicationAuthorized: z.literal(false),
  limitations: z.array(z.string().max(512)).max(16),
}).strict();
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
if (process.argv.length !== 2) {
  console.error('Usage: collect-historical-contract.js (offline existing d02ea29 capture only)'); process.exitCode = 2;
} else {
  try {
    const path = join('.local/historical-contract', source);
    const before = await lstat(path);
    if (!before.isDirectory() || before.isSymbolicLink()) throw new WinbinError('INTEGRITY_FAILURE', 'Existing safe capture directory required.');
    const root = await safeRoot(path);
    const reportBytes = await readRegularFile(join(root, 'capture.json'), 65536);
    const dispatchBytes = await readRegularFile(join(root, 'dispatch.json'), 65536);
    const report = reportSchema.parse(JSON.parse(reportBytes.toString('utf8')));
    const dispatch = planSchema.parse(JSON.parse(dispatchBytes.toString('utf8')));
    const { observedAt: _observedAt, receipts: _receipts, transfer: _transfer, failure: _failure, bodiesPrivate: _private,
      payloadDownloads: _downloads, mutations: _mutations, publicationAuthorized: _authority, limitations: _limitations, ...embeddedPlan } = report;
    if (JSON.stringify(dispatch) !== JSON.stringify(embeddedPlan) || JSON.stringify(dispatch.budget) !== JSON.stringify(historicalContractBudget)) throw new WinbinError('INTEGRITY_FAILURE', 'Capture plan binding differs.');
    console.log(JSON.stringify({ experiment: 'E-HIST-CONTRACT-01', sourceRevision: source,
      collectedAt: new Date().toISOString(), captureReportSha256: hash(reportBytes), dispatchSha256: hash(dispatchBytes), report,
      outcome: { attemptedUrls: [historicalContractUrls[0]], unattemptedUrls: [historicalContractUrls[1]], httpStatus: null,
        statusEvidence: 'not-retained-by-original-entry-point', contractEstablished: false, automaticContinuationAllowed: false },
      limitations: ['Original report and dispatch are preserved, not backfilled or rewritten.',
        'Unknown HTTP status is not evidence of 404, access blocking, missing resource or transient outage.',
        'Application HTTPS-start/body accounting is not a packet/account-wide audit.',
        'Zero captured response bytes does not imply zero protocol/header traffic.',
        'Authorization ended at the failed first GET; no retry or use of unused request budget occurred.'] }, null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, code: error instanceof WinbinError ? error.code : 'INTEGRITY_FAILURE', message: 'Offline stopped-capture validation failed safely.' }));
    process.exitCode = 1;
  }
}
