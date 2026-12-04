// Captures six fixed public HTML entities only. No payload acquisition or credentials.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, open, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { safeRoot } from '../src/acquisition.js';
import { WinbinError } from '../src/errors.js';
import { createH0Capture, h0Budget, h0Urls } from '../src/historical-source.js';

const run = promisify(execFile);
if (process.argv.slice(2).join(' ') !== '--live-metadata') {
  console.error('Opt-in required: node dist/scripts/h0-capture.js --live-metadata (six fixed HTML GETs only).');
  process.exitCode = 2;
} else {
  try {
    const revision = (await run('git', ['rev-parse', 'HEAD'], { timeout: 5000, maxBuffer: 4096, windowsHide: true })).stdout.trim();
    const dirty = (await run('git', ['status', '--porcelain'], { timeout: 5000, maxBuffer: 16384, windowsHide: true })).stdout.length > 0;
    if (!/^[a-f0-9]{40}$/.test(revision) || dirty) throw new WinbinError('UNSUPPORTED', 'Clean committed source required for metadata capture.');
    const parent = await safeRoot('.local/h0');
    const root = join(parent, revision);
    // Never overwrite/retry an existing experiment directory, including uncertain failures.
    await mkdir(root, { mode: 0o700 });
    await safeRoot(root);
    const lock = await open(join(root, 'capture.lock'), 'wx', 0o600);
    try {
      const capture = createH0Capture();
      const receipts: object[] = [];
      const plan = { experiment: 'E-H0-01', sourceRevision: revision, urls: h0Urls, budget: h0Budget,
        actualPlanRequests: h0Urls.length, methods: ['GET'], redirects: false, retries: 0 };
      await writeFile(join(root, 'dispatch.json'), JSON.stringify(plan, null, 2), { flag: 'wx', mode: 0o600 });
      let failure: string | null = null;
      for (const [i, url] of h0Urls.entries()) {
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
