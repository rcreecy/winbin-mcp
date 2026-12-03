// Developer-only read-only policy observation. No draft creation, settings mutation, signing or release publication.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { checkPublicationRepository } from '../src/publication-preflight.js';
import { WinbinError } from '../src/errors.js';

const run = promisify(execFile);
const API_VERSION = '2026-03-10';
async function api(path: string, maximum: number) {
  const { stdout } = await run('gh', ['api', '--hostname', 'github.com', '--include', '-H', `X-GitHub-Api-Version: ${API_VERSION}`, path],
    { windowsHide: true, timeout: 15000, maxBuffer: maximum });
  const divider = /\r?\n\r?\n/.exec(stdout);
  if (!divider || !/^HTTP\/\S+ 200(?:\s|$)/.test(stdout)) throw new WinbinError('UPSTREAM_UNAVAILABLE', 'Policy API read was not a complete HTTP 200 response.');
  const headers = stdout.slice(0, divider.index);
  const metadata = { httpStatus: 200, requestedApiVersion: API_VERSION,
    selectedApiVersion: /^x-github-api-version-selected:\s*([^\r\n]+)$/im.exec(headers)?.[1]?.trim() ?? null,
    responseDate: /^date:\s*([^\r\n]+)$/im.exec(headers)?.[1]?.trim() ?? null };
  return { metadata, body: JSON.parse(stdout.slice(divider.index + divider[0].length)) as unknown };
}

if (process.argv.slice(2).join(' ') !== '--live') {
  console.error('Opt-in required: node dist/scripts/m4-publication-readiness.js --live (two fixed read-only GitHub API queries).');
  process.exitCode = 2;
} else {
  try {
    const sourceRevision = (await run('git', ['rev-parse', 'HEAD'], { timeout: 5000, maxBuffer: 4096, windowsHide: true })).stdout.trim();
    const workingTreeDirty = (await run('git', ['status', '--porcelain'], { timeout: 5000, maxBuffer: 16384, windowsHide: true })).stdout.length !== 0;
    if (!/^[a-f0-9]{40}$/.test(sourceRevision)) throw new WinbinError('INTEGRITY_FAILURE', 'Invalid proof source revision.');
    const repository = await api('repos/rcreecy/winbin-mcp', 128 * 1024);
    const policy = await api('repos/rcreecy/winbin-mcp/immutable-releases', 4096);
    let readiness: 'policy-ready' | 'not-ready' = 'policy-ready';
    let reasonCode: string | null = null;
    try { checkPublicationRepository(repository.body, policy.body); }
    catch (error) {
      if (!(error instanceof WinbinError)) throw error;
      readiness = 'not-ready'; reasonCode = error.code;
    }
    const body = policy.body as Record<string, unknown> | null;
    console.log(JSON.stringify({ experiment: 'E-M4-11-READINESS', observedAt: new Date().toISOString(), sourceRevision, workingTreeDirty,
      scope: 'fixed repository and immutable-release policy only', transport: 'developer gh API with existing access; not credential-free',
      repository: repository.metadata, immutablePolicy: { ...policy.metadata,
        enabled: typeof body?.enabled === 'boolean' ? body.enabled : null,
        enforcedByOwner: typeof body?.enforced_by_owner === 'boolean' ? body.enforced_by_owner : null },
      readiness, reasonCode, publicationAuthorized: false, mutations: 0,
      limitations: ['Read-only snapshot; no atomic publish guarantee or actual draft/tag/asset verification.',
        'No rights review or genuine v2 attestation verified; no publication authorization is inferred.',
        'CLI/API failure fails the probe; no automatic retry or settings change.'],
    }, null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, code: error instanceof WinbinError ? error.code : 'UPSTREAM_UNAVAILABLE',
      message: 'Read-only publication readiness observation failed safely; no mutation or automatic retry.' }));
    process.exitCode = 1;
  }
}
