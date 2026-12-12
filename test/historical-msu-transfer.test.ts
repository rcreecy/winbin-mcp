import assert from 'node:assert/strict';
import test from 'node:test';
import { requireExactMsuResponse } from '../src/historical-msu-transfer.js';
import { WinbinError } from '../src/errors.js';

test('exact MSU transfer requires an unencoded full response of the reviewed length', () => {
  const length = '768099976';
  const exact = { 'content-length': length };
  requireExactMsuResponse(200, exact, Number(length));
  requireExactMsuResponse(200, { ...exact, 'content-encoding': 'identity' }, Number(length));
  const refusal = (status: number, headers: Parameters<typeof requireExactMsuResponse>[1], code: string) => {
    assert.throws(() => requireExactMsuResponse(status, headers, Number(length)),
      error => error instanceof WinbinError && error.code === code && !error.message.includes('secret'));
  };
  refusal(307, { ...exact, location: 'https://secret.example' }, 'UPSTREAM_UNAVAILABLE');
  refusal(206, exact, 'UPSTREAM_UNAVAILABLE');
  refusal(200, { ...exact, 'content-range': 'bytes 0-5/768099976' }, 'UNSUPPORTED');
  refusal(200, { ...exact, 'transfer-encoding': 'chunked' }, 'UNSUPPORTED');
  refusal(200, { ...exact, 'content-encoding': 'gzip' }, 'UNSUPPORTED');
  refusal(200, {}, 'INTEGRITY_FAILURE');
  refusal(200, { 'content-length': '768099977' }, 'INTEGRITY_FAILURE');
});
