import { createHash } from 'node:crypto';
import { WinbinError } from './errors.js';

const SHA256 = /^[a-f0-9]{64}$/;
const REVISION = /^[a-f0-9]{40}$/;
const MAX_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_GROUPS = 32;
const MAX_INPUTS = 128;
const GROUPS = ['identity', 'headers', 'sections', 'imports', 'signing-envelope', 'similarity', 'capability-boundary', 'query', 'cleanup', 'reacquisition'] as const;
export type HistoricalBenchmarkGroup = typeof GROUPS[number];

export interface HistoricalBenchmarkInput { role: string; kind: string; sha256: string; bytes: number; evidenceSha256: string; }
export interface HistoricalBenchmarkMetrics {
  samples: number; wallMs: number | null; cpuUserMicros: number | null; cpuSystemMicros: number | null;
  peakCommitBytes: number | null; transientBytes: number | null; outputBytes: number | null;
  queryP95Ms: number | null; cacheHits: number | null; cacheMisses: number | null;
  cleanupFailures: number | null; deferred: number | null; failed: number | null;
}
export interface HistoricalBenchmarkGroupReport { group: HistoricalBenchmarkGroup; status: 'complete' | 'partial' | 'unsupported' | 'failed'; metrics: HistoricalBenchmarkMetrics; failure: string | null; }
export interface HistoricalBenchmarkReport {
  schemaVersion: 1 | 2; sourceRevision: string; codeSha256: string; configurationSha256: string; schemaSha256: string;
  inputs: HistoricalBenchmarkInput[]; groups: HistoricalBenchmarkGroupReport[]; skewFixture: boolean; malformedFixture: boolean; limitations: string[]; reportSha256: string;
}

function invalid(message: string): never { throw new WinbinError('INVALID_INPUT', message); }
function exact(value: Record<string, unknown>, keys: readonly string[]): void { if (Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))) invalid('Historical benchmark report has unsupported fields.'); }
function boundedText(value: unknown, label: string): string { if (typeof value !== 'string' || value.length < 1 || value.length > 256 || value.includes('\0')) invalid(`${label} is invalid.`); return value; }
function digest(value: unknown, label: string): string { if (typeof value !== 'string' || !SHA256.test(value)) invalid(`${label} is invalid.`); return value; }
function nonnegative(value: unknown, label: string, max = MAX_BYTES): number { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) invalid(`${label} is outside its bound.`); return value; }
function duration(value: unknown, label: string, schemaVersion: 1 | 2): number {
  if (schemaVersion === 1) return nonnegative(value, label, 86_400_000);
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 86_400_000) invalid(`${label} is outside its bound.`);
  return value;
}

const canonical = (value: Omit<HistoricalBenchmarkReport, 'reportSha256'>): Buffer => Buffer.from(JSON.stringify(value), 'utf8');

