// Separately authorized developer experiment only. Initialize one empty control root; never claim or publish data.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { createPublicationGitRequest } from '../src/publication-control-transport.js';
import { PublicationGitStore } from '../src/publication-git-store.js';
import { PublicationJournal, encodePublicationControl } from '../src/publication-journal.js';
import { WinbinError } from '../src/errors.js';

const run = promisify(execFile);
if (process.argv.slice(2).join(' ') !== '--live-initialize-control') {
  console.error('Separate authorization and exact opt-in required: node dist/scripts/m4-publication-control-init.js --live-initialize-control');
  process.exitCode = 2;
} else {
  let reads = 0, writes = 0;
  try {
    const sourceRevision = (await run('git', ['rev-parse', 'HEAD'], { timeout: 5000, maxBuffer: 4096, windowsHide: true })).stdout.trim();
    const dirty = (await run('git', ['status', '--porcelain'], { timeout: 5000, maxBuffer: 16384, windowsHide: true })).stdout.length !== 0;
    if (!/^[a-f0-9]{40}$/.test(sourceRevision) || dirty) throw new WinbinError('UNSUPPORTED', 'A clean committed source is required.');
    const credential = (await run('gh', ['auth', 'token', '--hostname', 'github.com'], { timeout: 5000, maxBuffer: 8192, windowsHide: true })).stdout.trim();
    const request = createPublicationGitRequest('control-write', credential), started = performance.now();
    const creates = new Set(['/git/blobs', '/git/trees', '/git/commits', '/git/refs'].map(path => '/repos/rcreecy/winbin-mcp' + path));
    const store = new PublicationGitStore(async (method, path, body) => {
      // At most sixty seconds before starting another request; each in-flight request caps at fifteen seconds.
      if (performance.now() - started > 60000) throw new WinbinError('RESOURCE_LIMIT', 'Control initialization time budget exhausted.');
      if (method === 'GET') {
        if (++reads > 24) throw new WinbinError('RESOURCE_LIMIT', 'Control initialization read budget exhausted.');
      } else if (method !== 'POST' || !creates.has(path) || ++writes > 4) {
        throw new WinbinError('UNSUPPORTED', 'Only four fixed control-object creation requests are permitted.');
      }
      return request(method, path, body);
    });
    // Never adopt/reset/overwrite existing control state. An uncertain outcome requires inspection, never a repeat write.
    if (await store.read() !== null) throw new WinbinError('UNSUPPORTED', 'Control state already exists; inspect it without resetting or retrying initialization.');
    const initialized = await new PublicationJournal(store).initialize(), record = initialized.record;
    if (writes !== 4 || record.phase !== 'idle' || record.controlRevision !== 0 || record.publishedGeneration !== 0 || record.claim !== null) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Control initialization did not produce the expected empty root.');
    }
    const present = await store.read(), expected = encodePublicationControl(record);
    if (!present || present.commit !== initialized.commit || present.parent !== null || !present.bytes.equals(expected)) {
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Control readback differs; inspect the durable state without retrying writes.');
    }
    console.log(JSON.stringify({ experiment: 'E-M4-16-CONTROL-INIT', observedAt: new Date().toISOString(), sourceRevision,
      workingTreeDirty: false, repository: 'rcreecy/winbin-mcp', ref: 'refs/heads/publication-state', reads, writeRequests: writes,
      control: { commit: present.commit, phase: record.phase, controlRevision: 0, publishedGeneration: 0,
        sha256: createHash('sha256').update(present.bytes).digest('hex') },
      publicationAuthorized: false, releaseMutations: 0,
      limitations: ['One empty control root only; no publication claim, data staging, signing or release.',
        'Immediate readback only; a separate fresh-process read is required for that durability observation.',
        'No concurrent hosted CAS, protected-history or complete publication guarantee is inferred.'],
    }, null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, code: error instanceof WinbinError ? error.code : 'UPSTREAM_UNAVAILABLE', reads, writeRequests: writes,
      message: 'Control initialization failed safely; inspect state before any further attempt. No automatic write retry.' }));
    process.exitCode = 1;
  }
}
