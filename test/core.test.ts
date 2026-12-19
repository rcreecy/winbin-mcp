import assert from 'node:assert/strict';
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { openCore, toolNames } from '../src/core.js';
import type { SearchResult } from '../src/index.js';
import { packageIdentity } from '../src/package-source.js';
import { HistoricalLedger } from '../src/historical-ledger.js';
import { verifyHistoricalComparisonManifest } from '../src/historical-comparison.js';

async function prepared(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-core-')));
  const core = await openCore(root);
  t.after(async () => { core.index.close(); await rm(root, { recursive: true, force: true }); });
  return { core, root };
}

test('shared-content aliases retain the supported source filename for acquisition', async t => {
  const { core } = await prepared(t);
  // Synthetic observation records exercising the known adapter; no Microsoft bytes are a fixture.
  const observation = {
    sourceId: 'known', recordId: 'known', packageSha256: packageIdentity.sha256,
    updateId: 'update', kb: 'KB5045520', filename: 'compatctrl.dll',
    content: { sha256: '53395103ac4eccd6174c371d8d397233a7fbf1f440cd206807271703bd1f4160',
      machine: 34404, timestamp: 3755329859, sizeOfImage: 188416, format: 'PE32+' as const },
    classification: 'observed' as const,
  };
  core.index.ingest(observation);
  core.index.ingest({ ...observation, sourceId: 'alias1', filename: 'alias.dll' });
  const selected = core.index.resolve().candidate;
  assert.equal(selected.filename, 'alias.dll');
  const result = await core.execute('acquire_artifact', { candidateId: selected.id });
  assert.equal(result.ok, false);
  // Reaching the missing prepared package proves the supported observation selected the adapter.
  if (!result.ok) assert.equal(result.error.code, 'UPSTREAM_UNAVAILABLE');
});

test('supported core tools expose empty local scope and unknown denominator', { timeout: 5000 }, async t => {
  const { core } = await prepared(t);
  assert.deepEqual(toolNames, ['search_artifacts', 'resolve_artifact', 'acquire_artifact', 'get_index_status', 'get_index_coverage', 'historical_compare', 'historical_reconstruction', 'historical_observations']);
  const search = await core.execute('search_artifacts');
  assert.equal(search.ok, true);
  assert.deepEqual(search, { ok: true, result: core.index.search() });
  const status = await core.execute('get_index_status');
  assert.deepEqual(status, { ok: true, result: core.index.status() });
  const coverage = core.index.coverage();
  assert.equal(coverage.denominator, null);
  assert.equal(coverage.observations, 0);
  assert.equal(coverage.packages, 0);
  assert.equal(coverage.contentIdentities, 0);
  assert.equal(coverage.provisionalIdentities, 0);
  assert.ok(coverage.gaps.some(gap => gap.includes('unknown')));
  assert.deepEqual(await core.execute('get_index_coverage'), { ok: true, result: coverage });
  const resolve = await core.execute('resolve_artifact');
  assert.equal(resolve.ok, false);
  if (!resolve.ok) assert.equal(resolve.error.code, 'NO_MATCH');
});

test('populated no-match preserves partial scope and never implies comprehensive coverage', async t => {
  const { core } = await prepared(t);
  const base = { sourceId: 'synthetic', updateId: 'synthetic-update', kb: 'KB-SYNTHETIC', filename: 'present.dll', classification: 'observed' as const };
  core.index.ingest({ ...base, recordId: 'package-a', packageSha256: 'a'.repeat(64), content: { sha256: 'b'.repeat(64), machine: 34404, timestamp: 1, sizeOfImage: 4096, format: 'PE32+' as const } });
  core.index.ingest({ ...base, recordId: 'package-b', packageSha256: 'c'.repeat(64), content: { sha256: 'd'.repeat(64), machine: 34404, timestamp: 2, sizeOfImage: 4096, format: 'PE32+' as const } });

  const search = await core.execute('search_artifacts', { filename: 'absent.dll' });
  assert.equal(search.ok, true);
  if (search.ok) {
    const result = search.result as SearchResult;
    assert.deepEqual(result.candidates, []);
    assert.equal(result.coverage.state, 'processed partial');
    assert.equal(result.coverage.denominator, null);
    assert.equal(result.coverage.packages, 2);
    assert.equal(result.coverage.observations, 2);
    assert.ok(result.coverage.gaps.some(gap => gap.includes('denominator is unknown')));
  }
  const coverage = await core.execute('get_index_coverage');
  assert.deepEqual(coverage, search.ok ? { ok: true, result: (search.result as SearchResult).coverage } : coverage);
  const resolved = await core.execute('resolve_artifact', { filename: 'absent.dll' });
  assert.equal(resolved.ok, false);
  if (!resolved.ok) assert.equal(resolved.error.code, 'NO_MATCH');
});

