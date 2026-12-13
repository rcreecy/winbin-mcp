import { createSign } from 'node:crypto';
import { WinbinError } from '../src/errors.js';
import { githubControlRequest } from '../src/hosted-store.js';

const repository = 'rcreecy/winbin-mcp';
const appId = 6200818;
const clientId = 'Iv23li5thvBmIW0fGMTY';
const installationId = 192535100;
const slug = 'winbin-mcp-maintenance';
const permissions = { actions: 'read', contents: 'write', metadata: 'read' };

function refuse(): never {
  throw new WinbinError('INTEGRITY_FAILURE', 'GitHub App verification did not match the reviewed scope.');
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return refuse();
  return value as Record<string, unknown>;
}

function checkPermissions(value: unknown) {
  const actual = record(value);
  if (Object.keys(actual).length !== Object.keys(permissions).length ||
      Object.entries(permissions).some(([name, permission]) => actual[name] !== permission)) refuse();
}

async function read(path: string, credential: string): Promise<Record<string, unknown>> {
  const result = await githubControlRequest('GET', path, undefined, credential);
  if (result.status !== 200) return refuse();
  return record(result.body);
}

function appJwt(key: string): string {
  const now = Math.floor(Date.now() / 1000);
  const base64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = `${base64({ alg: 'RS256', typ: 'JWT' })}.${base64({ iat: now - 30, exp: now + 120, iss: String(appId) })}`;
  return `${input}.${createSign('RSA-SHA256').update(input).sign(key, 'base64url')}`;
}

try {
  const phase = process.argv[2];
  const sha = process.env.GITHUB_SHA ?? '';
  if (process.argv.length !== 3 || (phase !== 'app' && phase !== 'repositories') ||
      process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
      process.env.GITHUB_RUN_ATTEMPT !== '1' || process.env.GITHUB_REPOSITORY !== repository ||
      process.env.GITHUB_REF !== 'refs/heads/main' || process.env.GITHUB_REF_PROTECTED !== 'true' ||
      process.env.GITHUB_WORKFLOW_REF !== `${repository}/.github/workflows/maintenance.yml@refs/heads/main` ||
      !/^[0-9a-f]{40}$/u.test(sha) || process.env.EXPECTED_SOURCE !== sha) refuse();

  const key = process.env.RELEASE_APP_KEY;
  const token = process.env.RELEASE_METADATA_TOKEN;
  if (phase === 'app') {
    if (!key || token || key.length > 16_384) refuse();
    const jwt = appJwt(key);
    const app = await read('/app', jwt);
    const installation = await read(`/app/installations/${installationId}`, jwt);
    if (app.id !== appId || app.client_id !== clientId || app.slug !== slug || record(app.owner).login !== 'rcreecy' ||
        installation.id !== installationId || installation.app_id !== appId || installation.app_slug !== slug ||
        record(installation.account).login !== 'rcreecy' || installation.repository_selection !== 'selected' ||
        installation.suspended_at !== null) refuse();
    checkPermissions(app.permissions);
    checkPermissions(installation.permissions);
    console.log(JSON.stringify({ phase, sourceRevision: sha, appId, clientId, installationId, slug, permissions }));
  } else {
    if (key || !token || process.env.RELEASE_ACTUAL_INSTALLATION_ID !== String(installationId)) refuse();
    const result = await read('/installation/repositories?per_page=2', token);
    if (result.total_count !== 1 || !Array.isArray(result.repositories) || result.repositories.length !== 1 ||
        record(result.repositories[0]).full_name !== repository) refuse();
    console.log(JSON.stringify({ phase, sourceRevision: sha, installationId, tokenRepository: repository }));
  }
} catch (error) {
  const code = error instanceof WinbinError ? error.code : 'INTERNAL';
  console.error(JSON.stringify({ code, message: 'App verification refused safely.' }));
  process.exitCode = 1;
}
