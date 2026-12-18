import { createHash } from 'node:crypto';
import { z } from 'zod';
import { WinbinError } from './errors.js';
import { h0Urls } from './historical-source.js';
import type { HostedContext } from './hosted-maintenance.js';
import type { HostedRequest } from './hosted-store.js';

const policyPath = '/repos/rcreecy/winbin-mcp/contents/.github/m3-release-policy.json?ref=main';
const maximumPolicyBytes = 4096;
const time = z.iso.datetime({ precision: 3 });
const hash = /^[a-f0-9]{64}$/u;
const revision = /^[a-f0-9]{40}$/u;
const contextSchema = z.object({
  schemaVersion: z.literal(1), scope: z.literal('windows11-24h2-release-history-window-v1'),
  enabled: z.boolean(), notBefore: time.nullable(), expiresAt: time.nullable(),
  source: z.literal(h0Urls[0]!), controlRef: z.literal('refs/heads/maintenance-release-history'),
  maximumRequestsPerUtcDay: z.literal(1), maximumResponseBytes: z.literal(2 * 1024 * 1024),
  requestMilliseconds: z.literal(30_000), maximumRows: z.literal(16),
}).strict();
const contents = z.object({ type: z.literal('file'), path: z.literal('.github/m3-release-policy.json'),
  encoding: z.literal('base64'), size: z.number().int().min(1).max(maximumPolicyBytes),
  content: z.string().max(maximumPolicyBytes * 2).regex(/^[A-Za-z0-9+/=\r\n]+$/u) });

export function releaseWorkflowContext(env: NodeJS.ProcessEnv): HostedContext {
  const sourceRevision = env.GITHUB_SHA ?? '';
  const runId = env.GITHUB_RUN_ID ?? '';
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_EVENT_NAME !== 'schedule' || env.GITHUB_REF_PROTECTED !== 'true' ||
      env.GITHUB_REPOSITORY !== 'rcreecy/winbin-mcp' || env.GITHUB_REF !== 'refs/heads/main' ||
      env.GITHUB_WORKFLOW_REF !== 'rcreecy/winbin-mcp/.github/workflows/maintenance.yml@refs/heads/main' ||
      env.GITHUB_RUN_ATTEMPT !== '1' || !revision.test(sourceRevision) || !/^[1-9][0-9]{0,19}$/u.test(runId)) {
    throw new WinbinError('INVALID_INPUT', 'Release maintenance requires a first-attempt protected main schedule.');
  }
  return { sourceRevision, owner: { runId, attempt: 1 } };
}

export async function readActiveReleasePolicy(request: HostedRequest, expectedSha256: string, now: string) {
  if (!hash.test(expectedSha256) || !time.safeParse(now).success) return null;
  const response = await request('GET', policyPath);
  if (response.status !== 200) {
    const httpStatus = Number.isInteger(response.status) && response.status >= 100 && response.status <= 599
      ? response.status : null;
    throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Release policy read was not successful.', { httpStatus });
  }
  const body = contents.safeParse(response.body);
  if (!body.success) return null;
  const encoded = body.data.content.replace(/[\r\n]/gu, '');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length !== body.data.size || bytes.toString('base64') !== encoded ||
      createHash('sha256').update(bytes).digest('hex') !== expectedSha256) return null;
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown; }
  catch { return null; }
  const policy = contextSchema.safeParse(value);
  if (!policy.success || !policy.data.enabled || !policy.data.notBefore || !policy.data.expiresAt ||
      now < policy.data.notBefore || now >= policy.data.expiresAt) return null;
  return { sha256: expectedSha256, expiresAt: policy.data.expiresAt };
}

export function releaseClaimDeadline(startedAt: string, policyExpiresAt: string): string {
  const start = Date.parse(startedAt);
  const lastSlotMillisecond = Date.parse(startedAt.slice(0, 10) + 'T23:59:59.999Z');
  return new Date(Math.min(start + 12 * 60_000, lastSlotMillisecond, Date.parse(policyExpiresAt))).toISOString();
}
