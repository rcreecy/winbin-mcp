import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { WinbinError } from '../src/errors.js';
import { verifyHistoricalBenchmarkRun } from '../src/historical-benchmark-run.js';
import type { collectFixtureBenchmark } from './fixture-benchmark.js';

type Collector = typeof collectFixtureBenchmark;
type Receipt = Awaited<ReturnType<Collector>>;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Independently computed known answers: SHA256(a^bytes), SHA256(raw SHA256(a^(bytes*16))).
// These are declarations, never evidence that a missing item was processed.
const ANSWERS = {
  1024: { inputSha256: '2edc986847e209b4016e141a6dc8716d3207350f416969382d431539bf292e4a', outputSha256: '31808ac26191403c9937ee10b256251c241e34f75ffdc95f2587dc479f3a944e' },
  4096: { inputSha256: 'c93eee2d0db02f10acc7460d9576e122dcf8cd53c4bf8dfcae1b3e74ebcfff5a', outputSha256: 'b08436e754e78d8edd1fbf2a7914d90363ecdf0fd99366b5676d9180989b16ca' },
  13312: { inputSha256: '1ce97d12421443af72db8d6f9a6c9836dc25e593a0edd0af73894f64799f770d', outputSha256: 'bdc2487db2be2f6084a74d3b84156021cdc4242f19ec05ba609c62f9b34599de' },
} as const;
const PROFILES = [
  { name: 'balanced', sizes: [4096, 4096, 4096, 4096], missing: -1 },
  { name: 'skewed', sizes: [1024, 1024, 1024, 13312], missing: -1 },
  { name: 'incomplete', sizes: [1024, 1024, 1024, 13312], missing: 3 },
] as const;

/** Existing #92 validation remains authoritative. Do not fill unavailable native counters with zero. */
function composeHistoricalValidation(sourceRevision: string, name: string, declarations: Array<{ id: string; bytes: number; inputSha256: string }>,
  receipts: Receipt[], fingerprint: string, expectedFingerprint: string, codeSha256: string) {
  const sum = (key: 'workloadWallMs' | 'cpuUserMicros' | 'cpuSystemMicros') =>
    receipts.every(receipt => receipt.metrics[key].status === 'measured') ? receipts.reduce((total, receipt) => total + receipt.metrics[key].value!, 0) : null;
  const wall = sum('workloadWallMs');
  const queryEvidence = { status: 'unsupported' as const, reason: 'No historical query workload is run.' };
  const queryEvidenceSha256 = digest(queryEvidence);
  const configurationSha256 = digest({ name, declarations, iterations: 16 });
  const schemaSha256 = digest({ schema: 'synthetic-profile-projection-v1', nativeCounters: 'unavailable-null' });
  const inputs = [...declarations.map(item => ({ role: item.id, kind: 'synthetic-declared-input', sha256: item.inputSha256,
    bytes: item.bytes, evidenceSha256: digest(item) })),
  { role: 'query-evidence', kind: 'synthetic-query-not-run', sha256: queryEvidenceSha256,
    bytes: Buffer.byteLength(JSON.stringify(queryEvidence)), evidenceSha256: queryEvidenceSha256 }];
  const reportBody = {
    schemaVersion: 1, sourceRevision, codeSha256, configurationSha256, schemaSha256, inputs,
    groups: [{ group: 'identity', status: 'partial', metrics: {
      samples: receipts.length, wallMs: wall === null ? null : Math.ceil(wall), cpuUserMicros: sum('cpuUserMicros'), cpuSystemMicros: sum('cpuSystemMicros'),
      peakCommitBytes: null, transientBytes: receipts.every(r => r.metrics.scratchBytes.value !== null) ? Math.max(...receipts.map(r => r.metrics.scratchBytes.value!)) : null,
      outputBytes: receipts.filter(r => r.replay !== null).length * 32, queryP95Ms: null, cacheHits: null, cacheMisses: null,
      cleanupFailures: receipts.filter(r => r.cleanup.status !== 'complete').length, deferred: declarations.length - receipts.length,
      failed: receipts.filter(r => r.status !== 'complete').length,
    }, failure: 'Native commit and cache counters are unavailable; fixture evidence only.' },
    { group: 'query', status: 'unsupported', metrics: { samples: 0, wallMs: null, cpuUserMicros: null, cpuSystemMicros: null,
      peakCommitBytes: null, transientBytes: null, outputBytes: 0, queryP95Ms: null, cacheHits: null, cacheMisses: null,
      cleanupFailures: 0, deferred: 1, failed: 0 }, failure: queryEvidence.reason }],
    skewFixture: name !== 'balanced', malformedFixture: false,
    limitations: ['Synthetic profile projection only; missing counters remain null; V-HIST-01 is unpassed.'],
  };
  const report = { ...reportBody, reportSha256: digest(reportBody) };
  const body = { schemaVersion: 1, runId: `synthetic-profile-${name}`, report,
    replay: { sourceRevision, codeSha256, configurationSha256, schemaSha256, inputSha256s: inputs.map(input => input.sha256), outputSha256: fingerprint },
    query: { status: 'unsupported', evidenceSha256: queryEvidenceSha256, resultSha256: null } };
  const candidate = { ...body, runSha256: digest(body) };
  const anchors = { replayOutputSha256: expectedFingerprint, queryResultSha256: null };
  try {
    verifyHistoricalBenchmarkRun(candidate, anchors);
    return { status: 'accepted-envelope-only', reason: 'Envelope validation is not historical acceptance.', candidate, anchors };
  } catch (error) {
    // Other failures must remain visible rather than being mislabeled as the known schema gap.
    if (!(error instanceof WinbinError) || error.code !== 'INVALID_INPUT' || error.message !== 'Peak commit bytes is outside its bound.') throw error;
    return { status: 'unsupported', reason: error.message, candidate, anchors };
  }
}