test('historical comparison projects exact provenance with partial unresolved coverage', { timeout: 30000 }, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-history-core-')));
  const ledger = new HistoricalLedger(join(root, 'historical.sqlite'));
  const packageSha256 = 'a'.repeat(64), artifactSha256 = 'b'.repeat(64), evidenceSha256 = 'c'.repeat(64);
  const attempt = ledger.reserve(packageSha256);
  ledger.commit(attempt, { packageSha256, packageSize: 1024, upstreamPackageId: 'pkg-a', updateId: '00000000-0000-4000-8000-000000000001', upstreamRevision: '1',
    sourceUrl: 'https://catalog.update.microsoft.com/package.cab', sourceEvidenceSha256: evidenceSha256, product: 'Windows 11', branch: '24H2', architecture: 'x64', build: '26100', kb: 'KB1',
    filename: 'compatctrl.dll', artifactSha256, artifactSize: 4096, machine: 34404, timestamp: 1, sizeOfImage: 4096, format: 'PE32+', extractorSha256: 'd'.repeat(64), configurationSha256: 'e'.repeat(64) });
  const secondAttempt = ledger.reserve('f'.repeat(64));
  ledger.commit(secondAttempt, { packageSha256: 'f'.repeat(64), packageSize: 2048, upstreamPackageId: 'pkg-b', updateId: '00000000-0000-4000-8000-000000000002', upstreamRevision: '2',
    sourceUrl: 'https://catalog.update.microsoft.com/package-b.cab', sourceEvidenceSha256: '1'.repeat(64), product: 'Windows 11', branch: '24H2', architecture: 'x64', build: '26100', kb: 'KB2',
    filename: 'compatctrl.dll', artifactSha256: '2'.repeat(64), artifactSize: 4096, machine: 34404, timestamp: 2, sizeOfImage: 4096, format: 'PE32+', extractorSha256: 'd'.repeat(64), configurationSha256: 'e'.repeat(64) });
  ledger.close();
  const core = await openCore(root);
  t.after(async () => { core.close(); await rm(root, { recursive: true, force: true }); });
  const result = await core.execute('historical_compare', { filename: 'compatctrl.dll', product: 'Windows 11', architecture: 'x64', branch: null });
  assert.equal(result.ok, true);
  if (result.ok) {
    const value = result.result as { snapshotId: string; query: { branch: string | null; limit: number }; pairs: Array<{ left: { sourceUrl: string; sourceEvidenceSha256: string; product: string; branch: string; architecture: string }; right: { sourceUrl: string; sourceEvidenceSha256: string }; relationship: string }>; manifest: unknown; coverage: { state: string; packageCount: number; artifactCount: number; observationCount: number; returnedPairCount: number; limitApplied: number; limitations: string[] }; retrievalTime: null };
    assert.match(value.snapshotId, /^historical:[a-f0-9]{64}$/);
    assert.equal(value.query.branch, null);
    assert.equal(value.query.limit, 16);
    assert.equal(value.coverage.packageCount, 2);
    assert.equal(value.coverage.artifactCount, 2);
    assert.equal(value.coverage.observationCount, 2);
    assert.equal(value.coverage.returnedPairCount, 1);
    assert.equal(value.coverage.limitApplied, 16);
    assert.equal(value.coverage.limitations.length, 3);
    assert.equal(value.pairs.length, 1);
    assert.equal(value.coverage.state, 'processed_partial');
    assert.equal(value.retrievalTime, null);
    const manifest = verifyHistoricalComparisonManifest(value.manifest);
    if (manifest.schemaVersion !== 3) assert.fail('Expected a portable comparison receipt.');
    assert.equal(manifest.sourceRevision, null);
    assert.equal(manifest.implementation, 'historical-compare-v1');
    assert.equal(manifest.citation.contextResource, 'winbin://research-context');
    assert.deepEqual(manifest.citation.project, core.citation().project);
    const { name, version, license } = core.citation().software;
    assert.deepEqual(manifest.citation.software, { name, version, license });
    assert.throws(() => verifyHistoricalComparisonManifest({ ...manifest, sourceRevision: 'a'.repeat(40) }));
    const changedCitation = { ...manifest.citation, software: { ...manifest.citation.software, version: 'different' } };
    assert.throws(() => verifyHistoricalComparisonManifest({ ...manifest, citation: changedCitation }), /digest mismatch/);
    assert.deepEqual(verifyHistoricalComparisonManifest(JSON.parse(JSON.stringify(manifest))), manifest);
    assert.equal(manifest.snapshotSha256, value.snapshotId.slice('historical:'.length));
    assert.deepEqual(manifest.pairs, value.pairs);
    assert.equal(value.pairs[0]!.relationship, 'unresolved');
    assert.match(value.pairs[0]!.left.sourceUrl, /^https:\/\/catalog\.update\.microsoft\.com\//);
    assert.equal(value.pairs[0]!.left.sourceEvidenceSha256.length, 64);
    assert.equal(value.pairs[0]!.left.product, 'Windows 11');
    assert.equal(value.pairs[0]!.left.branch, '24H2');
    assert.equal(value.pairs[0]!.left.architecture, 'x64');
  }
});

