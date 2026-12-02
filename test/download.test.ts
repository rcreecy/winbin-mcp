import assert from 'node:assert/strict';
import test from 'node:test';
import { providerUrl, publicIPv4 } from '../src/download.js';

test('provider locations reject arbitrary origins, credentials, paths and encoded traversal', () => {
  const valid = 'https://msdl.microsoft.com/download/symbols/ntdll.dll/123ABC1000/ntdll.dll';
  assert.equal(providerUrl(valid).href, valid);
  for (const url of ['http://msdl.microsoft.com/download/symbols/a/1/a', 'https://localhost/a',
    valid + '?q=x', valid + '#x', valid.replace('https://', 'https://x@'),
    valid.replace('ntdll.dll/123', '%2fetc/123'), valid.replace('msdl.microsoft.com', 'msdl.microsoft.com.evil.example')]) {
    assert.throws(() => providerUrl(url));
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
