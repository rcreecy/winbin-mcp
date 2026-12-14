import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { link as hardlink, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join, toNamespacedPath } from 'node:path';
import { tmpdir } from 'node:os';
import { assertB0StructuralResultBounds, buildHistoricalPackageManifestFromInventory, historicalManifestContext, readHistoricalPackageManifest, requireProcessableHistoricalPackageManifest, validateHistoricalPackageManifest } from '../src/historical-manifest.js';
import type { HistoricalPackageManifest } from '../src/historical-manifest.js';
import type { HistoricalStructuralResult } from '../src/historical-package.js';
import { HistoricalLedger } from '../src/historical-ledger.js';

import { reconcileHistoricalContainerReceiptFiles } from '../src/historical-container.js';
import { readRetainedEvidenceFile } from '../src/retained-evidence-file.js';

const descriptor = {
  schemaVersion: 1 as const,
  packageId: null,
  updateId: '12345678-1234-4234-8234-123456789abc',
  revision: '2',
  sourceUrl: 'https://catalog.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/12345678-1234-4234-8234-123456789abc/public/second.cab',
  sha256: 'a'.repeat(64),
  size: 1000,
};
function fixture(): HistoricalPackageManifest {
  return {
    schemaVersion: 1,
    packageFile: 'second.cab',
    descriptor,
    context: { sourceEvidenceSha256: 'b'.repeat(64), observedAt: '2026-12-05T12:00:00.000Z', product: 'Windows 11', branch: '24H2', architecture: 'x64', build: null, kb: 'KB5126056' },
    prerequisites: { status: 'none', evidenceSha256: 'c'.repeat(64), ids: [] },
  };
}
function inventoryFixture() {
  return {
    schemaVersion: 1 as const,
    evidence: [{ id: 'evidence-1', url: 'https://www.catalog.update.microsoft.com/ScopedViewInline.aspx?updateid=12345678-1234-4234-8234-123456789abc', sha256: 'f'.repeat(64), bytes: 512, retrievedAt: '2026-12-05T12:00:00.000Z', parserRevision: 'parser-v1', extraction: 'parsed' as const, pagination: 'terminal' as const }],
    releases: [{ evidenceId: 'evidence-1', recordId: 'release-1', product: 'Windows 11', branch: '24H2', build: '26100.1', kb: 'KB5126056', releaseDate: '2026-12-01' }],
    updates: [{ evidenceId: 'evidence-1', recordId: 'update-1', updateId: '12345678-1234-4234-8234-123456789abc', revision: 2, kbs: ['KB5126056'], title: 'Windows 11 24H2 x64 Dynamic Update', products: ['Windows 11'], architecture: 'x64', packageFiles: [{ id: 'file-1', filename: 'second.cab', url: 'https://catalog.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/12345678-1234-4234-8234-123456789abc/public/second.cab', bytes: 1000, digest: { algorithm: 'sha256' as const, value: 'a'.repeat(64), semantics: 'raw-package' as const } }] }],
  };
}
test('historical package manifest binds exact descriptor, context and complete prerequisite evidence', () => {
  const manifest = validateHistoricalPackageManifest(fixture());
  assert.equal(manifest.packageFile, 'second.cab');
  assert.deepEqual(historicalManifestContext(manifest, 'd'.repeat(64), 'e'.repeat(64)), {
    packageSha256: descriptor.sha256, packageSize: descriptor.size, upstreamPackageId: null, updateId: descriptor.updateId,
    upstreamRevision: descriptor.revision, sourceUrl: descriptor.sourceUrl, sourceEvidenceSha256: 'b'.repeat(64),
    product: 'Windows 11', branch: '24H2', architecture: 'x64', build: null, kb: 'KB5126056', container: null, extractorSha256: 'd'.repeat(64), configurationSha256: 'e'.repeat(64),
  });
});
test('historical package manifest v2 binds an extracted CAB to its retained outer container', () => {
  const outerSourceUrl = 'https://catalog.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/12345678-1234-4234-8234-123456789abc/public/windows11-kb5043080.msu';
  assert.throws(() => validateHistoricalPackageManifest({ ...fixture(), descriptor: { ...descriptor, sourceUrl: outerSourceUrl }, schemaVersion: 1 }), { code: 'INVALID_INPUT' });
  const manifest = validateHistoricalPackageManifest({ ...fixture(), descriptor: { ...descriptor, sourceUrl: outerSourceUrl }, schemaVersion: 2,
    container: {
      outerSha256: '1'.repeat(64), outerSize: 533761740,
      outerSourceUrl,
      outerEvidenceSha256: '2'.repeat(64), memberName: 'second.cab', memberBytes: descriptor.size, memberSha256: descriptor.sha256,
    } });
  assert.equal(manifest.schemaVersion, 2);
  assert.equal(historicalManifestContext(manifest, 'd'.repeat(64), 'e'.repeat(64)).container?.memberName, 'second.cab');
  for (const changed of [
    { ...manifest, container: { ...manifest.container, memberName: 'other.cab' } },
    { ...manifest, container: { ...manifest.container, memberSha256: '3'.repeat(64) } },
    { ...manifest, container: { ...manifest.container, outerSourceUrl: 'https://example.test/file.msu' } },
  ]) assert.throws(() => validateHistoricalPackageManifest(changed), { code: 'INVALID_INPUT' });
});
test('historical package manifest rejects path/shape drift and unresolved prerequisites before processing', () => {
  for (const changed of [
    { ...fixture(), packageFile: '../second.cab' },
    { ...fixture(), unexpected: true },
    { ...fixture(), context: { ...fixture().context, sourceEvidenceSha256: 'not-a-digest' } },
  ]) assert.throws(() => validateHistoricalPackageManifest(changed), { code: 'INVALID_INPUT' });
  const unresolved = { ...fixture(), prerequisites: { status: 'unresolved' as const, evidenceSha256: null, ids: [] } };
  assert.equal(validateHistoricalPackageManifest(unresolved).prerequisites.status, 'unresolved');
  assert.throws(() => requireProcessableHistoricalPackageManifest(unresolved), { code: 'UNSUPPORTED' });
});
test('inventory file resolution generates an exact processable manifest without guessing missing fields', () => {
  const manifest = buildHistoricalPackageManifestFromInventory(inventoryFixture(), {
    updateId: '12345678-1234-4234-8234-123456789abc', revision: 2, fileId: 'file-1', filename: 'second.cab', product: 'Windows 11', branch: '24H2', architecture: 'x64', build: null, kb: 'KB5126056',
    prerequisites: { status: 'none', evidenceSha256: 'c'.repeat(64), ids: [] },
  });
  assert.equal(manifest.descriptor.sha256, 'a'.repeat(64));
  assert.equal(manifest.descriptor.revision, '2');
  assert.equal(manifest.context.sourceEvidenceSha256, 'f'.repeat(64));
  assert.equal(manifest.context.build, '26100.1');
  assert.equal(requireProcessableHistoricalPackageManifest(manifest).packageFile, 'second.cab');
});
test('inventory resolution rejects caller-supplied branch/build that is not bound by release evidence', () => {
  const base = inventoryFixture();
  const selection = { updateId: '12345678-1234-4234-8234-123456789abc', revision: 2, fileId: 'file-1', filename: 'second.cab', product: 'Windows 11', branch: '25H2', architecture: 'x64', build: '99999', kb: 'KB5126056', prerequisites: { status: 'none' as const, evidenceSha256: 'c'.repeat(64), ids: [] } };
  assert.throws(() => buildHistoricalPackageManifestFromInventory(base, selection), { code: 'INTEGRITY_FAILURE' });
});
test('inventory resolution fails closed for weak digests, missing files and unresolved prerequisites', () => {
  const base = inventoryFixture();
  const update = base.updates[0]!;
  const file = update.packageFiles![0]!;
  const select = { updateId: '12345678-1234-4234-8234-123456789abc', revision: 2, fileId: 'file-1', filename: 'second.cab', product: 'Windows 11', branch: '24H2', architecture: 'x64', build: null, kb: 'KB5126056', prerequisites: { status: 'none' as const, evidenceSha256: 'c'.repeat(64), ids: [] } };
  assert.throws(() => buildHistoricalPackageManifestFromInventory({ ...base, updates: [{ ...update, packageFiles: [{ ...file, digest: { algorithm: 'sha1', value: 'b'.repeat(40), semantics: 'raw-package' } }] }] }, select), { code: 'UNSUPPORTED' });
  assert.throws(() => buildHistoricalPackageManifestFromInventory(base, { ...select, fileId: 'missing' }), { code: 'NO_MATCH' });
  assert.throws(() => buildHistoricalPackageManifestFromInventory({ ...base, updates: [{ ...update, architecture: null }] }, select), { code: 'INTEGRITY_FAILURE' });
  const unresolved = { ...select, prerequisites: { status: 'unresolved' as const, evidenceSha256: null, ids: [] } };
  const manifest = buildHistoricalPackageManifestFromInventory(base, unresolved);
  assert.throws(() => requireProcessableHistoricalPackageManifest(manifest), { code: 'UNSUPPORTED' });
});
test('historical package manifest reader uses one bounded safe file and preserves exact bytes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'winbin-manifest-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  const path = join(root, 'manifest.json'), bytes = Buffer.from(JSON.stringify(fixture()));
  await writeFile(path, bytes, { flag: 'wx' });
  const read = readHistoricalPackageManifest(path);
  assert.deepEqual(JSON.parse((await readFile(path)).toString('utf8')), read);
});
test('ARM64 manifest rejects invalid UTF-8 instead of changing provenance text', async t => {
  const root = await mkdtemp(join(tmpdir(), 'winbin-manifest-utf8-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  const valid = fixture();
  valid.context.architecture = 'arm64';
  valid.context.product = 'Windows 11 — ARM64';
  const exact = Buffer.from(JSON.stringify(valid));
  const exactPath = join(root, 'valid.json');
  await writeFile(exactPath, exact, { flag: 'wx' });
  assert.deepEqual(readHistoricalPackageManifest(exactPath), valid);
  const corrupted = Buffer.from(exact);
  const offset = exact.indexOf(Buffer.from('—'));
  assert.ok(offset >= 0);
  corrupted[offset] = 0xff;
  const corruptPath = join(root, 'invalid.json');
  await writeFile(corruptPath, corrupted, { flag: 'wx' });
  assert.throws(() => readHistoricalPackageManifest(corruptPath), { code: 'INVALID_INPUT' });
});
test('historical package manifest reader refuses oversized and redirected leaves', async t => {
  const root = await mkdtemp(join(tmpdir(), 'winbin-manifest-bounds-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  const validPath = join(root, 'valid.json'), targetPath = join(root, 'target.json'), hardPath = join(root, 'hard.json'), oversizedPath = join(root, 'oversized.json');
  await writeFile(validPath, JSON.stringify(fixture()), { flag: 'wx' });
  await hardlink(validPath, hardPath);
  assert.throws(() => readHistoricalPackageManifest(hardPath), { code: 'INTEGRITY_FAILURE' });
  await writeFile(oversizedPath, Buffer.alloc(64 * 1024 + 1, 0x20), { flag: 'wx' });
  assert.throws(() => readHistoricalPackageManifest(oversizedPath), { code: 'INTEGRITY_FAILURE' });
  await writeFile(targetPath, JSON.stringify(fixture()), { flag: 'wx' });
  const symlinkPath = join(root, 'link.json');
  try { await symlink(targetPath, symlinkPath); }
  catch (error) {
    if (['EPERM', 'EACCES', 'UNKNOWN'].includes((error as NodeJS.ErrnoException).code ?? '')) return;
    throw error;
  }
  assert.throws(() => readHistoricalPackageManifest(symlinkPath), { code: 'INTEGRITY_FAILURE' });
});
test('B0 rejects an empty eligible inventory before durable reduction', async t => {
  const root = await mkdtemp(join(tmpdir(), 'winbin-b0-empty-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  const ledger = new HistoricalLedger(join(root, 'construction.sqlite'));
  try {
    const packageSha256 = 'a'.repeat(64), attempt = ledger.reserve(packageSha256);
    const empty = { inventory: { eligibleMembers: 0, coverage: 'partial' } } as unknown as HistoricalStructuralResult;
    assert.throws(() => {
      assertB0StructuralResultBounds(empty);
      throw new Error('unreachable commit');
    }, { code: 'INTEGRITY_FAILURE' });
    assert.deepEqual(ledger.summary(), { packages: 0, artifacts: 0, observations: 0, extractions: 0, attempts: 1 });
    ledger.interrupt(attempt);
  } finally { ledger.close(); }
});

test('offline historical evidence refuses a local Windows device alias before opening it', { skip: process.platform !== 'win32' }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'winbin-manifest-local-drive-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  const path = join(root, 'reviewed.json'), bytes = Buffer.from(JSON.stringify(fixture()));
  await writeFile(path, bytes, { flag: 'wx' });
  const digest = createHash('sha256').update(bytes).digest('hex');
  assert.deepEqual(readHistoricalPackageManifest(path, digest), fixture());
  assert.deepEqual(readRetainedEvidenceFile(path, bytes.length, digest), bytes);
  const namespaced = toNamespacedPath(path);
  assert.notEqual(namespaced, path);
  for (const alternative of [namespaced, namespaced.replaceAll('\\', '/')]) {
    const expected = { code: 'INVALID_INPUT', message: 'Offline historical verification requires a drive-qualified Windows file.' };
    assert.throws(() => readHistoricalPackageManifest(alternative, digest), expected);
    assert.throws(() => readRetainedEvidenceFile(alternative, bytes.length, digest), expected);
    assert.throws(() => reconcileHistoricalContainerReceiptFiles(alternative, path), expected);
  }
});
