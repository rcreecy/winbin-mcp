import { createHash } from 'node:crypto';
import { z } from 'zod';
import { WinbinError } from './errors.js';

const maxDocument = 256 * 1024;
const GiB = 1024 ** 3;
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const token = z.string().min(1).max(64).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/);
const text = z.string().min(1).max(96).regex(/^\P{Cc}+$/u);
const count = (maximum: number) => z.number().int().min(1).max(maximum);
const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const date = z.iso.datetime({ precision: 3 });
const kb5041585NoWindowPolicySha256 = '5d4bce688be932801570826281c8b948aae63dfe7922a7e3bbf43a91dcbeb36f';
const kb5041585BatchSha256 = 'cc3703441e0acfe5a42bab2468f101a2ea722cf4ffe8e27f6447155a2a51d8cb';
const scope = z.object({
  source: z.literal('microsoft-update-catalog'),
  format: z.enum(['cab', 'msu']),
  product: text,
  branch: token,
  architecture: z.enum(['x64', 'x86', 'arm64']),
}).strict();
const approvedScope = scope.extend({ rightsEvidenceSha256: sha });
const policySchema = z.object({
  schemaVersion: z.literal(1), id: token, notBefore: date.nullable(), expiresAt: date.nullable(),
  scopes: z.array(approvedScope).min(1).max(32),
  limits: z.object({
    packages: count(64), fileBytes: count(2 * GiB), transferBytes: count(24 * GiB),
    retainedBytes: count(16 * GiB), scratchBytes: count(16 * GiB), wallMs: count(8 * 60 * 60 * 1000),
    attemptsPerFile: count(3),
  }).strict(),
  retention: z.object({
    location: z.literal('private'), maxDays: count(365), redistribution: z.literal('forbidden'),
    rejection: z.literal('discard-payload'),
  }).strict(),
}).strict();
const candidate = scope.extend({
  updateId: z.string().regex(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/),
  privateLocator: z.string().max(2048),
  size: count(2 * GiB), expectedSha256: sha, declarationSha256: sha, fileLengthReceiptSha256: sha,
  prerequisiteEvidenceSha256: sha, attemptTimeoutMs: count(30 * 60 * 1000),
});
const batchSchema = z.object({ schemaVersion: z.literal(1), items: z.array(candidate).min(1).max(64) }).strict();

function parse<T>(bytes: Buffer, schema: z.ZodType<T>): T {
  if (bytes.length < 1 || bytes.length > maxDocument) throw new WinbinError('RESOURCE_LIMIT', 'Acquisition policy document size is out of bounds.');
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new WinbinError('INVALID_INPUT', 'Invalid acquisition policy or batch JSON.'); }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new WinbinError('INVALID_INPUT', 'Invalid acquisition policy or batch fields.');
  return parsed.data;
}

function scopeKey(value: z.infer<typeof scope>): string {
  return JSON.stringify([value.source, value.format, value.product, value.branch, value.architecture]);
}