/** Fixed serial cohort experiment using the existing collector, not another worker implementation. */
export async function collectFixtureProfiles(collect: Collector, sourceRevision: string, scratchParent = tmpdir()) {
  if (!/^[a-f0-9]{40}$/.test(sourceRevision)) throw new Error('Invalid fixture source revision.');
  const profileCodeSha256 = createHash('sha256').update(readFileSync(new URL('./fixture-benchmark-profiles.js', import.meta.url))).digest('hex');
  const collectorCodeSha256 = createHash('sha256').update(readFileSync(new URL('./fixture-benchmark.js', import.meta.url))).digest('hex');
  const codeSha256 = digest({ collectorCodeSha256, profileCodeSha256 });
  const profiles = [];
  for (const profile of PROFILES) {
    const declarations = profile.sizes.map((bytes, index) => ({ id: `item-${index + 1}`, bytes, ...ANSWERS[bytes],
      availability: index === profile.missing ? 'unavailable' : 'present' }));
    const items: Array<{ declaration: (typeof declarations)[number]; status: string; reason: string | null;
      replayMatches: boolean | null; attempts: Receipt[] }> = [];
    for (const declaration of declarations) {
      const attempts: Receipt[] = [];
      if (declaration.availability === 'present') {
        // Two fresh attempts per present item; no third attempt or hidden retry.
        for (let attempt = 0; attempt < 2; attempt++) {
          attempts.push(await collect({ inputBytes: declaration.bytes, scratchBytes: declaration.bytes + 32 }, 'complete', scratchParent));
        }
      }
      const verified = declaration.availability === 'unavailable' || attempts.every(receipt => receipt.status === 'complete' &&
        receipt.replay?.inputSha256 === declaration.inputSha256 && receipt.replay.outputSha256 === declaration.outputSha256 &&
        receipt.replay.codeSha256 === collectorCodeSha256 && receipt.configuration.limits.inputBytes === declaration.bytes &&
        receipt.metrics.scratchBytes.value === declaration.bytes + 32 && receipt.cleanup.status === 'complete');
      const replayMatches = attempts.length === 0 ? null : attempts[0]!.replay !== null && JSON.stringify(attempts[0]!.replay) === JSON.stringify(attempts[1]!.replay);
      items.push({ declaration, status: declaration.availability === 'unavailable' ? 'unavailable' : verified && replayMatches ? 'complete' : 'failed',
        reason: declaration.availability === 'unavailable' ? 'Deliberately missing fixture; no worker started and no measured bytes or output claimed.' : null,
        replayMatches, attempts });
    }
    const identity = (attempt: number) => items.map(item => ({ id: item.declaration.id, bytes: item.declaration.bytes, status: item.status,
      inputSha256: item.attempts[attempt]?.replay?.inputSha256 ?? null, outputSha256: item.attempts[attempt]?.replay?.outputSha256 ?? null }));
    const expectedIdentity = declarations.map(item => ({ id: item.id, bytes: item.bytes,
      status: item.availability === 'present' ? 'complete' : 'unavailable',
      inputSha256: item.availability === 'present' ? item.inputSha256 : null, outputSha256: item.availability === 'present' ? item.outputSha256 : null }));
    const fingerprint = digest(identity(0)), replayFingerprint = digest(identity(1)), expectedFingerprint = digest(expectedIdentity);
    const verified = fingerprint === expectedFingerprint && replayFingerprint === expectedFingerprint;
    const receipts = items.flatMap(item => item.attempts.slice(0, 1));
    profiles.push({ name: profile.name, status: !verified ? 'failed' : profile.missing === -1 ? 'complete' : 'partial',
      plannedInputBytes: declarations.reduce((sum, item) => sum + item.bytes, 0),
      completedInputBytesPerAttempt: items.filter(item => item.status === 'complete').reduce((sum, item) => sum + item.declaration.bytes, 0),
      unavailableInputBytes: declarations.filter(item => item.availability === 'unavailable').reduce((sum, item) => sum + item.bytes, 0),
      observedScratchMaxBytes: receipts.every(receipt => receipt.metrics.scratchBytes.value !== null) ? Math.max(...receipts.map(receipt => receipt.metrics.scratchBytes.value!)) : null,
      fingerprint, replayFingerprint, expectedFingerprint, verified, items,
      historicalValidation: composeHistoricalValidation(sourceRevision, profile.name, declarations, receipts, fingerprint, expectedFingerprint, codeSha256) });
  }
  const body = { schemaVersion: 1, kind: 'synthetic-profile-comparison', sourceRevision, collectorCodeSha256, profileCodeSha256,
    status: profiles.every(profile => profile.verified) ? 'verified' : 'failed', profiles,
    bounds: { profiles: 3, declaredItemsPerProfile: 4, workerStarts: 22, concurrency: 1, maxInputBytesPerWorker: 13312,
      maxScratchBytesPerWorker: 13344, maxWorkerExecutionMs: 220000 },
    limitations: ['Synthetic cohort evidence only; V-HIST-01 remains unpassed.',
      'Observed scratch maximum covers serial fixture files; it is not physical I/O or native peak commit.',
      'Incomplete profile statistics cover only three observed items, never an estimate for the missing fourth.',
      'Wall/CPU/RSS values vary by host; no relative performance ordering is asserted.',
      'Schema-1 historical validation cannot represent the unavailable native counters; its refusal is retained.',
      'Worker execution deadlines exclude termination and cleanup overhead; cooperative CPU/RSS limits are unchanged.'] };
  return { ...body, evidenceSha256: digest(body) };
}
