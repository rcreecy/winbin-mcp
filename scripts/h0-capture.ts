// Two explicit fixed HTML-only profiles. No payload acquisition or credentials.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, open, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { safeRoot } from '../src/acquisition.js';
import { WinbinError } from '../src/errors.js';
import { createH0Capture, createH0FollowupCapture, h0Budget, h0Urls, h0FollowupBudget, h0FollowupUrls } from '../src/historical-source.js';

const run = promisify(execFile);
const args = process.argv.slice(2);
if (args.length !== 1 || !['--live-metadata', '--live-followup'].includes(args[0]!)) {
  console.error('Opt-in required: h0-capture.js --live-metadata (six original GETs) or --live-followup (four authorized GETs).');
  process.exitCode = 2;
} else {
  try {
    const revision = (await run('git', ['rev-parse', 'HEAD'], { timeout: 5000, maxBuffer: 4096, windowsHide: true })).stdout.trim();
    const dirty = (await run('git', ['status', '--porcelain'], { timeout: 5000, maxBuffer: 16384, windowsHide: true })).stdout.length > 0;
    if (!/^[a-f0-9]{40}$/.test(revision) || dirty) throw new WinbinError('UNSUPPORTED', 'Clean committed source required for metadata capture.');
    const followup = args[0] === '--live-followup';
    const urls = followup ? h0FollowupUrls : h0Urls;
    const budget = followup ? h0FollowupBudget : h0Budget;
    const parent = await safeRoot(followup ? '.local/h0-followup' : '.local/h0');
    const root = join(parent, revision);
    // Never overwrite/retry an existing experiment directory, including uncertain failures.
    await mkdir(root, { mode: 0o700 });
    await safeRoot(root);
    const lock = await open(join(root, 'capture.lock'), 'wx', 0o600);
    try {
      const capture = followup ? createH0FollowupCapture() : createH0Capture();
      const receipts: object[] = [];
      const plan = { experiment: followup ? 'E-H0-02' : 'E-H0-01', sourceRevision: revision, urls, budget,
        actualPlanRequests: urls.length, methods: ['GET'], redirects: false, retries: 0 };
      await writeFile(join(root, 'dispatch.json'), JSON.stringify(plan, null, 2), { flag: 'wx', mode: 0o600 });
      let failure: string | null = null;
      for (const [i, url] of urls.entries()) {
        try {
          const result = await capture.get(url);
          const sha256 = createHash('sha256').update(result.bytes).digest('hex');
          await writeFile(join(root, `${i}.html`), result.bytes, { flag: 'wx', mode: 0o600 });
          receipts.push({ url, sha256, bytes: result.bytes.length, contentType: result.contentType, retrievedAt: result.retrievedAt, entity: `${i}.html` });
        } catch (error) { failure = error instanceof WinbinError ? error.code : 'INTERNAL'; break; }
      }
      const report = { ...plan, observedAt: new Date().toISOString(), receipts, transfer: capture.summary(), failure,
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