export function matchesHistoricalAcquisitionProvider(locator: string, format: z.infer<typeof scope>['format']): boolean {
  try {
    const url = new URL(locator);
    return url.href === locator && url.origin === 'https://catalog.sf.dl.delivery.mp.microsoft.com' &&
      !url.username && !url.password && !url.search && !url.hash && !/[?#]/.test(locator) &&
      /^\/filestreamingservice\/files\/[a-f0-9-]+\/public\/[a-zA-Z0-9_.-]+\.(cab|msu)$/.test(url.pathname) &&
      url.pathname.endsWith('.' + format);
  } catch { return false; }
}

/**
 * Plan a serial batch against the current policy digest supplied by the trusted operator.
 * A plan has no fetch authority, aggregate balance, or claim on a worker.
 */
export function planHistoricalAcquisition(policyBytes: Buffer, activePolicySha256: string | null, batchBytes: Buffer, now: string) {
  if (policyBytes.length > maxDocument) throw new WinbinError('RESOURCE_LIMIT', 'Acquisition policy document size is out of bounds.');
  const policySha256 = digest(policyBytes);
  if (activePolicySha256 !== policySha256) throw new WinbinError('OFFLINE', 'No active authorization for this acquisition policy.');
  const policy = parse(policyBytes, policySchema);
  if (!date.safeParse(now).success) {
    throw new WinbinError('OFFLINE', 'The acquisition policy clock is invalid.');
  }
  if (policy.notBefore === null || policy.expiresAt === null) {
    if (policy.notBefore !== null || policy.expiresAt !== null || policySha256 !== kb5041585NoWindowPolicySha256 ||
        batchBytes.length > maxDocument || digest(batchBytes) !== kb5041585BatchSha256) {
      throw new WinbinError('OFFLINE', 'Omitting the acquisition window requires the exact KB5041585 policy and batch.');
    }
  } else if (policy.notBefore >= policy.expiresAt || now < policy.notBefore || now >= policy.expiresAt) {
    throw new WinbinError('OFFLINE', 'Acquisition policy is outside its active time window.');
  }
  const approvals = new Map(policy.scopes.map(entry => [scopeKey(entry), entry.rightsEvidenceSha256]));
  if (approvals.size !== policy.scopes.length) throw new WinbinError('INVALID_INPUT', 'Acquisition policy contains overlapping scopes.');
  const batch = parse(batchBytes, batchSchema);
  const seen = new Set<string>();
  const locators = new Set<string>();
  const reservation = { packages: batch.items.length, requests: 0, transferBytes: 0, retainedBytes: 0, scratchBytes: 0, wallMs: 0 };
  const items = batch.items.map(({ privateLocator, ...item }) => {
    const rightsEvidenceSha256 = approvals.get(scopeKey(item));
    if (!rightsEvidenceSha256) throw new WinbinError('UNSUPPORTED', 'Historical acquisition requires approval for this product scope.');
    if (!matchesHistoricalAcquisitionProvider(privateLocator, item.format)) throw new WinbinError('INVALID_INPUT', 'Unapproved historical acquisition locator.');
    const locatorSha256 = digest(privateLocator);
    if (seen.has(item.expectedSha256) || locators.has(locatorSha256)) {
      throw new WinbinError('INVALID_INPUT', 'Historical acquisition batch contains duplicate or conflicting input.');
    }
    seen.add(item.expectedSha256);
    locators.add(locatorSha256);
    if (item.size > policy.limits.fileBytes) throw new WinbinError('RESOURCE_LIMIT', 'Historical acquisition exceeds the per-file budget.');
    reservation.requests += policy.limits.attemptsPerFile;
    reservation.transferBytes += item.size * policy.limits.attemptsPerFile;
    reservation.retainedBytes += item.size;
    reservation.scratchBytes = Math.max(reservation.scratchBytes, item.size);
    reservation.wallMs += item.attemptTimeoutMs * policy.limits.attemptsPerFile;
    return { ...item, locatorSha256, rightsEvidenceSha256 };
  }).sort((a, b) => a.locatorSha256.localeCompare(b.locatorSha256));
  const limited = ['packages', 'transferBytes', 'retainedBytes', 'scratchBytes', 'wallMs'] as const;
  if (limited.some(key => reservation[key] > policy.limits[key])) {
    throw new WinbinError('RESOURCE_LIMIT', 'Historical acquisition exceeds the batch budget.');
  }
  if (policy.expiresAt !== null && Date.parse(now) + reservation.wallMs > Date.parse(policy.expiresAt)) {
    throw new WinbinError('OFFLINE', 'The historical acquisition budget exceeds the approval time window.');
  }
  const plan = {
    schemaVersion: 1, mode: 'planning-only', policyId: policy.id, policySha256,
    expiresAt: policy.expiresAt, retention: policy.retention, limits: policy.limits, attemptsPerFile: policy.limits.attemptsPerFile,
    reservation, items,
  } as const;
  return { ...plan, planSha256: digest(JSON.stringify(plan)) };
}
