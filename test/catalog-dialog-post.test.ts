import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { projectCatalogDialogPost } from '../src/catalog-dialog-post.js';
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
