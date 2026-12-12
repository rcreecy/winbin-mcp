import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reconcileHistoricalContainerClosure } from '../src/historical-container.js';

const outer = 'a'.repeat(64), evidence = 'b'.repeat(64), first = 'c'.repeat(64), second = 'd'.repeat(64);
const adapter = { packageSha256: outer, packageBytes: 1000, memberCount: 1, aggregateMemberBytes: 100, members: [{ name: 'payload.cab', bytes: 100, sha256: first }] };
test('container closure binds every declared member and preserves deferred strata', () => {
  const result = reconcileHistoricalContainerClosure({ schemaVersion: 1, outerSha256: outer, outerSize: 1000, outerEvidenceSha256: evidence,
    members: [{ name: 'payload.cab', bytes: 100, disposition: 'extracted', sha256: first, reason: null },
      { name: 'payload.psf', bytes: 900, disposition: 'deferred', sha256: null, reason: 'PSF semantics are not implemented.' }] }, adapter);
  assert.deepEqual(result, { closure: { schemaVersion: 1, outerSha256: outer, outerSize: 1000, outerEvidenceSha256: evidence,
    members: [{ name: 'payload.cab', bytes: 100, disposition: 'extracted', sha256: first, reason: null }, { name: 'payload.psf', bytes: 900, disposition: 'deferred', sha256: null, reason: 'PSF semantics are not implemented.' }] },
    extractedMembers: 1, deferredMembers: 1, unsupportedMembers: 0, rejectedMembers: 0, extractedBytes: 100, declaredBytes: 1000 });
});
test('container closure rejects omissions, digest drift and undeclared adapter members', () => {
  const base = { schemaVersion: 1, outerSha256: outer, outerSize: 1000, outerEvidenceSha256: evidence, members: [{ name: 'payload.cab', bytes: 100, disposition: 'extracted', sha256: first, reason: null }, { name: 'payload.psf', bytes: 900, disposition: 'deferred', sha256: null, reason: 'deferred' }] };
  assert.throws(() => reconcileHistoricalContainerClosure({ ...base, members: [{ ...base.members[0], sha256: second }, base.members[1]] }, adapter), { code: 'INTEGRITY_FAILURE' });
  const requiredSecond = { ...base, members: [{ ...base.members[0] }, { name: 'payload.psf', bytes: 900, disposition: 'extracted' as const, sha256: second, reason: null }] };
  assert.throws(() => reconcileHistoricalContainerClosure(requiredSecond, adapter), { code: 'INTEGRITY_FAILURE' });
  assert.throws(() => reconcileHistoricalContainerClosure(base, { ...adapter, packageSha256: second }), { code: 'INTEGRITY_FAILURE' });
  assert.throws(() => reconcileHistoricalContainerClosure(base, { ...adapter, members: [{ ...adapter.members[0], name: 'foreign.cab' }] }), { code: 'INTEGRITY_FAILURE' });
});
