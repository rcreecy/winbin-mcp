import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { mkdtemp, readdir, readFile, realpath, rmdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, toNamespacedPath } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { HistoricalLedger, historicalStructuralPackageId } from '../src/historical-ledger.js';
import type { HistoricalDependencyEdge, HistoricalObservation, HistoricalStructuralContext } from '../src/historical-ledger.js';
import type { HistoricalStructuralResult } from '../src/historical-package.js';

const input: HistoricalObservation = { packageSha256: 'a'.repeat(64), packageSize: 1000, upstreamPackageId: null,
  updateId: '12345678-1234-4234-8234-123456789abc', upstreamRevision: null, sourceUrl: 'https://catalog.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/12345678-1234-4234-8234-123456789abc/public/test.cab',
  sourceEvidenceSha256: 'e'.repeat(64), product: 'Synthetic product', branch: 'test', architecture: 'x64', build: null, kb: null,
  filename: 'synthetic.dll', artifactSha256: 'b'.repeat(64), artifactSize: 100, machine: 34404, timestamp: 0, sizeOfImage: 4096,
  format: 'PE32+', extractorSha256: 'c'.repeat(64), configurationSha256: 'd'.repeat(64) };
async function fixture(t: TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'winbin-historical-'));
  t.after(async () => { for (const name of await readdir(root)) await unlink(join(root, name)); await rmdir(root); });
  return join(root, 'construction.sqlite');
}
test('historical ledger commits identity, extraction and contextual observation in one durable reduction', async t => {
  const path = await fixture(t), ledger = new HistoricalLedger(path);
  const attempt = ledger.reserve(input.packageSha256), id = ledger.commit(attempt, input);
  assert.equal(ledger.find(input.filename, input.branch, input.architecture)[0]!.id, id);
  assert.deepEqual(ledger.summary(), { packages: 1, artifacts: 1, observations: 1, extractions: 1, attempts: 1 });
  ledger.close();
  const reopened = new HistoricalLedger(path);
  try { assert.equal(reopened.hasExtraction(input.artifactSha256, input.extractorSha256, input.configurationSha256), true); }
  finally { reopened.close(); }
});
test('historical reservation survives interruption and requires explicit stopped-worker recovery', async t => {
  const path = await fixture(t), first = new HistoricalLedger(path), attempt = first.reserve(input.packageSha256); first.close();
  const second = new HistoricalLedger(path);
  try {
    assert.throws(() => second.reserve(input.packageSha256), { code: 'RESOURCE_LIMIT' });
    second.interrupt(attempt); assert.throws(() => second.interrupt(attempt), { code: 'SNAPSHOT_UNAVAILABLE' });
    second.commit(second.reserve(input.packageSha256), input);
    assert.equal(second.summary().attempts, 2); assert.equal(second.summary().observations, 1);
  } finally { second.close(); }
});
test('historical ledger refuses unsupported WAL files without changing them and reopens rollback files', async t => {
  const path = await fixture(t), ledger = new HistoricalLedger(path);
  const id = ledger.commit(ledger.reserve(input.packageSha256), input);
  ledger.close();
  const sqlite = new DatabaseSync(path);
  try { assert.equal(sqlite.prepare('PRAGMA journal_mode=WAL').get()?.journal_mode, 'wal'); }
  finally { sqlite.close(); }
  const walBytes = await readFile(path);
  assert.equal(walBytes.readUInt16BE(18), 0x0202);
  for (const readOnly of [true, false]) {
    assert.throws(() => {
      const unexpected = new HistoricalLedger(path, { readOnly });
      unexpected.close();
    }, { code: 'INCOMPATIBLE_SCHEMA' });
    assert.deepEqual(await readFile(path), walBytes);
    assert.deepEqual(await readdir(join(path, '..')), ['construction.sqlite']);
  }
  const recovery = new DatabaseSync(path);
  try { assert.equal(recovery.prepare('PRAGMA journal_mode=DELETE').get()?.journal_mode, 'delete'); }
  finally { recovery.close(); }
  const reopened = new HistoricalLedger(path, { readOnly: true });
  try { assert.equal(reopened.find(input.filename, input.branch, input.architecture)[0]?.id, id); }
  finally { reopened.close(); }
});
test('historical deduplication preserves independent package assertions and build observations', async t => {
  const ledger = new HistoricalLedger(await fixture(t));
  try {
    ledger.commit(ledger.reserve(input.packageSha256), input);
    assert.equal(ledger.canReuse(input), true);
    assert.equal(ledger.canReuse({ ...input, sourceEvidenceSha256: 'f'.repeat(64) }), false);
    assert.equal(ledger.canReuse({ ...input, build: '2' }), false);
    assert.equal(ledger.canReuse({ ...input, extractorSha256: '0'.repeat(64) }), false);
    ledger.commit(ledger.reserve(input.packageSha256), { ...input, build: '2', sourceEvidenceSha256: 'f'.repeat(64) });
    ledger.commit(ledger.reserve(input.packageSha256), input);
    assert.deepEqual(ledger.summary(), { packages: 2, artifacts: 1, observations: 2, extractions: 1, attempts: 3 });
    assert.equal(ledger.find(input.filename, input.branch, input.architecture).length, 2);
    assert.equal(ledger.find(input.filename, 'other-branch', input.architecture).length, 0);
    assert.equal(ledger.hasExtraction(input.artifactSha256, '0'.repeat(64), input.configurationSha256), false);
  } finally { ledger.close(); }
});
test('skewed exact historical query returns a stable bounded sixteen-row window', async t => {
  const ledger = new HistoricalLedger(await fixture(t));
  try {
    for (let index = 0; index < 20; index++) {
      const packageSha256 = index.toString(16).padStart(64, '0');
      const sourceEvidenceSha256 = (100 + index).toString(16).padStart(64, '0');
      ledger.commit(ledger.reserve(packageSha256), { ...input, packageSha256, sourceEvidenceSha256, build: `26100.${index}`, kb: `KB${5000000 + index}` });
    }
    const first = ledger.find(input.filename, input.branch, input.architecture);
    const second = ledger.find(input.filename, input.branch, input.architecture);
    assert.equal(first.length, 16);
    assert.deepEqual(first, second);
    assert.equal(new Set(first.map(row => row.package_id)).size, 16);
    assert.ok(first.every(row => row.filename === input.filename && row.branch === input.branch && row.architecture === input.architecture));
    assert.equal(ledger.find(input.filename, 'other-branch', input.architecture).length, 0);
    const query = { filename: input.filename, product: input.product, architecture: input.architecture, branch: input.branch };
    const page = ledger.readObservations(query);
    assert.equal(page.rows.length, 16);
    assert.equal(page.truncated, true);
    const rest = ledger.readObservations(query, String(page.rows.at(-1)!.observationId));
    assert.equal(rest.rows.length, 4);
    assert.equal(rest.truncated, false);
    assert.equal(rest.scopeSnapshotId, page.scopeSnapshotId);
    assert.equal(new Set([...page.rows, ...rest.rows].map(row => row.observationId)).size, 20);
  } finally { ledger.close(); }
});
test('bounded component comparison preserves package context and leaves continuity unresolved', async t => {
  const ledger = new HistoricalLedger(await fixture(t));
  try {
    ledger.commit(ledger.reserve(input.packageSha256), input);
    const sameContent = { ...input, packageSha256: 'f'.repeat(64), sourceEvidenceSha256: '1'.repeat(64), sourceUrl: `${input.sourceUrl}?revision=2`, build: '2' };
    const changedContent = { ...input, packageSha256: '0'.repeat(64), artifactSha256: '2'.repeat(64), sourceEvidenceSha256: '2'.repeat(64), sourceUrl: `${input.sourceUrl}?revision=3`, build: '3' };
    ledger.commit(ledger.reserve(sameContent.packageSha256), sameContent);
    ledger.commit(ledger.reserve(changedContent.packageSha256), changedContent);
    const pairs = ledger.compareComponent({ filename: input.filename, product: input.product, architecture: input.architecture, branch: input.branch });
    assert.equal(pairs.length, 3);
    assert.deepEqual(new Set(pairs.map(pair => pair.content)), new Set(['same', 'different']));
    for (const pair of pairs) {
      assert.notEqual(pair.left.packageId, pair.right.packageId);
      assert.equal(pair.relationship, 'unresolved');
      assert.match(pair.left.sourceEvidenceSha256, /^[a-f0-9]{64}$/);
      assert.match(pair.right.sourceEvidenceSha256, /^[a-f0-9]{64}$/);
    }
    assert.equal(ledger.compareComponent({ filename: input.filename, product: input.product, architecture: input.architecture, branch: 'other-branch' }).length, 0);
    assert.equal(ledger.compareComponent({ filename: input.filename, product: input.product, architecture: input.architecture, branch: input.branch, limit: 2 }).length, 2);
  } finally { ledger.close(); }
});
test('historical pair candidates require distinct packages in the exact query scope', async t => {
  const ledger = new HistoricalLedger(await fixture(t));
  try {
    const query = { filename: input.filename, product: input.product, architecture: input.architecture, branch: input.branch, limit: 1 };
    for (const member of [input, { ...input, artifactSha256: '1'.repeat(64) }]) {
      ledger.commit(ledger.reserve(input.packageSha256), member);
    }
    assert.deepEqual(ledger.compareComponent(query), []);
    const outsideBranch = { ...input, packageSha256: 'f'.repeat(64), branch: 'different' };
    ledger.commit(ledger.reserve(outsideBranch.packageSha256), outsideBranch);
    assert.deepEqual(ledger.compareComponent(query), []);
    const [pair] = ledger.compareComponent({ ...query, branch: null });
    assert.ok(pair);
    assert.deepEqual([pair.left.packageSha256, pair.right.packageSha256].sort(), [input.packageSha256, outsideBranch.packageSha256]);
    assert.equal(pair.relationship, 'unresolved');
  } finally { ledger.close(); }
});

test('historical comparison orders joinable pairs despite early greatest-package and dangling aliases', async t => {
  const path = await fixture(t);
  const ledger = new HistoricalLedger(path);
  try {
    const second = { ...input, packageSha256: 'f'.repeat(64), sourceEvidenceSha256: '1'.repeat(64) };
    ledger.commit(ledger.reserve(input.packageSha256), input);
    ledger.commit(ledger.reserve(second.packageSha256), second);
  } finally { ledger.close(); }
  const sqlite = new DatabaseSync(path, { enableForeignKeyConstraints: false });
  const danglingId = '0'.repeat(64);
  const firstId = '0'.repeat(63) + '1';
  try {
    sqlite.prepare(`INSERT INTO observations
      SELECT ?,package_id,artifact_sha256,filename,product,branch,architecture,build,kb,association
      FROM observations WHERE package_id=(SELECT max(package_id) FROM observations)`).run(firstId);
    sqlite.prepare(`INSERT INTO observations
      SELECT ?,package_id,?,filename,product,branch,architecture,build,kb,association
      FROM observations WHERE package_id=(SELECT min(package_id) FROM observations)`).run(danglingId, '9'.repeat(64));
  } finally { sqlite.close(); }
  const reader = new HistoricalLedger(path, { readOnly: true });
  try {
    const scope = { filename: input.filename, product: input.product, architecture: input.architecture, limit: 1 };
    const exact = reader.compareComponent({ ...scope, branch: input.branch });
    assert.equal(exact.length, 1);
    assert.deepEqual(reader.compareComponent({ ...scope, branch: null }), exact);
    const [pair] = exact;
    assert.equal(pair!.right.observationId, firstId);
    assert.ok(pair!.left.packageId < pair!.right.packageId);
  } finally { reader.close(); }
});

