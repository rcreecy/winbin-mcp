// Fixed HTML-only profiles. No payload acquisition or credentials.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, open, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { safeRoot } from '../src/acquisition.js';
import { WinbinError } from '../src/errors.js';
import { createH0Capture, createH0FollowupCapture, createH0HeldOutCapture,
  h0Budget, h0Urls, h0FollowupBudget, h0FollowupUrls, h0HeldOutBudget, h0HeldOutUrls,
  historicalWindows10SearchBudget, historicalWindows10SearchUrls, createHistoricalWindows10SearchCapture } from '../src/historical-source.js';
import { contractFailureObservation } from '../src/historical-contract-report.js';
import type { ContractFailureObservation } from '../src/historical-contract-report.js';

const run = promisify(execFile);
const args = process.argv.slice(2);
const profiles = [
  { flag: '--live-metadata', experiment: 'E-H0-01', parent: '.local/h0', urls: h0Urls, budget: h0Budget, create: createH0Capture },
  { flag: '--live-followup', experiment: 'E-H0-02', parent: '.local/h0-followup', urls: h0FollowupUrls, budget: h0FollowupBudget, create: createH0FollowupCapture },
  { flag: '--live-held-out', experiment: 'HISTORICAL-HELD-OUT-SOURCES', parent: '.local/h0-held-out', urls: h0HeldOutUrls, budget: h0HeldOutBudget, create: createH0HeldOutCapture },
  { flag: '--live-windows10-search', experiment: 'HISTORICAL-WINDOWS10-SEARCH', parent: '.local/h0-windows10-search',
    urls: historicalWindows10SearchUrls, budget: historicalWindows10SearchBudget, create: createHistoricalWindows10SearchCapture },
];
const profile = args.length === 1 ? profiles.find(({ flag }) => flag === args[0]) : undefined;
if (!profile) {
  console.error('Opt-in required: h0-capture.js --live-metadata | --live-followup | --live-held-out | --live-windows10-search; each scope requires separate authorization.');
  process.exitCode = 2;
} else {
  try {
    const revision = (await run('git', ['rev-parse', 'HEAD'], { timeout: 5000, maxBuffer: 4096, windowsHide: true })).stdout.trim();
    const dirty = (await run('git', ['status', '--porcelain'], { timeout: 5000, maxBuffer: 16384, windowsHide: true })).stdout.length > 0;
    if (!/^[a-f0-9]{40}$/.test(revision) || dirty) throw new WinbinError('UNSUPPORTED', 'Clean committed source required for metadata capture.');
    const { urls, budget, experiment } = profile;
    const captureFailureDetails = experiment === 'HISTORICAL-HELD-OUT-SOURCES' || experiment === 'HISTORICAL-WINDOWS10-SEARCH';
    const parent = await safeRoot(profile.parent);
    const root = join(parent, revision);
    // Never overwrite/retry an existing experiment directory, including uncertain failures.
    await mkdir(root, { mode: 0o700 });
    await safeRoot(root);
    const lock = await open(join(root, 'capture.lock'), 'wx', 0o600);
    try {
      const capture = profile.create();
      const receipts: object[] = [];
      const failureObservations: ContractFailureObservation[] = [];
      const plan = { experiment, sourceRevision: revision, urls, budget,
        actualPlanRequests: urls.length, methods: ['GET'], redirects: false, retries: 0 };
      await writeFile(join(root, 'dispatch.json'), JSON.stringify(plan, null, 2), { flag: 'wx', mode: 0o600 });
      let failure: string | null = null;
      for (const [i, url] of urls.entries()) {
        try {
          const result = await capture.get(url);
          const sha256 = createHash('sha256').update(result.bytes).digest('hex');
          await writeFile(join(root, `${i}.html`), result.bytes, { flag: 'wx', mode: 0o600 });
          receipts.push({ url, sha256, bytes: result.bytes.length, contentType: result.contentType, retrievedAt: result.retrievedAt, entity: `${i}.html` });
        } catch (error) {
          if (captureFailureDetails) {
            const observed = contractFailureObservation(error, url);
            failure = observed.code;
            failureObservations.push(observed);
          } else {
            failure = error instanceof WinbinError ? error.code : 'INTERNAL';
          }
          break;
        }
      }
      const report = { ...plan, observedAt: new Date().toISOString(), receipts, transfer: capture.summary(), failure,
        ...(captureFailureDetails ? { failureObservations } : {}),
        bodiesPrivate: true, payloadDownloads: 0, mutations: 0, publicationAuthorized: false,
        limitations: ['Raw HTML retained privately; rights review unresolved.', 'Capture is not inventory parsing or completeness proof.',
          'Requests count actual HTTPS starts; byte count is application-received body bytes, not wire overhead.',
          'On failure stop without redirect, retry, bypass or additional discovery.'] };
      await writeFile(join(root, 'capture.json'), JSON.stringify(report, null, 2), { flag: 'wx', mode: 0o600 });
      console.log(JSON.stringify(report, null, 2));
      if (failure) process.exitCode = 1;
    } finally { await lock.close(); }
  } catch (error) {
    console.error(JSON.stringify({ ok: false, code: error instanceof WinbinError ? error.code : 'INTERNAL',
      message: 'Metadata capture stopped safely; inspect existing private state. No automatic retry.' }));
    process.exitCode = 1;
  }
}
