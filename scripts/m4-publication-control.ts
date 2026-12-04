// Developer-only read proof. No Git/ref/release mutation or signing; no credentials in output.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { createPublicationGitRequest } from '../src/publication-control-transport.js';
import { PublicationGitStore } from '../src/publication-git-store.js';
import { decodePublicationControl } from '../src/publication-journal.js';
import { WinbinError } from '../src/errors.js';

const run = promisify(execFile);
if (process.argv.slice(2).join(' ') !== '--live') {
  console.error('Opt-in required: node dist/scripts/m4-publication-control.js --live (fixed read-only control queries).');
  process.exitCode = 2;
} else {
  try {
    const sourceRevision = (await run('git', ['rev-parse', 'HEAD'], { timeout: 5000, maxBuffer: 4096, windowsHide: true })).stdout.trim();
    const workingTreeDirty = (await run('git', ['status', '--porcelain'], { timeout: 5000, maxBuffer: 16384, windowsHide: true })).stdout.length !== 0;
    if (!/^[a-f0-9]{40}$/.test(sourceRevision) || workingTreeDirty) throw new WinbinError('UNSUPPORTED', 'A clean committed source is required for this proof.');
    // Capture existing developer access privately. Never copy the token into process.env, arguments, files or diagnostics.
    const credential = (await run('gh', ['auth', 'token', '--hostname', 'github.com'], { timeout: 5000, maxBuffer: 8192, windowsHide: true })).stdout.trim();
    const request = createPublicationGitRequest('read-only', credential);
    let requests = 0;
    const store = new PublicationGitStore(async (method, path, body) => {
      if (method !== 'GET' || ++requests > 8) throw new WinbinError('RESOURCE_LIMIT', 'Read-only publication proof request budget exceeded.');
      return request(method, path, body);
    });
    const head = await store.read();
    const record = head ? decodePublicationControl(head.bytes) : null;
    console.log(JSON.stringify({ experiment: 'E-M4-15-CONTROL-READ', observedAt: new Date().toISOString(), sourceRevision,
      workingTreeDirty, repository: 'rcreecy/winbin-mcp', repositoryId: 1480954989, apiVersion: '2026-03-10',
      transport: 'native fixed-host HTTPS with privately captured existing developer gh credential',
      requests, mutations: 0, publicationAuthorized: false,
      control: head ? { present: true, commit: head.commit, controlRevision: record!.controlRevision, phase: record!.phase,
        sha256: createHash('sha256').update(head.bytes).digest('hex') } : { present: false },
      limitations: ['Read-only snapshot, not a hosted control-write/CAS/durability proof.',
        'No release, signing, rights approval or production synchronization authority.',
        'No credential content, private paths or owner identity is emitted; no automatic retry.'],
    }, null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, code: error instanceof WinbinError ? error.code : 'UPSTREAM_UNAVAILABLE',
      message: 'Read-only publication control proof failed safely; no mutation or automatic retry.' }));
    process.exitCode = 1;
  }
}
