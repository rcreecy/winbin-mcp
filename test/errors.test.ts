import assert from 'node:assert/strict';
import test from 'node:test';
import { WinbinError } from '../src/errors.js';

test('errors serialize a bounded contract without stack paths', () => {
  assert.deepEqual(new WinbinError('INTEGRITY_FAILURE', 'Digest mismatch').toJSON(), {
    code: 'INTEGRITY_FAILURE', message: 'Digest mismatch', retryable: false,
  });
  assert.equal(new WinbinError('NETWORK_FAILURE', 'Transfer failed').toJSON().retryable, true);
});
