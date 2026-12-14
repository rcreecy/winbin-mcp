import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { historicalServerLcuUpdateIds, historicalWindows10PreviewUpdateId, projectCatalogDialogPost } from '../src/catalog-dialog-post.js';
import { WinbinError } from '../src/errors.js';

const updateId = 'a21d8d4b-3c11-479b-922d-2f50fc9098bd';
const fixture = `<script>downloadInformation[0].updateID ='${updateId}';
downloadInformation[0].files[0].url = 'https://catalog.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/4d532dde-d5f5-48dd-927c-f7e8241195a9/public/windows11.0-kb5046339-x64.cab';
downloadInformation[0].files[0].digest = 'M5HOy4Tj5W9nqhOeLmbZzsnTWpE=';
downloadInformation[0].files[0].sha256 = '6DSIp63CK0XhMKsjDIeP1FcRji4F6ZWl+PbX446N9hM=';</script>`;
const bytes = Buffer.from(fixture);
const hash = createHash('sha256').update(bytes).digest('hex');
const code = (expected: string) => (error: unknown) => error instanceof WinbinError && error.code === expected;

test('dialog POST projection emits only declared package metadata', () => {
  const result = projectCatalogDialogPost(bytes, hash, updateId);
  assert.equal(result.updateId, updateId);
  assert.equal(result.files.length, 1);
  assert.equal(result.files[0]!.digest, 'M5HOy4Tj5W9nqhOeLmbZzsnTWpE=');
  assert.equal(result.files[0]!.sha256, '6DSIp63CK0XhMKsjDIeP1FcRji4F6ZWl+PbX446N9hM=');
  assert.equal(result.payloadDownloaded, false);
  assert.equal(result.upstreamCodeEvaluated, false);
});

test('dialog POST projection binds response bytes and fixed delivery shape', () => {
  assert.throws(() => projectCatalogDialogPost(bytes, '0'.repeat(64), updateId), code('INTEGRITY_FAILURE'));
  assert.throws(() => projectCatalogDialogPost(bytes, hash, '7e7e5118-da98-4337-bd58-690d91d98c12'), code('INTEGRITY_FAILURE'));
  assert.throws(() => projectCatalogDialogPost(Buffer.from(fixture.replace('catalog.sf.dl.delivery.mp.microsoft.com', 'evil.example')), hash, updateId), code('INTEGRITY_FAILURE'));
  assert.throws(() => projectCatalogDialogPost(Buffer.from(fixture.replace('.cab', '.exe')), createHash('sha256').update(Buffer.from(fixture.replace('.cab', '.exe'))).digest('hex'), updateId), code('UNSUPPORTED'));
});

test('dialog replay refuses alternate spellings of declared locators and digests', () => {
  const variations = [
    fixture.replace('/public/windows11', '/public/./windows11'),
    fixture.replace(".cab';", ".cab?';"),
    fixture.replace(".cab';", ".cab#';"),
    fixture.replace('snTWpE=', 'snTWpF='),
    fixture.replace('446N9hM=', '446N9hN='),
  ];
  for (const variation of variations) {
    assert.notEqual(variation, fixture);
    const input = Buffer.from(variation);
    assert.throws(() => projectCatalogDialogPost(input, createHash('sha256').update(input).digest('hex'), updateId),
      code('UNSUPPORTED'));
  }
});

test('dialog projection admits declared MSU files only for the exact selected LCU IDs', () => {
  const makeFixture = (id: string, extension: string, host = 'catalog.sf.dl.delivery.mp.microsoft.com') =>
    Buffer.from(fixture.replace(updateId, id).replace('.cab', extension).replace('catalog.sf.dl.delivery.mp.microsoft.com', host));
  for (const id of [...Object.values(historicalServerLcuUpdateIds), '303d0d14-506a-4edb-8462-71ef4eb747ca', historicalWindows10PreviewUpdateId]) {
    const msu = makeFixture(id, '.msu');
    const digest = createHash('sha256').update(msu).digest('hex');
    const result = projectCatalogDialogPost(msu, digest, id);
    assert.equal(result.updateId, id);
    assert.match(result.files[0]!.url, /\.msu$/);
    assert.equal(result.payloadDownloaded, false);
    const foreign = makeFixture(id, '.msu', 'example.invalid');
    assert.throws(() => projectCatalogDialogPost(foreign, createHash('sha256').update(foreign).digest('hex'), id), code('UNSUPPORTED'));
  }
  const legacyMsu = makeFixture(updateId, '.msu');
  assert.throws(() => projectCatalogDialogPost(legacyMsu, createHash('sha256').update(legacyMsu).digest('hex'), updateId), code('UNSUPPORTED'));
  const arm64Id = 'dd8a6bc2-a4b4-477e-8b8f-4a7f0c547fd1';
  const armCab = makeFixture(arm64Id, '.cab');
  assert.equal(projectCatalogDialogPost(armCab, createHash('sha256').update(armCab).digest('hex'), arm64Id).files.length, 1);
  const armMsu = makeFixture(arm64Id, '.msu');
  assert.throws(() => projectCatalogDialogPost(armMsu, createHash('sha256').update(armMsu).digest('hex'), arm64Id), code('UNSUPPORTED'));
});

test('dialog projection refuses repeated declarations for a single update, file index or digest', () => {
  const repeated = [
    `downloadInformation[0].updateID = '${updateId}';`,
    "downloadInformation[0].files[0].url = 'https://catalog.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/4d532dde-d5f5-48dd-927c-f7e8241195a9/public/other.cab';",
    "downloadInformation[0].files[0].sha256 = '6DSIp63CK0XhMKsjDIeP1FcRji4F6ZWl+PbX446N9hM=';",
  ];
  for (const collision of repeated) {
    const bytes = Buffer.from(fixture.replace('</script>', `${collision}</script>`));
    assert.throws(() => projectCatalogDialogPost(bytes, createHash('sha256').update(bytes).digest('hex'), updateId), code('UNSUPPORTED'));
  }
});