test('unknown tools and filters are explicit, safe, bounded errors', { timeout: 5000 }, async t => {
  const { core } = await prepared(t);
  for (const [tool, input, expected] of [
    ['unknown', {}, 'UNSUPPORTED'],
    ['search_artifacts', { build: '26100' }, 'UNSUPPORTED'],
    ['resolve_artifact', { fileVersion: '10.0' }, 'UNSUPPORTED'],
    ['get_index_status', { path: 'private' }, 'INVALID_INPUT'],
    ['get_index_coverage', { snapshot: 'anything' }, 'INVALID_INPUT'],
    ['search_artifacts', null, 'INVALID_INPUT'],
    ['search_artifacts', [], 'INVALID_INPUT'],
    ['search_artifacts', { filename: 'x'.repeat(8193) }, 'INVALID_INPUT'],
    ['search_artifacts', { limit: 0 }, 'INVALID_INPUT'],
    ['search_artifacts', { limit: 101 }, 'INVALID_INPUT'],
    ['historical_compare', { filename: 'compatctrl.dll', product: 'Windows 11', architecture: 'x64' }, 'INVALID_INPUT'],
    ['historical_compare', { filename: '', product: 'Windows 11', architecture: 'x64', branch: null }, 'INVALID_INPUT'],
    ['historical_compare', { filename: 'compatctrl.dll', product: 'x'.repeat(513), architecture: 'x64', branch: null }, 'INVALID_INPUT'],
    ['historical_reconstruction', { pairId: 'incomplete' }, 'INVALID_INPUT'],
  ] as const) {
    const result = await core.execute(tool, input);
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.error.code, expected);
      assert.equal(typeof result.error.retryable, 'boolean');
      assert.ok(Buffer.byteLength(JSON.stringify(result)) < 1024);
    }
  }
});

test('acquisition accepts stable selection only, never caller URLs, paths, or shell arguments', { timeout: 5000 }, async t => {
  const { core, root } = await prepared(t);
  const selected = `sha256:${'a'.repeat(64)}`;
  for (const input of [
    {}, { candidateId: '../escape' }, { candidateId: selected, url: 'https://example.com/file.dll' },
    { candidateId: selected, path: 'private' }, { candidateId: selected, shell: 'whoami' },
    { candidateId: selected, snapshot: 1 },
  ]) {
    const result = await core.execute('acquire_artifact', input);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.code, 'INVALID_INPUT');
  }
  const absent = await core.execute('acquire_artifact', { candidateId: selected });
  assert.equal(absent.ok, false);
  if (!absent.ok) assert.equal(absent.error.code, 'NO_MATCH');
  assert.deepEqual(await readdir(root), ['index.sqlite']);
});

test('oversized observation responses fail with RESOURCE_LIMIT instead of serialization overflow', { timeout: 5000 }, async t => {
  const { core } = await prepared(t);
  for (let i = 0; i < 70; i++) {
    core.index.ingest({ sourceId: 'synthetic-source'.padEnd(255, 'x'), recordId: String(i).padEnd(255, 'x'),
      packageSha256: 'a'.repeat(64), updateId: 'synthetic-update'.padEnd(255, 'x'), kb: 'synthetic-kb'.padEnd(255, 'x'),
      filename: 'synthetic.dll', content: { sha256: 'b'.repeat(64), machine: 0x8664, timestamp: 0, sizeOfImage: 4096, format: 'PE32+' },
      classification: 'observed' });
  }
  const result = await core.execute('search_artifacts', { limit: 1 });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.code, 'RESOURCE_LIMIT');
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < 1024);
});