test('historical reduction rejects conflicting content fields atomically and retains reservation', async t => {
  const ledger = new HistoricalLedger(await fixture(t));
  try {
    ledger.commit(ledger.reserve(input.packageSha256), input);
    const attempt = ledger.reserve(input.packageSha256);
    assert.throws(() => ledger.commit(attempt, { ...input, timestamp: 1, sourceEvidenceSha256: 'f'.repeat(64) }), { code: 'INTEGRITY_FAILURE' });
    assert.equal(ledger.summary().packages, 1); assert.equal(ledger.summary().observations, 1);
    assert.throws(() => ledger.reserve(input.packageSha256), { code: 'RESOURCE_LIMIT' }); ledger.interrupt(attempt);
  } finally { ledger.close(); }
});
test('historical reduction rejects mismatched input, foreign and completed attempts', async t => {
  const ledger = new HistoricalLedger(await fixture(t));
  try {
    const attempt = ledger.reserve('0'.repeat(64));
    assert.throws(() => ledger.commit(attempt, input), { code: 'SNAPSHOT_UNAVAILABLE' }); ledger.interrupt(attempt);
    const valid = ledger.reserve(input.packageSha256); ledger.commit(valid, input);
    assert.throws(() => ledger.commit(valid, input), { code: 'SNAPSHOT_UNAVAILABLE' });
  } finally { ledger.close(); }
});
test('historical store rejects unrelated SQLite and malformed bounded construction state', async t => {
  const path = await fixture(t); await writeFile(path, 'not SQLite'); assert.throws(() => new HistoricalLedger(path));
});

test('structural batch reduction preserves member outcomes, sections and reuse identity in one transaction', async t => {
  const path = await fixture(t), ledger = new HistoricalLedger(path);
  const context: HistoricalStructuralContext = { packageSha256: input.packageSha256, packageSize: input.packageSize, upstreamPackageId: input.upstreamPackageId,
    updateId: input.updateId, upstreamRevision: input.upstreamRevision, sourceUrl: input.sourceUrl, sourceEvidenceSha256: input.sourceEvidenceSha256,
    product: input.product, branch: input.branch, architecture: input.architecture, build: input.build, kb: input.kb,
    container: { outerSha256: '1'.repeat(64), outerSize: 2000, outerSourceUrl: 'https://catalog.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/12345678-1234-4234-8234-123456789abc/public/test.msu', outerEvidenceSha256: '2'.repeat(64), memberName: 'test.cab', memberBytes: input.packageSize, memberSha256: input.packageSha256 },
    extractorSha256: input.extractorSha256, configurationSha256: input.configurationSha256 };
  const extractionKey = createHash('sha256').update(JSON.stringify({ profile: 'cab-structural-v2', inputSha256: input.packageSha256, configurationSha256: input.configurationSha256 })).digest('hex');
  const result = { schemaVersion: 1, profile: { id: 'cab-structural-v2', version: 1, configurationSha256: input.configurationSha256 }, extractionKey,
    input: { descriptor: { schemaVersion: 1, packageId: input.upstreamPackageId, updateId: input.updateId, revision: input.upstreamRevision, sourceUrl: input.sourceUrl, sha256: input.packageSha256, size: input.packageSize }, actualSha256: input.packageSha256, size: input.packageSize, checks: { rawSha256: 'verified', rawSize: 'verified' } },
    envelope: { format: 'CAB', bodyBytes: input.packageSize, unresolvedTrailerBytes: 0 }, inventory: { files: 2, folders: 1, declaredExpandedBytes: 200, eligibleMembers: 2, unsupportedMembers: 1, malformedMembers: 0, uniqueContent: 2, coverage: 'partial' },
    members: [{ filename: 'synthetic.dll', inventoryName: 'synthetic.dll', folder: 0, declaredBytes: 100, rawSha256: input.artifactSha256, rawBytes: 100, status: 'observed-pe', duplicateOf: null, outcome: null,
      pe: { schemaVersion: 1, profile: 'pe-structure-v2', base: { sha256: input.artifactSha256, machine: input.machine, timestamp: input.timestamp, sizeOfImage: input.sizeOfImage, format: input.format },
        sections: [{ ordinal: 0, name: '.text', virtualSize: 16, virtualAddress: 0, rawSize: 16, rawOffset: 0, characteristics: 0x60000020, rawSha256: 'f'.repeat(64) }],
        imports: { status: 'observed', entries: [{ library: 'KERNEL32.dll', name: 'CreateFileA', hint: 1, ordinal: null }], outcome: null },
        delayImports: { status: 'absent', entries: [], outcome: null }, exports: { status: 'observed', entries: [{ name: 'Named', ordinal: 1, rva: 0x1000, forwarder: null }, { name: 'Alias', ordinal: 1, rva: 0x1000, forwarder: null }], outcome: null },
        fieldGroups: { sections: 'observed', imports: 'observed', delayImports: 'absent', exports: 'observed', debug: 'deferred', version: 'deferred', loadConfiguration: 'deferred', signing: 'deferred', instrumentation: 'deferred' } } },
      { filename: 'metadata.dll', inventoryName: 'metadata.dll', folder: 0, declaredBytes: 100, rawSha256: 'a'.repeat(64), rawBytes: 100, status: 'unsupported-format', duplicateOf: null, pe: null, outcome: 'not-a-PE-image' }],
    metrics: { validation: { wallMs: 0, cpuUserMicros: 0, cpuSystemMicros: 0 }, inventory: { wallMs: 0, cpuUserMicros: 0, cpuSystemMicros: 0 }, extraction: { wallMs: 0, cpuUserMicros: 0, cpuSystemMicros: 0 }, structure: { wallMs: 0, cpuUserMicros: 0, cpuSystemMicros: 0 } }, limitations: ['sections_only_profile'] } as unknown as HistoricalStructuralResult;
  try {
    const observed = ledger.commitStructural(ledger.reserve(input.packageSha256), context, result);
    assert.equal(observed, 1); assert.deepEqual(ledger.summary(), { packages: 1, artifacts: 1, observations: 1, extractions: 0, attempts: 1 });
    assert.deepEqual(ledger.structuralSummary(), { structural_members: 2, structural_sections: 1, structural_imports: 1, structural_delay_imports: 0, structural_exports: 2, structural_debug: 0, structural_versions: 0, structural_load_configuration: 0, structural_certificates: 0, structural_similarity: 0, structural_checksums: 0, structural_extractions: 2 });
    assert.equal(ledger.hasStructuralExtraction(context), true);
    assert.deepEqual(ledger.reusableStructuralOutcomes(context), {
      observedMembers: 1, unsupportedMembers: 1, malformedMembers: 0, coverage: 'partial',
    });
    assert.equal(ledger.reusableStructuralOutcomes({ ...context, extractorSha256: '3'.repeat(64) }), null);
    assert.equal(ledger.reusableStructuralOutcomes({ ...context, configurationSha256: '4'.repeat(64) }), null);
    assert.equal(ledger.hasStructuralExtraction({ ...context, container: { ...context.container!, outerSha256: '3'.repeat(64) } }), false);
    const wrongDescriptor = structuredClone(result) as HistoricalStructuralResult;
    if (wrongDescriptor.input.descriptor.sourceUrl !== input.sourceUrl) throw new Error('descriptor fixture source changed');
    wrongDescriptor.input.descriptor.sourceUrl = `${input.sourceUrl.slice(0, -8)}other.cab`;
    const descriptorAttempt = ledger.reserve(input.packageSha256);
    assert.throws(() => ledger.commitStructural(descriptorAttempt, context, wrongDescriptor), { code: 'SNAPSHOT_UNAVAILABLE' });
    assert.deepEqual(ledger.summary(), { packages: 1, artifacts: 1, observations: 1, extractions: 0, attempts: 2 });
    ledger.interrupt(descriptorAttempt);
    const wrongConfiguration = structuredClone(result) as HistoricalStructuralResult;
    wrongConfiguration.profile.configurationSha256 = '1'.repeat(64);
    wrongConfiguration.extractionKey = createHash('sha256').update(JSON.stringify({ profile: wrongConfiguration.profile.id,
      inputSha256: input.packageSha256, configurationSha256: wrongConfiguration.profile.configurationSha256 })).digest('hex');
    const configurationAttempt = ledger.reserve(input.packageSha256);
    assert.throws(() => ledger.commitStructural(configurationAttempt, context, wrongConfiguration), { code: 'INTEGRITY_FAILURE' });
    assert.deepEqual(ledger.summary(), { packages: 1, artifacts: 1, observations: 1, extractions: 0, attempts: 3 });
    ledger.interrupt(configurationAttempt);
    assert.equal(ledger.hasStructuralExtraction({ ...context, sourceEvidenceSha256: 'f'.repeat(64) }), false);
    for (const changed of [
      { product: 'Other product' }, { branch: 'other-branch' }, { architecture: 'arm64' }, { build: '2' }, { kb: 'KB9999999' },
    ]) assert.equal(ledger.reusableStructuralOutcomes({ ...context, ...changed }), null);
    const conflicting = { ...result, members: [{ ...result.members[0]!, pe: { ...result.members[0]!.pe!, sections: [{ ...result.members[0]!.pe!.sections[0]!, rawSha256: 'a'.repeat(64) }] } }, result.members[1]!] };
    const retry = ledger.reserve(input.packageSha256);
    assert.throws(() => ledger.commitStructural(retry, context, conflicting), { code: 'INTEGRITY_FAILURE' });
    ledger.interrupt(retry);
  } finally { ledger.close(); }

  const capped = new HistoricalLedger(await fixture(t));
  try {
    for (let index = 0; index < 127; index++) {
      const candidate = { ...input, filename: `cap-${index}.dll` };
      capped.commit(capped.reserve(candidate.packageSha256), candidate);
    }
    const first = result.members[0]!;
    const batch: HistoricalStructuralResult = {
      ...result,
      inventory: { ...result.inventory, files: 3, eligibleMembers: 3, declaredExpandedBytes: 300 },
      members: [...result.members, { ...first, filename: 'capacity-copy.dll', inventoryName: 'capacity-copy.dll', duplicateOf: first.inventoryName }],
    };
    const attempt = capped.reserve(input.packageSha256);
    const summary = capped.summary();
    const structural = capped.structuralSummary();
    assert.throws(() => capped.commitStructural(attempt, context, batch), { code: 'RESOURCE_LIMIT' });
    assert.deepEqual(capped.summary(), summary);
    assert.deepEqual(capped.structuralSummary(), structural);
    assert.equal(capped.reusableStructuralOutcomes(context), null);
  } finally { capped.close(); }
});

