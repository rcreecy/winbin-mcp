import { createHash } from 'node:crypto';
import { WinbinError } from '../src/errors.js';
import { verifyHistoricalBenchmarkReport } from '../src/historical-benchmark.js';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const MAX_BYTES = 2 * 1024 * 1024 * 1024;
interface Binding {
  runId: string; sourceRevision: string; configurationSha256: string; workloadSha256: string;
  scope: { kind: 'dedicated-group'; group: 'identity' };
}
export interface SyntheticJobPin { binding: Binding; supervisorSha256: string; receiptSha256: string; }
function invalid(message: string): never { throw new WinbinError('INVALID_INPUT', message); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Invalid synthetic receipt object.');
  return value as Record<string, unknown>;
}
function counter(receipt: Record<string, unknown>, key: string, maximum = MAX_BYTES, integer = true): number | null {
  const value = receipt[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > maximum || (integer && !Number.isSafeInteger(value))) {
    invalid(`Invalid synthetic counter: ${key}.`);
  }
  return value;
}

/** Trusted fixture pin must be supplied independently, never derived from an incoming packet. */
export function createSyntheticJobProjector(expected: SyntheticJobPin) {
  const pin = structuredClone(expected);
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(pin.binding.runId) || !/^[a-f0-9]{40}$/.test(pin.binding.sourceRevision) ||
      [pin.binding.configurationSha256, pin.binding.workloadSha256, pin.supervisorSha256, pin.receiptSha256].some(value => !/^[a-f0-9]{64}$/.test(value)) ||
      pin.binding.scope.kind !== 'dedicated-group' || pin.binding.scope.group !== 'identity') invalid('Invalid independent synthetic pin.');
  let consumed = false;
  return (raw: string, targetGroup: string) => {
    if (consumed) invalid('Synthetic receipt has already been consumed.');
    if (targetGroup !== pin.binding.scope.group) invalid('Synthetic job is not dedicated to the requested group.');
    if (typeof raw !== 'string' || Buffer.byteLength(raw) > 16_384) invalid('Synthetic receipt exceeds its bound.');
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { invalid('Invalid synthetic receipt JSON.'); }
    const packet = object(parsed);
    if (packet.kind !== 'hand-built-b0-fixture-v1' || JSON.stringify(packet.binding) !== JSON.stringify(pin.binding)) invalid('Synthetic receipt binding mismatch.');
    if (sha(raw) !== pin.receiptSha256) invalid('Synthetic receipt does not match independently pinned bytes.');
    const receipt = object(packet.receipt), result = object(receipt.result);
    if (receipt.experiment !== 'B0-NATIVE-JOB' || result.sourceRevision !== pin.binding.sourceRevision ||
        receipt.sourceWorkingTreeDirty !== false || receipt.supervisorSha256 !== pin.supervisorSha256) invalid('Synthetic B0 provenance mismatch.');
    const wall = counter(receipt, 'wallMs', 1_800_000, false);
    const user = counter(receipt, 'familyUserCpuMs', Number.MAX_SAFE_INTEGER / 1000, false);
    const kernel = counter(receipt, 'familyKernelCpuMs', Number.MAX_SAFE_INTEGER / 1000, false);
    const peak = counter(receipt, 'familyPeakCommittedBytes');
    const projection = {
      evidenceKind: 'hand-built-synthetic-only', binding: structuredClone(pin.binding), receiptSha256: pin.receiptSha256,
      group: pin.binding.scope.group,
      peakCommit: { status: peak === null ? 'unavailable' : 'available-fixture', value: peak, unit: 'bytes',
        scope: 'Dedicated job family committed-memory peak; supervisor overhead excluded. Not RSS.' },
      metrics: { samples: 1, wallMs: wall === null ? null : Math.ceil(wall),
        cpuUserMicros: user === null ? null : Math.ceil(user * 1000), cpuSystemMicros: kernel === null ? null : Math.ceil(kernel * 1000),
        peakCommitBytes: peak, transientBytes: counter(receipt, 'sampledWorkspacePeakBytes'), outputBytes: null,
        queryP95Ms: null, cacheHits: null, cacheMisses: null, cleanupFailures: null, deferred: null, failed: null },
      jobIo: { readTransferBytes: counter(receipt, 'jobReadTransferBytes', Number.MAX_SAFE_INTEGER),
        writeTransferBytes: counter(receipt, 'jobWriteTransferBytes', Number.MAX_SAFE_INTEGER),
        physicalDiskBytes: null, scope: 'Job transfers include all handles, pipes and runtime reads; not physical disk traffic.' },
    };
    // One receipt may contribute once to one group in this projector instance. No durable/global replay claim.
    consumed = true;
    return projection;
  };
}

