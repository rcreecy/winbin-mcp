import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyHistoricalCapability } from '../src/historical-capability.js';

const base = { memberName: 'payload.psf', kind: 'psf' as const, inputSha256: 'a'.repeat(64), inputBytes: 4096, profileId: 'psf-transform-v0', profileVersion: 0, observedFailure: 'No bounded transform decoder is implemented.' };

test('historical capability boundaries preserve explicit non-semantic PSF disposition', () => {
  assert.deepEqual(classifyHistoricalCapability(base), { ...base, disposition: 'unsupported', semanticExtraction: false, extractedFields: [], reacquisitionRequired: true, execution: 'none' });
});

test('historical capability boundaries classify each unresolved member class with fixed profiles', () => {
  const cases = [
    ['aggregated-metadata.cab', 'aggregated-metadata-cab', 'cab-semantic-metadata-v0', 'unsupported'],
    ['servicingstack.cab', 'ssu-cab', 'cab-semantic-ssu-v0', 'deferred'],
    ['wsusscan.cab', 'wsusscan-cab', 'cab-semantic-wsusscan-v0', 'deferred'],
    ['install.wim', 'servicing-wim', 'wim-semantic-v0', 'deferred'],
  ] as const;
  for (const [memberName, kind, profileId, disposition] of cases) {
    const result = classifyHistoricalCapability({ ...base, memberName, kind, profileId });
    assert.equal(result.disposition, disposition);
    assert.equal(result.semanticExtraction, false);
    assert.equal(result.reacquisitionRequired, true);
  }
});

test('historical capability boundaries reject profile drift, malformed identity and extra fields', () => {
  assert.throws(() => classifyHistoricalCapability({ ...base, profileId: 'psf-transform-v1' }), { code: 'INVALID_INPUT' });
  assert.throws(() => classifyHistoricalCapability({ ...base, inputSha256: 'not-a-digest' }), { code: 'INVALID_INPUT' });
  assert.throws(() => classifyHistoricalCapability({ ...base, extra: true }), { code: 'INVALID_INPUT' });
});
