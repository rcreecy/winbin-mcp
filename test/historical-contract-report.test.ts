import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WinbinError } from '../src/errors.js';
import { contractFailureObservation } from '../src/historical-contract-report.js';
import { historicalContractUrls, historicalScriptUrls, h0HeldOutUrls, historicalWindows10SearchUrls } from '../src/historical-source.js';

test('contract failure receipt retains only numeric observed status and local typed code', () => {
  const value = contractFailureObservation(new WinbinError('UPSTREAM_UNAVAILABLE', 'private upstream body/path/token', {
    httpStatus: 503, cookie: 'private-secret', location: 'https://foreign.invalid/private', body: 'private-data',
  }), historicalContractUrls[0]!);
  assert.equal(value.httpStatus, 503); assert.equal(value.code, 'UPSTREAM_UNAVAILABLE');
  assert.equal(value.url, historicalContractUrls[0]); assert.equal(Number.isFinite(Date.parse(value.observedAt)), true);
  assert.deepEqual(Object.keys(value).sort(), ['code', 'httpStatus', 'observedAt', 'url']);
  assert.doesNotMatch(JSON.stringify(value), /private|cookie|location|body|secret/);
});
test('contract failure receipt leaves unobserved or malformed status unknown without guessing', () => {
  for (const status of [undefined, null, 0, 99, 600, 503.5, '503', {}, NaN, Infinity]) {
    const value = contractFailureObservation(new WinbinError('NETWORK_FAILURE', 'private', { httpStatus: status }), historicalContractUrls[1]!);
    assert.equal(value.httpStatus, null); assert.equal(value.code, 'NETWORK_FAILURE');
  }
  assert.equal(contractFailureObservation(new Error('HTTP 404 private'), historicalContractUrls[0]!).httpStatus, null);
  assert.equal(contractFailureObservation(new Error('private'), historicalContractUrls[0]!).code, 'INTERNAL');
  assert.throws(() => contractFailureObservation(new Error(), 'https://foreign.invalid/private'), { code: 'INVALID_INPUT' });
});

test('new fixed script profile failures retain status without losing the capture report', () => {
  for (const url of historicalScriptUrls) {
    const value = contractFailureObservation(new WinbinError('UPSTREAM_UNAVAILABLE', 'private', { httpStatus: 503 }), url);
    assert.equal(value.url, url); assert.equal(value.code, 'UPSTREAM_UNAVAILABLE'); assert.equal(value.httpStatus, 503);
  }
});

test('held-out metadata failures retain redirect status only for the frozen locations', () => {
  for (const url of h0HeldOutUrls) {
    const error = new WinbinError('UPSTREAM_UNAVAILABLE', 'private redirect', { httpStatus: 302, location: 'https://foreign.invalid' });
    const value = contractFailureObservation(error, url);
    assert.equal(value.url, url);
    assert.equal(value.httpStatus, 302);
    assert.doesNotMatch(JSON.stringify(value), /foreign|private/);
    assert.throws(() => contractFailureObservation(error, url + '#changed'), { code: 'INVALID_INPUT' });
  }
});

test('Windows 10 historical-search failures retain only bounded typed fields', () => {
  const url = historicalWindows10SearchUrls[0]!;
  const value = contractFailureObservation(new WinbinError('UPSTREAM_UNAVAILABLE', 'private upstream body/path/token', {
    httpStatus: 503, cookie: 'private-secret', location: 'https://foreign.invalid/private', body: 'private-data',
  }), url);
  assert.equal(value.url, url); assert.equal(value.code, 'UPSTREAM_UNAVAILABLE'); assert.equal(value.httpStatus, 503);
  assert.equal(Number.isFinite(Date.parse(value.observedAt)), true);
  assert.deepEqual(Object.keys(value).sort(), ['code', 'httpStatus', 'observedAt', 'url']);
  assert.doesNotMatch(JSON.stringify(value), /private|cookie|location|body|secret/);
  assert.throws(() => contractFailureObservation(new Error('private'), `${url}&changed=1`), { code: 'INVALID_INPUT' });
});
