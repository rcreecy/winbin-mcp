import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HistoricalLedger } from '../src/historical-ledger.js';
import type { HistoricalDependencyRow, HistoricalObservation } from '../src/historical-ledger.js';
import { projectHistoricalReadiness } from '../src/historical-readiness.js';

const sha = (digit: string): string => digit.repeat(64);
const packageId = sha('a');
const edge = (patch: Partial<HistoricalDependencyRow> = {}): HistoricalDependencyRow => ({
  id: sha('1'), fromPackageId: packageId, toPackageId: sha('b'), type: 'metadata', status: 'declared',
  targetPackageSha256: sha('c'), targetSourceEvidenceSha256: sha('d'), architecture: 'x64',
  build: 'synthetic-build', language: null, branch: 'synthetic-branch',
  reason: 'Synthetic source-declared prerequisite.', evidenceSha256: sha('e'), ...patch,
});

test('empty or missing prerequisite evidence cannot become readiness', () => {
  const empty = projectHistoricalReadiness(packageId, []);
  assert.deepEqual(empty.gaps, ['continuity-unqualified', 'dependency-coverage-unproven', 'dependency-evidence-missing']);
  const missing = edge({ status: 'blocked', toPackageId: null, targetPackageSha256: null, targetSourceEvidenceSha256: null });
  assert.deepEqual(projectHistoricalReadiness(packageId, [missing]).dependencies, [{ evidence: missing,
    gaps: ['dependency-blocked', 'target-identity-missing', 'target-not-admitted'] }]);
  const unadmitted = edge({ status: 'unresolved', toPackageId: null });
  assert.deepEqual(projectHistoricalReadiness(packageId, [unadmitted]).dependencies[0]!.gaps,
    ['dependency-unresolved', 'target-not-admitted']);
});

test('declarations and complete corroborated metadata preserve edge kinds without qualifying continuity', () => {
  const declared = edge();
  assert.deepEqual(projectHistoricalReadiness(packageId, [declared]).dependencies[0], { evidence: declared, gaps: ['declaration-only'] });
  const rows = (['metadata', 'installation', 'reconstruction'] as const).map((type, index) =>
    edge({ id: sha(String(index + 1)), type, status: 'corroborated' }));
  const result = projectHistoricalReadiness(packageId, rows);
  assert.deepEqual(result.dependencies.map(value => value.evidence), rows);
  assert.ok(result.dependencies.every(value => value.gaps.length === 0));
  assert.equal(result.dependencyCoverage, 'unproven');
  assert.equal(result.continuity, 'unqualified');
  assert.deepEqual(result.gaps, ['continuity-unqualified', 'dependency-coverage-unproven']);
});

test('contradictory statuses and exact target bindings remain explicit without selecting a winner', () => {
  const declared = edge(), blocked = edge({ id: sha('2'), status: 'blocked', evidenceSha256: sha('f') });
  const result = projectHistoricalReadiness(packageId, [blocked, declared]);
  assert.deepEqual(result.dependencies.map(value => value.evidence), [declared, blocked]);
  assert.ok(result.dependencies.every(value => value.gaps.includes('status-conflict')));
  for (const patch of [{ toPackageId: sha('f') }, { toPackageId: null },
    { targetSourceEvidenceSha256: sha('f') }, { targetPackageSha256: sha('f') }]) {
    const conflict = projectHistoricalReadiness(packageId, [declared, edge({ id: sha('2'), ...patch })]);
    assert.ok(conflict.dependencies.every(value => value.gaps.includes('target-binding-conflict')));
  }
});

test('different dependency kinds, applicability contexts and unknown identities are not conflated', () => {
  for (const patch of [{ type: 'installation' as const }, { architecture: 'x86' }, { branch: 'other' },
    { build: 'other' }, { language: 'en-us' }]) {
    const result = projectHistoricalReadiness(packageId, [edge(), edge({ id: sha('2'), status: 'blocked', ...patch })]);
    assert.ok(result.dependencies.every(value => !value.gaps.includes('status-conflict')));
  }
  const unknown = { toPackageId: null, targetPackageSha256: null, targetSourceEvidenceSha256: null };
  const result = projectHistoricalReadiness(packageId, [edge({ ...unknown }), edge({ id: sha('2'), status: 'unresolved', ...unknown })]);
  assert.ok(result.dependencies.every(value => !value.gaps.includes('status-conflict')));
  assert.ok(result.dependencies[0]!.gaps.includes('target-identity-missing'));
  assert.ok(projectHistoricalReadiness(packageId, [edge({ targetPackageSha256: null, targetSourceEvidenceSha256: null })])
    .dependencies[0]!.gaps.includes('target-binding-conflict'));
});