const WORKLOAD = 'synthetic-ascii-a:4096:iterations=16';
const BINDING: Binding = {
  runId: 'synthetic-job-identity-001', sourceRevision: 'c0f1c644aa35499cb5b3e29731f04084643f2933',
  configurationSha256: 'e041291d697a6f00ec727fe8ea9fae42bccec5ab2171a0363b9d79a6a9bdbef7',
  workloadSha256: '35928f1454e0283b4fb5513763ae3d4c0b9d2b50ca38d3fb2322b5ee82c219c2',
  scope: { kind: 'dedicated-group', group: 'identity' },
};
// Fixed anchors computed independently from the three hand-authored fixture packets, not from caller data.
const SUPERVISOR = '844447abd48c734800a0c6751cb9a69d91d5a2d3f5c0a70cee44205f324ca429';
const PINS = {
  available: 'c3d973e8d4ed28cf4c4d739b729982f71f243c8ba95efb47952b23f8ff473038',
  'absent-peak': 'b8e8356b13fae0974f83fa882114c13fbef82b5691345672e259babfa9ad7733',
  'absent-all': 'dffa6ede4127555132f15db2e0a0ca874038dfcda8b20792b79d52caa4f6f137',
} as const;
export function syntheticJobFixture(name: keyof typeof PINS) {
  const number = name === 'available' ? 1 : name === 'absent-peak' ? 2 : 3;
  const binding = { ...structuredClone(BINDING), runId: `synthetic-job-identity-00${number}` };
  // Selected existing B0 fields; no B0 code, native job, file payload or worker is invoked.
  const receipt: Record<string, unknown> = { experiment: 'B0-NATIVE-JOB', result: { sourceRevision: binding.sourceRevision },
    supervisorSha256: SUPERVISOR, sourceWorkingTreeDirty: false, wallMs: 12.25, familyUserCpuMs: 4.5, familyKernelCpuMs: 2.25,
    familyPeakCommittedBytes: 8388608, sampledWorkspacePeakBytes: 256, jobReadTransferBytes: 8192, jobWriteTransferBytes: 4096 };
  if (name !== 'available') { delete receipt.familyPeakCommittedBytes; receipt.sampledRssBytes = 67108864; }
  if (name === 'absent-all') {
    for (const key of ['wallMs', 'familyUserCpuMs', 'familyKernelCpuMs', 'sampledWorkspacePeakBytes', 'jobReadTransferBytes', 'jobWriteTransferBytes']) delete receipt[key];
  }
  return { raw: JSON.stringify({ kind: 'hand-built-b0-fixture-v1', binding, receipt }),
    pin: { binding, supervisorSha256: SUPERVISOR, receiptSha256: PINS[name] } };
}

export function runSyntheticJobReceiptProof() {
  const cases = (['available', 'absent-peak', 'absent-all'] as const).map(name => {
    const fixture = syntheticJobFixture(name);
    const project = createSyntheticJobProjector(fixture.pin);
    const projection = project(fixture.raw, 'identity');
    const query = { group: 'query', status: 'unsupported', metrics: { samples: 0, wallMs: null, cpuUserMicros: null, cpuSystemMicros: null,
      peakCommitBytes: null, transientBytes: null, outputBytes: 0, queryP95Ms: null, cacheHits: null, cacheMisses: null,
      cleanupFailures: null, deferred: 1, failed: null }, failure: 'No query measurement exists in this hand-built fixture.' };
    const body = { schemaVersion: 1, sourceRevision: fixture.pin.binding.sourceRevision, codeSha256: SUPERVISOR,
      configurationSha256: fixture.pin.binding.configurationSha256, schemaSha256: sha('hand-built-job-projection-v1'),
      inputs: [{ role: 'synthetic-workload-declaration', kind: 'hand-built-fixture', sha256: fixture.pin.binding.workloadSha256,
        bytes: Buffer.byteLength(WORKLOAD), evidenceSha256: sha(WORKLOAD) },
      { role: 'synthetic-receipt', kind: 'hand-built-fixture', sha256: fixture.pin.receiptSha256,
        bytes: Buffer.byteLength(fixture.raw), evidenceSha256: fixture.pin.receiptSha256 }],
      groups: [{ group: projection.group, status: 'partial', metrics: projection.metrics, failure: 'Receipt does not supply output, cache or cleanup outcomes.' }, query],
      skewFixture: false, malformedFixture: false, limitations: ['Hand-built synthetic receipts only; no native measurement or historical acceptance.'] };
    const candidate = { ...body, reportSha256: sha(JSON.stringify(body)) };
    const missingNumericFields = candidate.groups.flatMap(group => Object.entries(group.metrics)
      .filter(([key, value]) => key !== 'queryP95Ms' && value === null).map(([key]) => `${group.group}.${key}`));
    let refusal: { code: string; message: string };
    try { verifyHistoricalBenchmarkReport(candidate); throw new Error('Unexpected acceptance of unavailable counters.'); }
    catch (error) {
      if (!(error instanceof WinbinError) || error.code !== 'INVALID_INPUT') throw error;
      refusal = { code: error.code, message: error.message };
    }
    let replayRejected = false;
    try { project(fixture.raw, 'identity'); }
    catch (error) { if (!(error instanceof WinbinError) || error.message !== 'Synthetic receipt has already been consumed.') throw error; replayRejected = true; }
    return { name, projection, replayRejected, missingNumericFields, historicalValidation: { status: 'refused', refusal, candidate } };
  });
  return { kind: 'synthetic-job-binding-proof', cases, nativeExecutions: 0,
    limitations: ['All values are hand-built fixture declarations, not observed native measurements; V-HIST-01 remains unpassed.',
      'Real B0 receipts lack independent run/configuration/workload/group dedication bindings; labels alone cannot establish them.',
      'Single-use protection is local to one projector instance, not a durable or cross-process replay fence.',
      'Job I/O transfer counters are not disk traffic; sampled workspace bytes are not an exact storage peak.',
      'Integer schema durations round up; unsupported query and other outcome counters remain null.'] };
}
