import assert from 'node:assert/strict';
import test from 'node:test';
import { projectSymbolRedirect, providerUrl, publicIPv4, redirectUrl } from '../src/download.js';

test('provider locations reject arbitrary origins, credentials, paths and encoded traversal', () => {
  const valid = 'https://msdl.microsoft.com/download/symbols/ntdll.dll/123ABC1000/ntdll.dll';
  assert.equal(providerUrl(valid).href, valid);
  for (const url of ['http://msdl.microsoft.com/download/symbols/a/1/a', 'https://localhost/a',
    valid + '?q=x', valid + '#x', valid.replace('https://', 'https://x@'),
    valid.replace('ntdll.dll/123', '%2fetc/123'), valid.replace('msdl.microsoft.com', 'msdl.microsoft.com.evil.example')]) {
    assert.throws(() => providerUrl(url));
  }
});

test('only the observed read-only symbol shard redirect is accepted; direct blob callers are rejected', () => {
  const from = providerUrl('https://msdl.microsoft.com/download/symbols/example.dll/123456781000/example.dll');
  const blob = `https://vsblobprodscussu5shard26.blob.core.windows.net/b-${'a'.repeat(32)}/${'A'.repeat(66)}.blob?sp=r&sig=synthetic`;
  assert.equal(redirectUrl(blob, from).href, blob);
  const pdbBlob = blob.replace('shard26', 'shard83');
  assert.equal(redirectUrl(pdbBlob, from).href, pdbBlob);
  const updateAgentBlob = blob.replace('shard26', 'shard38');
  assert.equal(redirectUrl(updateAgentBlob, from).href, updateAgentBlob);
  assert.throws(() => providerUrl(updateAgentBlob));
  assert.throws(() => redirectUrl(updateAgentBlob.replace('sp=r', 'sp=rw'), from));
  assert.throws(() => providerUrl(blob));
  for (const value of [blob.replace('shard26', 'shard27'), blob.replace('shard26', 'shard84'), blob.replace('sp=r', 'sp=rw'),
    blob + '&sig=duplicate', blob + '&unknown=value', blob.replace('https:', 'http:'),
    blob.replace('/b-', '/private/b-'), blob.replace('https://', 'https://caller:secret@')]) {
    assert.throws(() => redirectUrl(value, from));
  }
});

test('nonpublic destinations fail closed including IPv6 and mapped addresses', () => {
  for (const address of ['0.0.0.0', '10.1.1.1', '127.0.0.1', '100.64.0.1', '169.254.1.1',
    '172.16.1.1', '192.168.1.1', '192.0.0.1', '198.18.1.1', '198.51.100.1', '203.0.113.1',
    '224.0.0.1', '255.255.255.255', '::1', '::ffff:127.0.0.1', 'invalid']) {
    assert.equal(publicIPv4(address), false, address);
  }
  assert.equal(publicIPv4('13.107.4.50'), true);
});

test('symbol redirect diagnostics preserve numeric status and omit URL and query values', () => {
  const initial = providerUrl('https://msdl.microsoft.com/download/symbols/test.pdb/123A/test.pdb');
  assert.deepEqual(projectSymbolRedirect(200, undefined, initial), { statusCode: 200, redirect: null });
  assert.equal(projectSymbolRedirect(302, undefined, initial).redirect?.reason, 'MISSING_LOCATION');
  const location = 'https://vsblobprodexample.blob.core.windows.net/b-' + 'a'.repeat(32) + '/' + 'A'.repeat(66) + '.blob?sig=private-value&sp=r';
  const projected = projectSymbolRedirect(302, location, initial);
  assert.deepEqual(projected, { statusCode: 302, redirect: { policy: 'refused', expectedBlobHost: 'vsblobprodexample.blob.core.windows.net',
    knownBlobPath: true, knownBlobHost: false, reason: 'LOCATION_PROJECTED' } });
  assert.doesNotMatch(JSON.stringify(projected), /private-value|sig=|\.blob\?/);
});