test('projection is deterministic, defensive, bounded and refuses foreign or malformed rows', () => {
  const first = edge(), second = edge({ id: sha('2'), status: 'blocked' });
  const rows = Object.freeze([Object.freeze(second), Object.freeze(first)]);
  const before = JSON.stringify(rows);
  const result = projectHistoricalReadiness(packageId, rows);
  assert.equal(JSON.stringify(result), JSON.stringify(projectHistoricalReadiness(packageId, [first, second])));
  result.dependencies[0]!.evidence.reason = 'Changed output only.';
  assert.equal(JSON.stringify(rows), before);
  assert.throws(() => projectHistoricalReadiness(sha('f'), rows), /source package/);
  assert.throws(() => projectHistoricalReadiness(packageId, [first, first]), /unique/);
  assert.throws(() => projectHistoricalReadiness(packageId, [edge({ targetSourceEvidenceSha256: null })]), /incomplete/);
  assert.throws(() => projectHistoricalReadiness(packageId, [edge({ evidenceSha256: 'invalid' })]));
  assert.throws(() => projectHistoricalReadiness(packageId, [edge({ reason: 'x'.repeat(513) })]));
  assert.throws(() => projectHistoricalReadiness('invalid', []));
  const full = Array.from({ length: 16 }, (_, index) => edge({ id: index.toString(16).padStart(64, '0') }));
  assert.ok(projectHistoricalReadiness(packageId, full).gaps.includes('dependency-window-at-limit'));
  assert.throws(() => projectHistoricalReadiness(packageId, [...full, edge({ id: sha('f') })]));
});

test('projection consumes actual typed read-only ledger queries without changing database bytes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'winbin-readiness-'));
  t.after(async () => { for (const name of await readdir(root)) await unlink(join(root, name)); await rmdir(root); });
  const path = join(root, 'synthetic.sqlite');
  const input: HistoricalObservation = {
    packageSha256: sha('1'), packageSize: 1000, upstreamPackageId: null, updateId: null, upstreamRevision: null,
    sourceUrl: 'https://example.invalid/synthetic.cab', sourceEvidenceSha256: sha('2'),
    product: 'Synthetic', branch: 'synthetic', architecture: 'x64', build: null, kb: null,
    filename: 'synthetic.dll', artifactSha256: sha('3'), artifactSize: 100, machine: 34404,
    timestamp: 0, sizeOfImage: 4096, format: 'PE32+', extractorSha256: sha('4'), configurationSha256: sha('5'),
  };
  const writer = new HistoricalLedger(path);
  let recorded: HistoricalDependencyRow;
  try {
    writer.commit(writer.reserve(input.packageSha256), input);
    recorded = writer.recordDependencyEdge(input.packageSha256, input.sourceEvidenceSha256, {
      type: 'reconstruction', status: 'blocked', targetPackageSha256: sha('6'), targetSourceEvidenceSha256: sha('7'),
      architecture: 'x64', branch: 'synthetic', build: null, language: null,
      reason: 'Exact synthetic baseline is not admitted.', evidenceSha256: sha('8'),
    });
  } finally { writer.close(); }
  const before = await readFile(path);
  const reader = new HistoricalLedger(path, { readOnly: true });
  try {
    const rows = reader.dependenciesForPackage(input.packageSha256, input.sourceEvidenceSha256);
    assert.deepEqual(projectHistoricalReadiness(recorded.fromPackageId, rows).dependencies,
      [{ evidence: recorded, gaps: ['dependency-blocked', 'target-not-admitted'] }]);
  } finally { reader.close(); }
  assert.deepEqual(await readFile(path), before);
});