/** Validate a bounded V-HIST-01 evidence envelope; this does not assert that the gate passed. */
export function verifyHistoricalBenchmarkReport(value: unknown): HistoricalBenchmarkReport {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Historical benchmark report must be an object.');
  const root = value as Record<string, unknown>;
  exact(root, ['schemaVersion', 'sourceRevision', 'codeSha256', 'configurationSha256', 'schemaSha256', 'inputs', 'groups', 'skewFixture', 'malformedFixture', 'limitations', 'reportSha256']);
  const { schemaVersion } = root;
  if ((schemaVersion !== 1 && schemaVersion !== 2) || typeof root.sourceRevision !== 'string' || !REVISION.test(root.sourceRevision)) invalid('Historical benchmark source revision is invalid.');
  const codeSha256 = digest(root.codeSha256, 'Code identity'), configurationSha256 = digest(root.configurationSha256, 'Configuration identity'), schemaSha256 = digest(root.schemaSha256, 'Schema identity');
  const reportSha256 = digest(root.reportSha256, 'Report digest');
  if (!Array.isArray(root.inputs) || root.inputs.length < 2 || root.inputs.length > MAX_INPUTS) invalid('Historical benchmark input set is outside its bound.');
  const inputs = root.inputs.map(raw => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid('Historical benchmark input must be an object.');
    const item = raw as Record<string, unknown>; exact(item, ['role', 'kind', 'sha256', 'bytes', 'evidenceSha256']);
    return { role: boundedText(item.role, 'Input role'), kind: boundedText(item.kind, 'Input kind'), sha256: digest(item.sha256, 'Input digest'), bytes: nonnegative(item.bytes, 'Input bytes', MAX_BYTES), evidenceSha256: digest(item.evidenceSha256, 'Input evidence digest') };
  });
  const seenGroups = new Set<string>();
  if (!Array.isArray(root.groups) || root.groups.length < 1 || root.groups.length > MAX_GROUPS) invalid('Historical benchmark groups are outside their bound.');
  const groups = root.groups.map(raw => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid('Historical benchmark group must be an object.');
    const group = raw as Record<string, unknown>; exact(group, ['group', 'status', 'metrics', 'failure']);
    if (typeof group.group !== 'string' || !GROUPS.includes(group.group as HistoricalBenchmarkGroup) || seenGroups.has(group.group)) invalid('Historical benchmark group identity is invalid or duplicated.');
    seenGroups.add(group.group);
    if (group.status !== 'complete' && group.status !== 'partial' && group.status !== 'unsupported' && group.status !== 'failed') invalid('Historical benchmark group status is invalid.');
    if (!group.metrics || typeof group.metrics !== 'object' || Array.isArray(group.metrics)) invalid('Historical benchmark metrics are invalid.');
    const metrics = group.metrics as Record<string, unknown>; exact(metrics, ['samples', 'wallMs', 'cpuUserMicros', 'cpuSystemMicros', 'peakCommitBytes', 'transientBytes', 'outputBytes', 'queryP95Ms', 'cacheHits', 'cacheMisses', 'cleanupFailures', 'deferred', 'failed']);
    const allowUnmeasured = schemaVersion === 2 && group.status !== 'complete';
    const quantity = (value: unknown, label: string, max?: number) =>
      allowUnmeasured && value === null ? null : nonnegative(value, label, max);
    const queryP95Ms = metrics.queryP95Ms === null ? null : duration(metrics.queryP95Ms, 'Query p95 milliseconds', schemaVersion);
    const parsedMetrics = {
      samples: nonnegative(metrics.samples, 'Samples', 1_000_000),
      wallMs: allowUnmeasured && metrics.wallMs === null ? null : duration(metrics.wallMs, 'Wall milliseconds', schemaVersion),
      cpuUserMicros: quantity(metrics.cpuUserMicros, 'User CPU microseconds', Number.MAX_SAFE_INTEGER),
      cpuSystemMicros: quantity(metrics.cpuSystemMicros, 'System CPU microseconds', Number.MAX_SAFE_INTEGER),
      peakCommitBytes: quantity(metrics.peakCommitBytes, 'Peak commit bytes'),
      transientBytes: quantity(metrics.transientBytes, 'Transient bytes'),
      outputBytes: quantity(metrics.outputBytes, 'Output bytes'),
      queryP95Ms,
      cacheHits: quantity(metrics.cacheHits, 'Cache hits', 1_000_000),
      cacheMisses: quantity(metrics.cacheMisses, 'Cache misses', 1_000_000),
      cleanupFailures: quantity(metrics.cleanupFailures, 'Cleanup failures', 1_000_000),
      deferred: quantity(metrics.deferred, 'Deferred count', 1_000_000),
      failed: quantity(metrics.failed, 'Failed count', 1_000_000),
    };
    if (group.group === 'query' && group.status === 'complete' && (parsedMetrics.samples === 0 || queryP95Ms === null)) {
      invalid('Complete historical query evidence requires measured samples and p95 latency.');
    }
    if (schemaVersion === 2 && queryP95Ms !== null && parsedMetrics.samples === 0) {
      invalid('Historical query latency requires measured samples.');
    }
    const failure = group.failure === null ? null : boundedText(group.failure, 'Group failure');
    if ((group.status === 'failed' || group.status === 'partial' || group.status === 'unsupported') && failure === null) invalid('Non-complete benchmark groups require a failure or limitation reason.');
    if (group.status === 'complete' && failure !== null) invalid('Complete benchmark groups cannot retain a failure reason.');
    return { group: group.group as HistoricalBenchmarkGroup, status: group.status, metrics: parsedMetrics, failure };
  });
  if (typeof root.skewFixture !== 'boolean' || typeof root.malformedFixture !== 'boolean') invalid('Historical benchmark fixture flags are invalid.');
  if (!Array.isArray(root.limitations) || root.limitations.length > 64 || root.limitations.some(value => typeof value !== 'string' || value.length < 1 || value.length > 512)) invalid('Historical benchmark limitations are invalid.');
  const base = { schemaVersion, sourceRevision: root.sourceRevision as string, codeSha256, configurationSha256, schemaSha256, inputs, groups, skewFixture: root.skewFixture as boolean, malformedFixture: root.malformedFixture as boolean, limitations: [...root.limitations] as string[] } as Omit<HistoricalBenchmarkReport, 'reportSha256'>;
  if (createHash('sha256').update(canonical(base)).digest('hex') !== reportSha256) invalid('Historical benchmark report digest mismatch.');
  return { ...base, reportSha256 };
}