test('historical ledger migrates and persists nested container columns without changing the v1 reduction shape', async t => {
  const path = await fixture(t), ledger = new HistoricalLedger(path);
  ledger.close();
  const db = new DatabaseSync(path);
  try {
    assert.equal((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 8);
    const columns = (db.prepare('PRAGMA table_info(packages)').all() as Array<{ name: string }>).map(row => row.name);
    assert.deepEqual(columns.slice(-5), ['container_sha256', 'container_size', 'container_source_url', 'container_evidence_sha256', 'container_member']);
    assert.deepEqual((db.prepare('PRAGMA table_info(container_closures)').all() as Array<{ name: string }>).map(row => row.name).slice(0, 5), ['id', 'package_id', 'outer_sha256', 'outer_size', 'outer_evidence_sha256']);
  } finally { db.close(); }
});

test('a current historical ledger can reopen for writing without rewriting database bytes', async t => {
  const path = await fixture(t);
  new HistoricalLedger(path).close();
  const before = createHash('sha256').update(await readFile(path)).digest('hex');
  new HistoricalLedger(path).close();
  assert.equal(createHash('sha256').update(await readFile(path)).digest('hex'), before);
});

test('dependency graph preserves edge semantics and unresolved target identity', async t => {
  const path = await fixture(t), seed = new HistoricalLedger(path); seed.close();
  const db = new DatabaseSync(path);
  db.prepare('INSERT INTO packages VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('p'.repeat(64), input.packageSha256, input.packageSize, null, null, null, input.sourceUrl, input.sourceEvidenceSha256, null, null, null, null, null);
  db.prepare('INSERT INTO packages VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('q'.repeat(64), 'f'.repeat(64), input.packageSize, null, null, null, `${input.sourceUrl}2`, '1'.repeat(64), null, null, null, null, null);
  db.close();
  const ledger = new HistoricalLedger(path);
  try {
    const declared = ledger.recordDependencyEdge(input.packageSha256, input.sourceEvidenceSha256, { type: 'metadata', status: 'declared', targetPackageSha256: 'f'.repeat(64), targetSourceEvidenceSha256: '1'.repeat(64), architecture: 'x64', build: '26100', language: 'en-us', branch: '24H2', reason: 'Source-declared prerequisite.', evidenceSha256: '2'.repeat(64) });
    assert.equal(declared.toPackageId, 'q'.repeat(64));
    const incomplete = { ...declared, targetPackageSha256: null, targetSourceEvidenceSha256: null };
    for (const status of ['declared', 'corroborated'] as const) {
      assert.throws(() => ledger.recordDependencyEdge(input.packageSha256, input.sourceEvidenceSha256, { ...incomplete, status }), { code: 'INVALID_INPUT' });
    }
    const blocked = ledger.recordDependencyEdge(input.packageSha256, input.sourceEvidenceSha256, { type: 'reconstruction', status: 'blocked', targetPackageSha256: 'e'.repeat(64), targetSourceEvidenceSha256: '3'.repeat(64), architecture: 'x64', build: '26100', language: null, branch: '24H2', reason: 'Exact baseline bytes are not admitted.', evidenceSha256: '4'.repeat(64) });
    assert.equal(blocked.toPackageId, null);
    assert.deepEqual(ledger.dependenciesForPackage(input.packageSha256, input.sourceEvidenceSha256).map(edge => [edge.type, edge.status, edge.toPackageId]), [['metadata', 'declared', 'q'.repeat(64)], ['reconstruction', 'blocked', null]]);
    assert.throws(() => ledger.recordDependencyEdge(input.packageSha256, input.sourceEvidenceSha256, { type: 'installation', status: 'corroborated', targetPackageSha256: 'e'.repeat(64), targetSourceEvidenceSha256: '3'.repeat(64), architecture: null, build: null, language: null, branch: null, reason: 'Not admitted.', evidenceSha256: '5'.repeat(64) }), { code: 'SNAPSHOT_UNAVAILABLE' });
    const authored = new DatabaseSync(path);
    try {
      const add = authored.prepare('INSERT INTO historical_dependencies VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)');
      for (let index = 1; index <= 16; index++) {
        add.run(index.toString(16).padStart(64, '0'), declared.fromPackageId, null, 'installation', 'unresolved',
          null, null, null, null, null, null, 'Unrelated authored prerequisite.', '6'.repeat(64));
      }
    } finally { authored.close(); }
    assert(!ledger.dependenciesForPackage(input.packageSha256, input.sourceEvidenceSha256).some(edge => edge.id === declared.id));
    const read = (match: typeof declared) => ledger.readExactDependency(input.packageSha256, input.sourceEvidenceSha256, match);
    assert.deepEqual(read(declared), declared);
    assert.equal(read({ ...declared, build: '26101' }), null);
    assert.equal(read({ ...declared, language: null }), null);
    const neutral = ledger.recordDependencyEdge(input.packageSha256, input.sourceEvidenceSha256, {
      ...declared, language: null,
    });
    assert.deepEqual(read(neutral), neutral);
    assert.deepEqual(read(declared), declared);
    assert.equal(read({ ...declared, language: 'fr-fr' }), null);
    ledger.recordDependencyEdge(input.packageSha256, input.sourceEvidenceSha256, { ...declared, evidenceSha256: '7'.repeat(64) });
    const before = await readFile(path);
    assert.throws(() => read(declared), { code: 'INTEGRITY_FAILURE' });
    assert.deepEqual(await readFile(path), before);

  } finally { ledger.close(); }
});

test('exact dependency readback respects the source package ID and verifies a bound target', async t => {
  const path = await fixture(t);
  const ledger = new HistoricalLedger(path);
  const target = { ...input, packageSha256: 'f'.repeat(64), sourceEvidenceSha256: '1'.repeat(64) };
  ledger.commit(ledger.reserve(input.packageSha256), input);
  ledger.commit(ledger.reserve(target.packageSha256), target);
  const edge = ledger.recordDependencyEdge(input.packageSha256, input.sourceEvidenceSha256, {
    type: 'metadata', status: 'corroborated', targetPackageSha256: target.packageSha256,
    targetSourceEvidenceSha256: target.sourceEvidenceSha256, architecture: 'x64', build: '26100.2000',
    language: null, branch: '24H2', reason: 'Observed member in exact outer container.', evidenceSha256: '2'.repeat(64),
  });
  ledger.close();

  const edit = (sql: string, ...args: string[]) => {
    const db = new DatabaseSync(path);
    try { db.prepare(sql).run(...args); } finally { db.close(); }
  };
  const read = () => {
    const reader = new HistoricalLedger(path, { readOnly: true });
    try { return reader.readExactDependency(input.packageSha256, input.sourceEvidenceSha256, edge); }
    finally { reader.close(); }
  };

  edit('UPDATE packages SET evidence_sha256=? WHERE id=?', '3'.repeat(64), edge.toPackageId!);
  const drifted = await readFile(path);
  assert.throws(read, { code: 'INTEGRITY_FAILURE' });
  assert.deepEqual(await readFile(path), drifted);
  edit('UPDATE packages SET evidence_sha256=? WHERE id=?', target.sourceEvidenceSha256, edge.toPackageId!);

  edit(`INSERT INTO packages SELECT ?,sha256,size,upstream_id,update_id,revision,?,evidence_sha256,
    container_sha256,container_size,container_source_url,container_evidence_sha256,container_member FROM packages WHERE id=?`,
  '4'.repeat(64), input.sourceUrl + '.alias', edge.fromPackageId);
  const withAlias = await readFile(path);
  assert.deepEqual(read(), edge);
  assert.deepEqual(await readFile(path), withAlias);

  const damaged = new DatabaseSync(path);
  try {
    damaged.exec('PRAGMA foreign_keys=OFF;');
    damaged.prepare('DELETE FROM packages WHERE id=?').run(edge.toPackageId);
  } finally { damaged.close(); }
  const dangling = await readFile(path);
  assert.throws(read, { code: 'INTEGRITY_FAILURE' });
  assert.deepEqual(await readFile(path), dangling);
});

test('dependency replay ignores field order and preserves an existing legacy ID', async t => {
  const path = await fixture(t);
  const ledger = new HistoricalLedger(path);
  const legacy: HistoricalDependencyEdge = {
    evidenceSha256: '4'.repeat(64), reason: 'Transform index is unbound.', branch: 'test', language: null,
    build: null, architecture: 'x64', targetSourceEvidenceSha256: null, targetPackageSha256: null,
    status: 'blocked', type: 'reconstruction',
  };
  const reordered: HistoricalDependencyEdge = {
    type: legacy.type, status: legacy.status, targetPackageSha256: null, targetSourceEvidenceSha256: null,
    architecture: 'x64', build: null, language: null, branch: 'test', reason: legacy.reason, evidenceSha256: legacy.evidenceSha256,
  };
  const record = (store: HistoricalLedger, edge: HistoricalDependencyEdge) =>
    store.recordDependencyEdge(input.packageSha256, input.sourceEvidenceSha256, edge);
  let packageId: string;
  try {
    ledger.commit(ledger.reserve(input.packageSha256), input);
    const fresh = record(ledger, { ...legacy, reason: 'Separate evidence.' });
    assert.deepEqual(record(ledger, { ...reordered, reason: 'Separate evidence.' }), fresh);
    packageId = fresh.fromPackageId;
  } finally { ledger.close(); }

  // Older writers hashed the caller's serialization, so an existing row may have either ID.
  const legacyId = createHash('sha256').update(JSON.stringify([packageId, legacy])).digest('hex');
  const canonicalId = createHash('sha256').update(JSON.stringify([packageId, reordered])).digest('hex');
  assert.notEqual(legacyId, canonicalId);
  const seedLegacyEdge = (id: string) => {
    const db = new DatabaseSync(path);
    try {
      db.prepare('INSERT INTO historical_dependencies VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
        id, packageId, null, legacy.type, legacy.status, null, null, legacy.architecture, legacy.build,
        legacy.language, legacy.branch, legacy.reason, legacy.evidenceSha256);
    } finally { db.close(); }
  };
  seedLegacyEdge(legacyId);
  const before = await readFile(path);
  const reopened = new HistoricalLedger(path);
  try {
    assert.equal(record(reopened, reordered).id, legacyId);
    assert.equal(reopened.dependenciesForPackage(input.packageSha256, input.sourceEvidenceSha256).length, 2);
  } finally { reopened.close(); }
  assert.deepEqual(await readFile(path), before);

  seedLegacyEdge(canonicalId);
  const ambiguous = new HistoricalLedger(path);
  try {
    assert.throws(() => record(ambiguous, legacy), { code: 'INTEGRITY_FAILURE' });
    assert.equal(ambiguous.dependenciesForPackage(input.packageSha256, input.sourceEvidenceSha256).length, 3);
  } finally { ambiguous.close(); }
});

test('reconstructed component continuity is atomic, separate, and byte-stable on replay', async t => {
  const path = await fixture(t);
  new HistoricalLedger(path).close();
  const db = new DatabaseSync(path);
  db.exec('DROP TABLE historical_catalog_associations; DROP TABLE historical_assembly_manifest_members; DROP TABLE historical_assembly_manifest_work; DROP TABLE historical_reconstruction_pairs; PRAGMA user_version=5;');
  const endpoints = ['1', '2'].map((digit, index) => {
    const sha256 = digit.repeat(64);
    const outerEvidenceSha256 = String(index + 3).repeat(64);
    const cabinetSha256 = String(index + 5).repeat(64);
    const outerSize = 533_000_000 + index;
    db.prepare('INSERT INTO packages VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(cabinetSha256, cabinetSha256, 1000,
      null, null, null, input.sourceUrl, input.sourceEvidenceSha256, sha256, outerSize, input.sourceUrl,
      outerEvidenceSha256, 'test.cab');
    return { sha256, outerEvidenceSha256, outerSize, cabinetSha256 };
  });
  db.close();
  const old = new HistoricalLedger(path, { readOnly: true });
  assert.equal(old.summary().packages, 2);
  old.close();
  const ledger = new HistoricalLedger(path);
  const closures = endpoints.map(endpoint => ledger.commitContainerClosure(endpoint.cabinetSha256, {
    schemaVersion: 1, outerSha256: endpoint.sha256, outerSize: endpoint.outerSize,
    outerEvidenceSha256: endpoint.outerEvidenceSha256, members: [
      { name: 'test.cab', bytes: 1000, disposition: 'extracted', sha256: endpoint.cabinetSha256, reason: null },
    ],
  }, { adapterId: 'inert', profileVersion: '1', parserResult: 'inventory-only', reuseState: 'fresh', reacquisitionRequired: false }));
  const pair = {
    profile: 'pa31-reverse-forward-v1',
    component: 'Microsoft-Windows-Test',
    filename: 'inert.dll',
    architecture: 'amd64',
    language: 'neutral',
    publicKeyToken: '31bf3856ad364e35',
    baseline: { closureId: closures[0]!.closureId, outerSha256: endpoints[0]!.sha256, version: '10.0.26100.1', bytes: 1000,
      digest: '7'.repeat(64), expectedDigest: '7'.repeat(64), manifestReceiptSha256: 'a'.repeat(64) },
    descendant: { closureId: closures[1]!.closureId, outerSha256: endpoints[1]!.sha256, version: '10.0.26100.2', bytes: 1100,
      digest: '8'.repeat(64), expectedDigest: '8'.repeat(64), manifestReceiptSha256: 'b'.repeat(64) },
    reconstructionReceiptSha256: 'c'.repeat(64),
    configurationSha256: 'd'.repeat(64),
    implementationSha256: 'e'.repeat(64),
  };
  const before = await readFile(path);
  assert.throws(() => ledger.commitReconstructionPair({ ...pair, descendant: { ...pair.descendant, expectedDigest: '9'.repeat(64) } }), { code: 'INTEGRITY_FAILURE' });
  assert.throws(() => ledger.commitReconstructionPair({ ...pair, descendant: { ...pair.descendant, closureId: '9'.repeat(64) } }), { code: 'SNAPSHOT_UNAVAILABLE' });
  assert.deepEqual(await readFile(path), before);
  const preflight = new HistoricalLedger(path, { readOnly: true });
  try {
    const mismatchedClosures = { ...pair, baseline: { ...pair.baseline, closureId: pair.descendant.closureId },
      descendant: { ...pair.descendant, closureId: pair.baseline.closureId } };
    assert.throws(() => preflight.checkReconstructionPairAdmission(mismatchedClosures),
      { code: 'SNAPSHOT_UNAVAILABLE' });
    preflight.checkReconstructionPairAdmission(pair);
    assert.deepEqual(await readFile(path), before);
  } finally { preflight.close(); }
  const id = ledger.commitReconstructionPair(pair);
  assert.deepEqual(ledger.summary(), { packages: 2, artifacts: 0, observations: 0, extractions: 0, attempts: 0 });
  ledger.close();

  const committed = await readFile(path);
  const reopened = new HistoricalLedger(path);
  try {
    assert.deepEqual(reopened.reconstructionPair(id), pair);
    assert.equal(reopened.commitReconstructionPair(pair), id);
    assert.throws(() => reopened.checkReconstructionPairAdmission({ ...pair, implementationSha256: 'f'.repeat(64) }), { code: 'INTEGRITY_FAILURE' });
    assert.throws(() => reopened.commitReconstructionPair({ ...pair, implementationSha256: 'f'.repeat(64) }), { code: 'INTEGRITY_FAILURE' });
  } finally { reopened.close(); }
  assert.deepEqual(await readFile(path), committed);

  const version7 = new DatabaseSync(path);
  version7.exec('DROP TABLE historical_catalog_associations; PRAGMA user_version=7;');
  version7.close();
  const legacy = new HistoricalLedger(path, { readOnly: true });
  try {
    assert.deepEqual(legacy.reconstructionPair(id), pair);
    assert.equal(legacy.readCatalogAssociation(id, '0'.repeat(64)), null);
  } finally { legacy.close(); }
  const migrated = new HistoricalLedger(path);
  const association = {
    schemaVersion: 1, pairId: id, product: 'Windows Server', branch: '24H2', architecture: 'x64',
    sourceRevision: '1'.repeat(40),
    baseline: { updateId: '11111111-1111-4111-8111-111111111111', outerSha256: pair.baseline.outerSha256,
      captureSha256: '3'.repeat(64), manifestSha256: '4'.repeat(64) },
    descendant: { updateId: '22222222-2222-4222-8222-222222222222', outerSha256: pair.descendant.outerSha256,
      captureSha256: '5'.repeat(64), manifestSha256: '6'.repeat(64) },
    detailSha256: '7'.repeat(64), evidenceSha256: '8'.repeat(64),
  };
  let associationId: string;
  try {
    assert.deepEqual(migrated.reconstructionPair(id), pair);
    const unchanged = await readFile(path);
    assert.throws(() => migrated.commitCatalogAssociation({ ...association, pairId: '9'.repeat(64) }), { code: 'SNAPSHOT_UNAVAILABLE' });
    assert.throws(() => migrated.commitCatalogAssociation({ ...association, baseline: association.descendant, descendant: association.baseline }),
      { code: 'SNAPSHOT_UNAVAILABLE' });
    assert.deepEqual(await readFile(path), unchanged);
    associationId = migrated.commitCatalogAssociation(association);
  } finally { migrated.close(); }
  const associated = await readFile(path);
  const again = new HistoricalLedger(path);
  try {
    assert.equal(again.commitCatalogAssociation(association), associationId);
    assert.throws(() => again.commitCatalogAssociation({ ...association, evidenceSha256: '9'.repeat(64) }), { code: 'INTEGRITY_FAILURE' });
    assert.deepEqual(again.readCatalogAssociation(id, associationId), association);
    assert.equal(again.readCatalogAssociation('9'.repeat(64), associationId), null);
    assert.deepEqual(again.reconstructionPair(id), pair);
  } finally { again.close(); }
  assert.deepEqual(await readFile(path), associated);
  const inconsistent = new DatabaseSync(path, { enableForeignKeyConstraints: false });
  try {
    const setEvidence = inconsistent.prepare('UPDATE historical_catalog_associations SET evidence_json=? WHERE id=?');
    for (const malformed of ['{"broken"', '{}']) {
      setEvidence.run(malformed, associationId);
      const before = await readFile(path);
      const reader = new HistoricalLedger(path, { readOnly: true });
      try { assert.throws(() => reader.readCatalogAssociation(id, associationId), { code: 'INTEGRITY_FAILURE' }); }
      finally { reader.close(); }
      assert.deepEqual(await readFile(path), before);
    }
    setEvidence.run(JSON.stringify(association), associationId);
    const setClosure = inconsistent.prepare('UPDATE historical_reconstruction_pairs SET baseline_closure_id=? WHERE id=?');
    setClosure.run('0'.repeat(64), id);
    const before = await readFile(path);
    const reader = new HistoricalLedger(path, { readOnly: true });
    try {
      assert.equal(reader.reconstructionPair('9'.repeat(64)), null);
      assert.throws(() => reader.reconstructionPair(id), { code: 'INTEGRITY_FAILURE' });
    } finally { reader.close(); }
    assert.deepEqual(await readFile(path), before);
    setClosure.run(pair.baseline.closureId, id);
  } finally { inconsistent.close(); }
  const edited = new DatabaseSync(path);
  try {
    edited.prepare('UPDATE historical_reconstruction_pairs SET component=? WHERE id=?').run('Microsoft-Windows-Different', id);
  } finally { edited.close(); }
  const changed = await readFile(path);
  const reader = new HistoricalLedger(path, { readOnly: true });
  try {
    assert.throws(() => reader.reconstructionPair(id), { code: 'INTEGRITY_FAILURE' });
  } finally { reader.close(); }
  const writer = new HistoricalLedger(path);
  try {
    assert.throws(() => writer.commitCatalogAssociation(association), { code: 'INTEGRITY_FAILURE' });
  } finally { writer.close(); }
  assert.deepEqual(await readFile(path), changed);
});

test('container closure is durable, queryable, replay-safe and records profile-change reacquisition', async t => {
  const path = await fixture(t), seed = new HistoricalLedger(path); seed.close();
  const db = new DatabaseSync(path);
  db.prepare('INSERT INTO packages VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('p'.repeat(64), input.packageSha256, input.packageSize, null, null, null, input.sourceUrl, input.sourceEvidenceSha256, '1'.repeat(64), 2000, 'https://catalog.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/12345678-1234-4234-8234-123456789abc/public/test.msu', '2'.repeat(64), 'test.cab');
  db.close();
  const ledger = new HistoricalLedger(path);
  const closure = { schemaVersion: 1 as const, outerSha256: '1'.repeat(64), outerSize: 2000, outerEvidenceSha256: '2'.repeat(64), members: [
    { name: 'test.cab', bytes: 1000, disposition: 'extracted' as const, sha256: input.packageSha256, reason: null },
    { name: 'payload.psf', bytes: 1000, disposition: 'deferred' as const, sha256: null, reason: 'PSF semantics are not implemented.' },
  ] };
  try {
    const first = ledger.commitContainerClosure(input.packageSha256, closure, { adapterId: 'wim-inventory-v1', profileVersion: '1', parserResult: 'inventory-only', reuseState: 'fresh', reacquisitionRequired: false });
    assert.equal(first.completeness, 'incomplete');
    assert.equal(ledger.incompleteContainerClosures().length, 1);
    assert.equal(ledger.containerMembersByProfile('wim-inventory-v1', '1').length, 2);
    assert.equal(ledger.containerMembersNeedingReacquisition().length, 0);
    const replay = ledger.commitContainerClosure(input.packageSha256, closure, { adapterId: 'wim-inventory-v1', profileVersion: '1', parserResult: 'inventory-only', reuseState: 'replayed', reacquisitionRequired: false });
    assert.equal(replay.closureId, first.closureId);
    assert.equal(ledger.commitContainerClosure(input.packageSha256, closure, { adapterId: 'wim-inventory-v1', profileVersion: '1', parserResult: 'inventory-only', reuseState: 'replayed', reacquisitionRequired: false }).closureId, first.closureId);
    const nextProfile = { adapterId: 'wim-inventory-v2', profileVersion: '2', parserResult: 'inventory-only', reuseState: 'fresh', reacquisitionRequired: true } as const;
    const conflicting = { ...closure, members: [{ ...closure.members[0]!, sha256: 'f'.repeat(64) }, closure.members[1]!] };
    assert.throws(() => ledger.commitContainerClosure(input.packageSha256, conflicting, nextProfile), { code: 'INTEGRITY_FAILURE' });
    const beforeSizeConflict = await readFile(path);
    const changedDeferredSize = { ...closure, members: [closure.members[0]!, { ...closure.members[1]!, bytes: 1001 }] };
    assert.throws(() => ledger.commitContainerClosure(input.packageSha256, changedDeferredSize, nextProfile), { code: 'INTEGRITY_FAILURE' });
    const changedExtractedSize = { ...changedDeferredSize, members: [closure.members[0]!, {
      ...changedDeferredSize.members[1]!, disposition: 'extracted' as const, sha256: '4'.repeat(64), reason: null,
    }] };
    assert.throws(() => ledger.commitContainerClosure(input.packageSha256, changedExtractedSize, nextProfile), { code: 'INTEGRITY_FAILURE' });
    assert.deepEqual(await readFile(path), beforeSizeConflict);
    const changedProfile = ledger.commitContainerClosure(input.packageSha256, closure, nextProfile);
    assert.equal(changedProfile.profileVersion, '2');
    const archived = { ...nextProfile, adapterId: 'wim-inventory-v1', profileVersion: '1', reacquisitionRequired: false };
    const currentBytes = await readFile(path);
    const historyReader = new HistoricalLedger(path, { readOnly: true });
    try {
      const history = historyReader.containerMembersByProfile(archived.adapterId, archived.profileVersion);
      assert.deepEqual(history.map(member => [member.name, member.disposition, member.reason, member.reuseState, member.reacquisitionRequired]), [
        ['payload.psf', 'deferred', 'PSF semantics are not implemented.', 'replayed', true],
        ['test.cab', 'extracted', null, 'replayed', true],
      ]);
      assert.deepEqual(historyReader.containerMembersByProfile(archived.adapterId, archived.profileVersion, 1), history.slice(0, 1));
      assert.deepEqual(historyReader.containerMembersByProfile(archived.adapterId, nextProfile.profileVersion), []);
    } finally { historyReader.close(); }
    assert.deepEqual(await readFile(path), currentBytes);
    const reasonConflict = { ...closure, members: [closure.members[0]!, { ...closure.members[1]!, reason: 'Contradictory reason.' }] };
    assert.throws(() => ledger.commitContainerClosure(input.packageSha256, reasonConflict, archived), { code: 'INTEGRITY_FAILURE' });
    assert.throws(() => ledger.commitContainerClosure(input.packageSha256, closure, { ...archived, parserResult: 'changed' }), { code: 'INTEGRITY_FAILURE' });
    assert.deepEqual(await readFile(path), currentBytes);
    assert.equal(ledger.commitContainerClosure(input.packageSha256, closure, archived).closureId, first.closureId);
    assert.deepEqual(ledger.containerMembersByProfile(archived.adapterId, archived.profileVersion)
      .map(member => [member.name, member.reuseState, member.reacquisitionRequired]), [
      ['payload.psf', 'fresh', false],
      ['test.cab', 'fresh', false],
    ]);
    const reactivated = await readFile(path);
    ledger.commitContainerClosure(input.packageSha256, closure, archived);
    assert.deepEqual(await readFile(path), reactivated);
    ledger.commitContainerClosure(input.packageSha256, closure, nextProfile);
    assert.equal(ledger.containerMembersNeedingReacquisition().length, 2);
    assert.throws(() => ledger.commitContainerClosure(input.packageSha256, conflicting, { adapterId: 'wim-inventory-v2', profileVersion: '2', parserResult: 'inventory-only', reuseState: 'fresh', reacquisitionRequired: true }), { code: 'INTEGRITY_FAILURE' });
    assert.throws(() => ledger.commitContainerClosure(input.packageSha256, conflicting, { adapterId: 'wim-inventory-v2', profileVersion: '2', parserResult: 'inventory-only', reuseState: 'replayed', reacquisitionRequired: true }), { code: 'INTEGRITY_FAILURE' });
    assert.equal(ledger.incompleteContainerClosures()[0]?.reuseState, 'fresh');
    ledger.commitContainerClosure(input.packageSha256, closure, {
      adapterId: 'wim-inventory-v3', profileVersion: '3', parserResult: 'inventory-only', reuseState: 'fresh', reacquisitionRequired: false,
    });
    assert.deepEqual(ledger.containerMembersByProfile('wim-inventory-v3', '3').map(row => row.reacquisitionRequired), [false, false]);
    assert.deepEqual(ledger.containerMembersNeedingReacquisition().map(row => row.reacquisitionRequired), [true, true]);
    assert.equal(ledger.containerMembersNeedingReacquisition(1).length, 1);
    const deferred = { ...closure, members: [{
      ...closure.members[0]!, disposition: 'deferred' as const, sha256: null, reason: 'This profile does not extract the member.',
    }, closure.members[1]!] };
    ledger.commitContainerClosure(input.packageSha256, deferred, { ...nextProfile, profileVersion: '4' });
    const restoreProfile = { ...nextProfile, profileVersion: '5' };
    const changedSize = { ...closure, members: [{ ...closure.members[0]!, bytes: 1001 }, closure.members[1]!] };
    const before = await readFile(path);
    assert.throws(() => ledger.commitContainerClosure(input.packageSha256, conflicting, restoreProfile), { code: 'INTEGRITY_FAILURE' });
    assert.throws(() => ledger.commitContainerClosure(input.packageSha256, changedSize, restoreProfile), { code: 'INTEGRITY_FAILURE' });
    assert.deepEqual(await readFile(path), before);
    assert.equal(ledger.commitContainerClosure(input.packageSha256, closure, restoreProfile).closureId, first.closureId);
    assert.equal(ledger.containerMembersByProfile(restoreProfile.adapterId, restoreProfile.profileVersion)
      .find(member => member.name === 'test.cab')?.sha256, input.packageSha256);

    const promotedProfile = { ...nextProfile, profileVersion: '6' };
    const newlyExtracted = { ...closure, members: [closure.members[0]!, { ...closure.members[1]!,
      disposition: 'extracted' as const, sha256: '4'.repeat(64), reason: null }] };
    assert.equal(ledger.commitContainerClosure(input.packageSha256, newlyExtracted, promotedProfile).completeness, 'complete');
    assert.equal(ledger.containerMembersByProfile(promotedProfile.adapterId, promotedProfile.profileVersion)
      .find(member => member.name === 'payload.psf')?.bytes, closure.members[1]!.bytes);

    const alias = new DatabaseSync(path);
    try {
      alias.prepare(`
        INSERT INTO packages SELECT ?,sha256,size,upstream_id,update_id,revision,source_url,?,container_sha256,
          container_size,container_source_url,container_evidence_sha256,container_member FROM packages WHERE id=?
      `).run('q'.repeat(64), '5'.repeat(64), first.packageId);
    } finally { alias.close(); }
    const ambiguousBytes = await readFile(path);
    const reader = new HistoricalLedger(path, { readOnly: true });
    try {
      assert.throws(() => reader.checkContainerClosurePackage(input.packageSha256, closure), { code: 'INTEGRITY_FAILURE' });
    } finally { reader.close(); }
    assert.throws(() => ledger.commitContainerClosure(input.packageSha256, closure, restoreProfile), { code: 'INTEGRITY_FAILURE' });
    assert.deepEqual(await readFile(path), ambiguousBytes);
  } finally { ledger.close(); }
});

test('closure archives distinct profile tuples and reuses their legacy rows', async t => {
  const path = await fixture(t);
  new HistoricalLedger(path).close();
  const db = new DatabaseSync(path);
  const outer = '1'.repeat(64), evidence = '2'.repeat(64);
  db.prepare('INSERT INTO packages VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('p'.repeat(64),
    input.packageSha256, input.packageSize, null, null, null, input.sourceUrl, input.sourceEvidenceSha256,
    outer, 2000, input.sourceUrl, evidence, 'test.cab');
  const closure = { schemaVersion: 1 as const, outerSha256: outer, outerSize: 2000, outerEvidenceSha256: evidence,
    members: [{ name: 'payload.psf', bytes: 1000, disposition: 'deferred' as const, sha256: null, reason: 'Deferred.' }] };
  const otherClosure = { ...closure, members: [{ ...closure.members[0]!, reason: 'Deferred by the second profile.' }] };
  const first = { adapterId: 'wim@inventory', profileVersion: '1', parserResult: 'inventory-only',
    reuseState: 'fresh' as const, reacquisitionRequired: false };
  const second = { ...first, adapterId: 'wim', profileVersion: 'inventory@1' };
  const third = { ...first, adapterId: 'wim-inventory', profileVersion: '3' };
  const ledger = new HistoricalLedger(path);
  try {
    ledger.commitContainerClosure(input.packageSha256, closure, first);
    ledger.commitContainerClosure(input.packageSha256, otherClosure, second);
    db.prepare('UPDATE container_member_profiles SET profile_key=? WHERE adapter_id=? AND profile_version=?')
      .run('wim@inventory@1', first.adapterId, first.profileVersion);
    ledger.commitContainerClosure(input.packageSha256, closure, third);
    const archived = () => db.prepare('SELECT adapter_id,profile_version,reason FROM container_member_profiles ORDER BY adapter_id').all()
      .map(row => [row.adapter_id, row.profile_version, row.reason]);
    assert.deepEqual(archived(), [
      [second.adapterId, second.profileVersion, otherClosure.members[0]!.reason],
      [first.adapterId, first.profileVersion, closure.members[0]!.reason],
    ]);
    const beforeRefusal = await readFile(path);
    assert.throws(() => ledger.commitContainerClosure(input.packageSha256, closure, second), { code: 'INTEGRITY_FAILURE' });
    assert.deepEqual(await readFile(path), beforeRefusal);
    ledger.commitContainerClosure(input.packageSha256, closure, first);
    ledger.commitContainerClosure(input.packageSha256, otherClosure, second);
    assert.equal(archived().filter(row => row[0] === first.adapterId && row[1] === first.profileVersion).length, 1);
    assert.equal(db.prepare('SELECT profile_key FROM container_member_profiles WHERE adapter_id=? AND profile_version=?')
      .get(first.adapterId, first.profileVersion)?.profile_key, 'wim@inventory@1');
  } finally { ledger.close(); db.close(); }
});

test('admits an exact retained servicing-stack member as metadata without artifact observations', async t => {
  const path = await fixture(t), seed = new HistoricalLedger(path);
  seed.close();
  const url = 'https://catalog.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/12345678-1234-4234-8234-123456789abc/public/test.msu';
  const outerSha256 = '1'.repeat(64), outerEvidenceSha256 = '2'.repeat(64), targetEvidence = '3'.repeat(64);
  const memberName = 'SSU-26100.2592-x64.cab', bytes = Buffer.concat([Buffer.from('MSCF'), Buffer.alloc(36)]);
  const memberSha256 = createHash('sha256').update(bytes).digest('hex');
  const sourceManifest = {
    schemaVersion: 2, packageFile: 'test.cab',
    descriptor: { schemaVersion: 1, packageId: null, updateId: null, revision: null, sourceUrl: url, sha256: input.packageSha256, size: input.packageSize },
    context: { sourceEvidenceSha256: input.sourceEvidenceSha256, observedAt: '2026-12-10T20:00:00.000Z', product: 'Windows 11', branch: '24H2', architecture: 'x64', build: '26100.2592', kb: 'KB5048667' },
    prerequisites: { status: 'declared', evidenceSha256: '4'.repeat(64), ids: ['KB5049685'] },
    container: { outerSha256, outerSize: 2000, outerSourceUrl: url, outerEvidenceSha256, memberName: 'test.cab', memberBytes: input.packageSize, memberSha256: input.packageSha256 },
  };
  const sourceId = historicalStructuralPackageId({ packageSha256: input.packageSha256, upstreamPackageId: null,
    updateId: null, upstreamRevision: null, sourceUrl: url, sourceEvidenceSha256: input.sourceEvidenceSha256 }, sourceManifest.container);
  const db = new DatabaseSync(path);
  db.prepare('INSERT INTO packages VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(sourceId, input.packageSha256, input.packageSize, null, null, null, url, input.sourceEvidenceSha256, outerSha256, 2000, url, outerEvidenceSha256, 'test.cab');
  db.prepare('INSERT INTO packages VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('s'.repeat(64), input.packageSha256, input.packageSize, null, null, null, 'https://other.example/source.msu', input.sourceEvidenceSha256, '4'.repeat(64), 2000, 'https://other.example/source.msu', '5'.repeat(64), 'other.cab');
  db.prepare('INSERT INTO packages VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('t'.repeat(64), memberSha256, bytes.length, null, null, null, 'https://other.example/target.cab', targetEvidence, null, null, null, null, null);
  db.close();
  const ledger = new HistoricalLedger(path);
  const closure = { schemaVersion: 1 as const, outerSha256, outerSize: 2000, outerEvidenceSha256, members: [
    { name: memberName, bytes: bytes.length, disposition: 'extracted' as const, sha256: memberSha256, reason: null },
  ] };
  const manifest = { schemaVersion: 2, packageFile: memberName,
    descriptor: { schemaVersion: 1, packageId: null, updateId: null, revision: null, sourceUrl: url, sha256: memberSha256, size: bytes.length },
    context: { sourceEvidenceSha256: targetEvidence, observedAt: '2026-12-10T20:00:00.000Z', product: 'Windows 11', branch: '24H2', architecture: 'x64', build: '26100.2592', kb: 'KB5049685' },
    prerequisites: { status: 'unresolved', evidenceSha256: null, ids: [] },
    container: { outerSha256, outerSize: 2000, outerSourceUrl: url, outerEvidenceSha256, memberName, memberBytes: bytes.length, memberSha256 },
  };
  const admit = (candidate: unknown = manifest, body = bytes) =>
    ledger.admitRetainedServicingStack(input.packageSha256, input.sourceEvidenceSha256, candidate, body);
  try {
    assert.throws(() => ledger.recordDependencyEdge(input.packageSha256, input.sourceEvidenceSha256, {
      type: 'metadata', status: 'blocked', targetPackageSha256: null, targetSourceEvidenceSha256: null,
      architecture: null, build: null, language: null, branch: null, reason: 'Ambiguity regression.', evidenceSha256: '6'.repeat(64),
    }), { code: 'INTEGRITY_FAILURE' });
    assert.throws(() => ledger.dependenciesForPackage(input.packageSha256, input.sourceEvidenceSha256), { code: 'INTEGRITY_FAILURE' });
    assert.throws(() => admit(), { code: 'SNAPSHOT_UNAVAILABLE' });
    const readOnly = new HistoricalLedger(path, { readOnly: true });
    try {
      const check = () => readOnly.checkRetainedServicingStackAdmission(input.packageSha256, input.sourceEvidenceSha256, manifest);
      const before = await readFile(path);
      assert.throws(check, { code: 'SNAPSHOT_UNAVAILABLE' });
      assert.throws(() => readOnly.checkRetainedServicingStackAdmission(input.packageSha256, input.sourceEvidenceSha256,
        { ...manifest, context: { ...manifest.context, build: '26100.2593' } }), { code: 'INVALID_INPUT' });
      assert.deepEqual(await readFile(path), before);
    } finally { readOnly.close(); }
    ledger.commitContainerClosure(input.packageSha256, closure, { adapterId: 'wim-inventory-v1', profileVersion: '1', parserResult: 'inventory-only', reuseState: 'fresh', reacquisitionRequired: false });
    ledger.checkRetainedServicingStackAdmission(input.packageSha256, input.sourceEvidenceSha256, manifest);
    assert.throws(() => admit(manifest, Buffer.alloc(bytes.length)), { code: 'INTEGRITY_FAILURE' });
    assert.throws(() => admit({ ...manifest, context: { ...manifest.context, build: '26100.2593' } }), { code: 'INVALID_INPUT' });
    assert.throws(() => admit({ ...manifest, container: { ...manifest.container, outerEvidenceSha256: '4'.repeat(64) } }), { code: 'SNAPSHOT_UNAVAILABLE' });
    assert.deepEqual(ledger.summary(), { packages: 3, artifacts: 0, observations: 0, extractions: 0, attempts: 0 });
    const edge = admit();
    assert.equal(edge.type, 'metadata');
    assert.equal(edge.status, 'corroborated');
    assert.equal(edge.targetPackageSha256, memberSha256);
    assert.ok(edge.toPackageId);
    assert.equal(edge.fromPackageId, sourceId);
    assert.notEqual(edge.toPackageId, 't'.repeat(64));
    const checkDb = new DatabaseSync(path);
    const targetRow = checkDb.prepare('SELECT source_url FROM packages WHERE id=?').get(edge.toPackageId) as { source_url: string };
    assert.equal(targetRow.source_url, url);
    checkDb.close();
    const firstDigest = createHash('sha256').update(await readFile(path)).digest('hex');
    assert.deepEqual(admit(), edge);
    assert.equal(createHash('sha256').update(await readFile(path)).digest('hex'), firstDigest);
    assert.throws(() => ledger.dependenciesForPackage(input.packageSha256, input.sourceEvidenceSha256), { code: 'INTEGRITY_FAILURE' });
    assert.deepEqual(ledger.summary(), { packages: 4, artifacts: 0, observations: 0, extractions: 0, attempts: 0 });
    const sourcePath = path + '.source.json', targetPath = path + '.target.json';
    await writeFile(sourcePath, JSON.stringify(sourceManifest));
    await writeFile(targetPath, JSON.stringify(manifest));
    const script = fileURLToPath(new URL('../scripts/persist-b1-ssu-prerequisite.js', import.meta.url));
    const opts = { cwd: dirname(path), encoding: 'utf8' as const, timeout: 10_000 };
    const pin = async (file: string) => createHash('sha256').update(await readFile(file)).digest('hex');
    const sourceSha = await pin(sourcePath), targetSha = await pin(targetPath);
    const replay = (sourceDigest = sourceSha, targetDigest = targetSha) => spawnSync(process.execPath, [
      script, path, sourcePath, sourceDigest, targetPath, targetDigest, '--read-admitted',
    ], opts);
    const authored = new DatabaseSync(path);
    try { authored.prepare('DELETE FROM packages WHERE id=?').run('s'.repeat(64)); }
    finally { authored.close(); }

    const unreviewed = spawnSync(process.execPath, [script, path, sourcePath, targetPath, '--read-admitted'], opts);
    assert.equal(unreviewed.status, 1);
    assert.equal(unreviewed.stdout, '');
    const beforeReplay = await readFile(path);
    const missingRoot = join(await realpath(dirname(path)), 'missing-retained-input');
    const rejectedRoots: Array<{ root: string; code: string; mode: string[] }> = [
      { root: missingRoot, code: 'SNAPSHOT_UNAVAILABLE', mode: [] },
      { root: missingRoot, code: 'SNAPSHOT_UNAVAILABLE', mode: ['--inspect-layout'] },
    ];
    if (process.platform === 'win32') {
      rejectedRoots.push({ root: toNamespacedPath(missingRoot), code: 'INVALID_INPUT', mode: ['--inspect-layout'] });
    }
    for (const { root, code, mode } of rejectedRoots) {
      const refused = spawnSync(process.execPath, [script, path, sourcePath, sourceSha, targetPath, targetSha, root, ...mode], opts);
      assert.equal(refused.error, undefined);
      assert.equal(refused.status, 1);
      assert.equal(refused.stdout, '');
      assert.equal(JSON.parse(refused.stderr).code, code);
      assert.ok(!(await readdir(dirname(path))).includes('missing-retained-input'));
      assert.deepEqual(await readFile(path), beforeReplay);
    }
    for (const [sourceDigest, targetDigest] of [[sourceSha, '0'.repeat(64)], ['0'.repeat(64), targetSha]] as const) {
      const mismatched = replay(sourceDigest, targetDigest);
      assert.equal(mismatched.status, 1);
      assert.equal(mismatched.stdout, '');
      assert.match(mismatched.stderr, /Historical package manifest differs from the reviewed digest/);
      assert.deepEqual(await readFile(path), beforeReplay);
    }

    const result = replay();
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), edge);
    assert.equal(replay().stdout, result.stdout);
    assert.deepEqual((await readdir(dirname(path))).sort(), ['construction.sqlite', 'construction.sqlite.source.json', 'construction.sqlite.target.json']);
    assert.deepEqual(await readFile(path), beforeReplay);

    const altered = new DatabaseSync(path);
    try { altered.prepare('UPDATE historical_dependencies SET evidence_sha256=? WHERE id=?').run('9'.repeat(64), edge.id); }
    finally { altered.close(); }
    const beforeRefusal = await readFile(path);
    const refused = replay();
    assert.equal(refused.status, 1);
    assert.equal(refused.stdout, '');
    assert.match(refused.stderr, /servicing-stack dependency evidence does not match/i);
    assert.deepEqual(await readFile(path), beforeRefusal);
  } finally { ledger.close(); }
});

test('debug profile persists nonempty evidence, reuses it, and rolls back conflicts', async t => {
  const path = await fixture(t), ledger = new HistoricalLedger(path);
  const context: HistoricalStructuralContext = { packageSha256: input.packageSha256, packageSize: input.packageSize, upstreamPackageId: input.upstreamPackageId,
    updateId: input.updateId, upstreamRevision: input.upstreamRevision, sourceUrl: input.sourceUrl, sourceEvidenceSha256: input.sourceEvidenceSha256,
    product: input.product, branch: input.branch, architecture: input.architecture, build: input.build, kb: input.kb,
    extractorSha256: input.extractorSha256, configurationSha256: input.configurationSha256 };
  const extractionKey = createHash('sha256').update(JSON.stringify({ profile: 'cab-structural-v3', inputSha256: input.packageSha256, configurationSha256: input.configurationSha256 })).digest('hex');
  const result = { schemaVersion: 1, profile: { id: 'cab-structural-v3', version: 1, configurationSha256: input.configurationSha256 }, extractionKey,
    input: { descriptor: { schemaVersion: 1, packageId: input.upstreamPackageId, updateId: input.updateId, revision: input.upstreamRevision, sourceUrl: input.sourceUrl, sha256: input.packageSha256, size: input.packageSize }, actualSha256: input.packageSha256, size: input.packageSize, checks: { rawSha256: 'verified', rawSize: 'verified' } },
    envelope: { format: 'CAB', bodyBytes: input.packageSize, unresolvedTrailerBytes: 0 }, inventory: { files: 1, folders: 1, declaredExpandedBytes: 100, eligibleMembers: 1, unsupportedMembers: 0, malformedMembers: 0, uniqueContent: 1, coverage: 'partial' },
    members: [{ filename: 'debug.dll', inventoryName: 'debug.dll', folder: 0, declaredBytes: 100, rawSha256: input.artifactSha256, rawBytes: 100, status: 'observed-pe', duplicateOf: null, outcome: null,
      pe: { schemaVersion: 1, profile: 'pe-structure-v3', base: { sha256: input.artifactSha256, machine: input.machine, timestamp: input.timestamp, sizeOfImage: input.sizeOfImage, format: input.format },
        sections: [{ ordinal: 0, name: '.text', virtualSize: 16, virtualAddress: 0, rawSize: 16, rawOffset: 0, characteristics: 0x60000020, rawSha256: 'f'.repeat(64) }],
        imports: { status: 'absent', entries: [], outcome: null }, delayImports: { status: 'absent', entries: [], outcome: null }, exports: { status: 'absent', entries: [], outcome: null },
        debug: { status: 'observed', outcome: null, entries: [{ type: 2, timestamp: 1, majorVersion: 1, minorVersion: 0, sizeOfData: 46, dataSha256: 'f'.repeat(64), codeView: { format: 'RSDS', guid: '12345678-9abc-def0-1122-334455667788', age: 7, pathSha256: 'a'.repeat(64), pathBytes: 21 } }] },
        fieldGroups: { sections: 'observed', imports: 'absent', delayImports: 'absent', exports: 'absent', debug: 'observed', version: 'deferred', loadConfiguration: 'deferred', signing: 'deferred', instrumentation: 'deferred' } } }],
    metrics: { validation: { wallMs: 0, cpuUserMicros: 0, cpuSystemMicros: 0 }, inventory: { wallMs: 0, cpuUserMicros: 0, cpuSystemMicros: 0 }, extraction: { wallMs: 0, cpuUserMicros: 0, cpuSystemMicros: 0 }, structure: { wallMs: 0, cpuUserMicros: 0, cpuSystemMicros: 0 } }, limitations: ['debug_profile'] } as unknown as HistoricalStructuralResult;
  try {
    ledger.commitStructural(ledger.reserve(input.packageSha256), context, result);
    assert.equal(ledger.structuralSummary().structural_debug, 1);
    assert.equal(ledger.hasStructuralExtraction(context), true);
    const conflicting = structuredClone(result) as HistoricalStructuralResult;
    if (conflicting.members[0]!.pe?.profile !== 'pe-structure-v3') throw new Error('debug fixture profile changed');
    conflicting.members[0]!.pe.debug.entries[0]!.dataSha256 = '0'.repeat(64);
    const retry = ledger.reserve(input.packageSha256);
    assert.throws(() => ledger.commitStructural(retry, context, conflicting), { code: 'INTEGRITY_FAILURE' });
    assert.equal(ledger.structuralSummary().structural_debug, 1); ledger.interrupt(retry);
  } finally { ledger.close(); }
});

test('signed-envelope profile persists certificate rows, reuses them, and rolls back conflicts', async t => {
  const path = await fixture(t), ledger = new HistoricalLedger(path);
  const context: HistoricalStructuralContext = { packageSha256: input.packageSha256, packageSize: input.packageSize, upstreamPackageId: input.upstreamPackageId,
    updateId: input.updateId, upstreamRevision: input.upstreamRevision, sourceUrl: input.sourceUrl, sourceEvidenceSha256: input.sourceEvidenceSha256,
    product: input.product, branch: input.branch, architecture: input.architecture, build: input.build, kb: input.kb,
    extractorSha256: input.extractorSha256, configurationSha256: input.configurationSha256 };
  const extractionKey = createHash('sha256').update(JSON.stringify({ profile: 'cab-structural-v6', inputSha256: input.packageSha256, configurationSha256: input.configurationSha256 })).digest('hex');
  const result = { schemaVersion: 1, profile: { id: 'cab-structural-v6', version: 1, configurationSha256: input.configurationSha256 }, extractionKey,
    input: { descriptor: { schemaVersion: 1, packageId: input.upstreamPackageId, updateId: input.updateId, revision: input.upstreamRevision, sourceUrl: input.sourceUrl, sha256: input.packageSha256, size: input.packageSize }, actualSha256: input.packageSha256, size: input.packageSize, checks: { rawSha256: 'verified', rawSize: 'verified' } },
    envelope: { format: 'CAB', bodyBytes: input.packageSize, unresolvedTrailerBytes: 0 }, inventory: { files: 1, folders: 1, declaredExpandedBytes: 100, eligibleMembers: 1, unsupportedMembers: 0, malformedMembers: 0, uniqueContent: 1, coverage: 'partial' },
    members: [{ filename: 'signed.dll', inventoryName: 'signed.dll', folder: 0, declaredBytes: 100, rawSha256: input.artifactSha256, rawBytes: 100, status: 'observed-pe', duplicateOf: null, outcome: null,
      pe: { schemaVersion: 1, profile: 'pe-structure-v6', base: { sha256: input.artifactSha256, machine: input.machine, timestamp: input.timestamp, sizeOfImage: input.sizeOfImage, format: input.format },
        sections: [{ ordinal: 0, name: '.text', virtualSize: 16, virtualAddress: 0, rawSize: 16, rawOffset: 0, characteristics: 0x60000020, rawSha256: 'f'.repeat(64) }],
        imports: { status: 'observed', entries: [{ library: 'KERNEL32.dll', name: 'ReadFile', hint: 0, ordinal: null }], outcome: null },
        delayImports: { status: 'observed', entries: [{ library: 'USER32.dll', name: null, hint: null, ordinal: 1 }], outcome: null },
        exports: { status: 'observed', entries: [{ name: 'Exported', ordinal: 1, rva: 4096, forwarder: null }], outcome: null },
        debug: { status: 'observed', entries: [{ type: 2, timestamp: 1, majorVersion: 0, minorVersion: 0, sizeOfData: 16, dataSha256: '3'.repeat(64), codeView: null }], outcome: null },
        version: { status: 'observed', entries: [{ resourceId: 1, dataSha256: '4'.repeat(64), dataBytes: 52,
          fileVersion: { major: 1, minor: 2, build: 3, revision: 4 }, productVersion: { major: 5, minor: 6, build: 7, revision: 8 },
          fileFlagsMask: 0, fileFlags: 0, fileOs: 4, fileType: 1, fileSubtype: 0 }], outcome: null },
        loadConfiguration: { status: 'observed', entries: [{ size: 72, majorVersion: 1, minorVersion: 0, guardFlags: 0 }], outcome: null },
        signing: { status: 'observed', outcome: null, entries: [{ ordinal: 0, offset: 80, length: 16, revision: 0x200, certificateType: 2, rawSha256: '1'.repeat(64), payloadSha256: '2'.repeat(64), payloadBytes: 8 }] },
        fieldGroups: { sections: 'observed', imports: 'observed', delayImports: 'observed', exports: 'observed', debug: 'observed', version: 'observed', loadConfiguration: 'observed', signing: 'observed', instrumentation: 'deferred' } } }],
    metrics: { validation: { wallMs: 0, cpuUserMicros: 0, cpuSystemMicros: 0 }, inventory: { wallMs: 0, cpuUserMicros: 0, cpuSystemMicros: 0 }, extraction: { wallMs: 0, cpuUserMicros: 0, cpuSystemMicros: 0 }, structure: { wallMs: 0, cpuUserMicros: 0, cpuSystemMicros: 0 } }, limitations: ['signed_envelope_only'] } as unknown as HistoricalStructuralResult;
  try {
    ledger.commitStructural(ledger.reserve(input.packageSha256), context, result);
    assert.deepEqual(ledger.structuralSummary(), { structural_members: 1, structural_sections: 1, structural_imports: 1, structural_delay_imports: 1, structural_exports: 1, structural_debug: 1, structural_versions: 1, structural_load_configuration: 1, structural_certificates: 1, structural_similarity: 0, structural_checksums: 0, structural_extractions: 1 });
    assert.equal(ledger.hasStructuralExtraction(context), true);
    const conflicting = structuredClone(result) as HistoricalStructuralResult;
    if (conflicting.members[0]!.pe?.profile !== 'pe-structure-v6') throw new Error('signed fixture profile changed');
    conflicting.members[0]!.pe.signing.entries[0]!.payloadSha256 = '3'.repeat(64);
    const retry = ledger.reserve(input.packageSha256);
    assert.throws(() => ledger.commitStructural(retry, context, conflicting), { code: 'INTEGRITY_FAILURE' });
    assert.deepEqual(ledger.structuralSummary(), { structural_members: 1, structural_sections: 1, structural_imports: 1, structural_delay_imports: 1, structural_exports: 1, structural_debug: 1, structural_versions: 1, structural_load_configuration: 1, structural_certificates: 1, structural_similarity: 0, structural_checksums: 0, structural_extractions: 1 }); ledger.interrupt(retry);

    const similarity = structuredClone(result) as HistoricalStructuralResult;
    similarity.profile.id = 'cab-structural-v7';
    similarity.extractionKey = createHash('sha256').update(JSON.stringify({ profile: 'cab-structural-v7', inputSha256: input.packageSha256, configurationSha256: input.configurationSha256 })).digest('hex');
    const similarityPe = similarity.members[0]!.pe;
    if (similarityPe?.profile !== 'pe-structure-v6') throw new Error('signed fixture profile changed');
    (similarityPe as unknown as { profile: 'pe-structure-v7'; similarity: unknown; fieldGroups: Record<string, string> }).profile = 'pe-structure-v7';
    (similarityPe as unknown as { similarity: unknown }).similarity = { status: 'observed', outcome: null, entries: [{ algorithm: 'sha256-executable-block-sketch-v1', input: 'executable-section-raw-bytes', blockBytes: 4096, maxHashes: 64, sectionCount: 1, blockCount: 1, hashes: ['a'.repeat(64)] }] };
    (similarityPe as unknown as { fieldGroups: Record<string, string> }).fieldGroups.similarity = 'observed';
    (similarityPe as unknown as { version: { entries: Array<{ resourceId: number }> } }).version.entries[0]!.resourceId = 0;
    ledger.commitStructural(ledger.reserve(input.packageSha256), context, similarity);
    assert.equal(ledger.structuralSummary().structural_similarity, 1);

    const checksum = structuredClone(similarity) as HistoricalStructuralResult;
    checksum.profile.id = 'cab-structural-v8';
    checksum.extractionKey = createHash('sha256').update(JSON.stringify({ profile: 'cab-structural-v8', inputSha256: input.packageSha256, configurationSha256: input.configurationSha256 })).digest('hex');
    const checksumPe = checksum.members[0]!.pe;
    if (checksumPe?.profile !== 'pe-structure-v7') throw new Error('similarity fixture profile changed');
    (checksumPe as unknown as { profile: 'pe-structure-v8'; checksum: unknown; fieldGroups: Record<string, string> }).profile = 'pe-structure-v8';
    (checksumPe as unknown as { checksum: unknown }).checksum = { algorithm: 'pe-checksum-v1', checksumOffset: 80, declared: 0, computed: 29479, status: 'not-provided' };
    (checksumPe as unknown as { fieldGroups: Record<string, string> }).fieldGroups.checksum = 'observed';
    assert.equal(ledger.commitStructural(ledger.reserve(input.packageSha256), context, checksum), 1);
    const v8Summary = ledger.structuralSummary();
    assert.equal(v8Summary.structural_debug, 3);
    assert.equal(v8Summary.structural_versions, 3);
    assert.equal(v8Summary.structural_load_configuration, 3);
    assert.equal(v8Summary.structural_checksums, 1);
    assert.equal(ledger.commitStructural(ledger.reserve(input.packageSha256), context, checksum), 1);
    assert.deepEqual(ledger.structuralSummary(), v8Summary);
  } finally { ledger.close(); }
});


test('assembly-manifest projection reuses content while preserving exact package memberships', async t => {
  const path = await fixture(t);
  const ledger = new HistoricalLedger(path);
  const other = { ...input, packageSha256: '2'.repeat(64), sourceEvidenceSha256: '3'.repeat(64) };
  ledger.commit(ledger.reserve(input.packageSha256), input);
  ledger.commit(ledger.reserve(other.packageSha256), other);
  const subject = { packageBytes: input.packageSize, memberName: 'replacementmanifests\\inert.man', memberSha256: '4'.repeat(64), memberBytes: 300,
    extractorSha256: '5'.repeat(64), configurationSha256: '6'.repeat(64),
    projection: { namespace: 'urn:schemas-microsoft-com:asm.v3', elementCount: 3, maximumDepth: 2, identityDeclarations: 1, providerElements: 0 } };
  const first = { ...subject, packageSha256: input.packageSha256, sourceEvidenceSha256: input.sourceEvidenceSha256 };
  const second = { ...subject, packageSha256: other.packageSha256, sourceEvidenceSha256: other.sourceEvidenceSha256 };
  const command = fileURLToPath(new URL('../scripts/persist-b1-assembly-manifest.js', import.meta.url));
  const reviewedPath = join(dirname(path), 'reviewed.json');
  async function readAdmitted(value: typeof first) {
    const bytes = Buffer.from(JSON.stringify(value));
    await writeFile(reviewedPath, bytes);
    return spawnSync(process.execPath, [
      command, '--read-admitted', path, reviewedPath, createHash('sha256').update(bytes).digest('hex'),
    ], { encoding: 'utf8', timeout: 15_000 });
  }
  const admitted = ledger.commitAssemblyManifest(first);
  assert.equal(admitted.reusedProjection, false);
  assert(ledger.hasAssemblyManifest(first));
  assert(!ledger.hasAssemblyManifest(second));
  const beforeMembership = await readFile(path);
  const missing = await readAdmitted(second);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /No exact committed assembly manifest membership/);
  assert.equal(missing.stdout, '');
  assert.deepEqual(await readFile(path), beforeMembership);
  const shared = ledger.commitAssemblyManifest(second);
  assert.equal(shared.workId, admitted.workId);
  assert.notEqual(shared.packageId, admitted.packageId);
  assert.equal(shared.reusedProjection, true);
  assert.throws(() => ledger.commitAssemblyManifest({ ...second, sourceEvidenceSha256: '0'.repeat(64) }), { code: 'SNAPSHOT_UNAVAILABLE' });
  assert.throws(() => ledger.commitAssemblyManifest({ ...second, memberSha256: '9'.repeat(64) }), { code: 'INTEGRITY_FAILURE' });
  assert.throws(() => ledger.commitAssemblyManifest({ ...second, projection: { ...second.projection, elementCount: 4 } }), { code: 'INTEGRITY_FAILURE' });
  ledger.close();

  const before = await readFile(path);
  const readback = await readAdmitted(second);
  assert.equal(readback.status, 0, readback.stderr);
  assert.deepEqual(JSON.parse(readback.stdout), shared);
  assert.deepEqual(await readFile(path), before);
  const readonly = new HistoricalLedger(path, { readOnly: true });
  try {
    assert(readonly.hasAssemblyManifest(second));
    readonly.checkAssemblyManifestAdmission(second);
    assert.throws(() => readonly.checkAssemblyManifestAdmission({ ...second, memberSha256: '9'.repeat(64) }), { code: 'INTEGRITY_FAILURE' });
    assert.throws(() => readonly.checkAssemblyManifestAdmission({ ...second, projection: { ...second.projection, elementCount: 4 } }),
      { code: 'INTEGRITY_FAILURE' });
    assert(!readonly.hasAssemblyManifest({ ...second, projection: { ...second.projection, elementCount: 4 } }));
  } finally { readonly.close(); }
  const reopened = new HistoricalLedger(path);
  try { assert.deepEqual(reopened.commitAssemblyManifest(second), shared); }
  finally { reopened.close(); }
  assert.deepEqual(await readFile(path), before);

  const changed = new HistoricalLedger(path);
  try {
    const next = changed.commitAssemblyManifest({ ...second, configurationSha256: '7'.repeat(64) });
    assert.notEqual(next.workId, shared.workId);
    assert.equal(next.reusedProjection, false);
  } finally { changed.close(); }

  const conflictWriter = new HistoricalLedger(path);
  let conflictingWork;
  try {
    conflictingWork = conflictWriter.commitAssemblyManifest({
      ...first, memberName: 'replacementmanifests/inert-other.man', memberSha256: '9'.repeat(64),
    });
  } finally { conflictWriter.close(); }
  const inconsistent = new DatabaseSync(path);
  try {
    inconsistent.prepare('INSERT INTO historical_assembly_manifest_members VALUES(?,?,?)')
      .run(shared.packageId, second.memberName, conflictingWork.workId);
  } finally { inconsistent.close(); }

  const conflictingBytes = await readFile(path);
  const refused = await readAdmitted(second);
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout, '');
  assert.match(refused.stderr, /Assembly manifest package member identity changed/);
  const conflictReader = new HistoricalLedger(path, { readOnly: true });
  try {
    assert.throws(() => conflictReader.hasAssemblyManifest(second), { code: 'INTEGRITY_FAILURE' });
    assert(conflictReader.hasAssemblyManifest(first));
  } finally { conflictReader.close(); }
  assert.deepEqual(await readFile(path), conflictingBytes);

  const legacySchema = new DatabaseSync(path);
  try {
    legacySchema.exec(`DROP TABLE historical_catalog_associations;
      DROP TABLE historical_assembly_manifest_members;
      DROP TABLE historical_assembly_manifest_work;
      PRAGMA user_version=6;`);
  } finally { legacySchema.close(); }
  const legacyBytes = await readFile(path);
  const legacy = new HistoricalLedger(path, { readOnly: true });
  try {
    assert.equal(legacy.hasAssemblyManifest(first), false);
    legacy.checkAssemblyManifestAdmission(first);
    assert.throws(() => legacy.checkAssemblyManifestAdmission({ ...first, sourceEvidenceSha256: '0'.repeat(64) }),
      { code: 'SNAPSHOT_UNAVAILABLE' });
  }
  finally { legacy.close(); }
  assert.deepEqual(await readFile(path), legacyBytes);
});

test('offline historical ledger rejects a direct Windows device path before opening SQLite',
  { skip: process.platform !== 'win32' }, async t => {
    const path = await fixture(t);
    const ledger = new HistoricalLedger(path);
    ledger.close();
    const before = await readFile(path);
    const namespaced = toNamespacedPath(path);
    assert.notEqual(namespaced, path);
    for (const alias of [namespaced, namespaced.replaceAll('\\', '/')]) {
      for (const options of [{ readOnly: true }, { recoverJournalOnly: true }, {}]) {
        assert.throws(() => {
          const opened = new HistoricalLedger(alias, options);
          opened.close();
        }, { code: 'INVALID_INPUT', message: 'Offline historical verification requires a drive-qualified Windows file.' });
      }
    }
    const reopened = new HistoricalLedger(path, { readOnly: true });
    try { assert.equal(reopened.summary().packages, 0); } finally { reopened.close(); }
    assert.deepEqual(await readFile(path), before);
  });
