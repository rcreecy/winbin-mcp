import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import https from 'node:https';
import type { RequestOptions } from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { attestationBundleUrl, decodeSnappyBundle, downloadAttestationBundle } from '../src/attestation-source.js';
import { WinbinError } from '../src/errors.js';

const location = 'https://tmaproduction.blob.core.windows.net/attestations/1480954989/2026/12/03/123.json.sn?sp=r&sr=b&spr=https&sig=synthetic';
const code = (expected: string) => (error: unknown) => error instanceof WinbinError && error.code === expected && !error.message.includes('synthetic');

test('raw Snappy decodes literals, all offset widths and overlapping copies', () => {
  assert.equal(decodeSnappyBundle(Buffer.from([2, 4, 123, 125])).toString(), '{}');
  assert.equal(decodeSnappyBundle(Buffer.from([5, 0, 97, 1, 1])).toString(), 'aaaaa');
  for (const tail of [[14, 2, 0], [15, 2, 0, 0, 0]]) {
    assert.equal(decodeSnappyBundle(Buffer.from([6, 4, 97, 98, ...tail])).toString(), 'ababab');
  }
  for (const extension of [[240, 60], [244, 60, 0], [248, 60, 0, 0], [252, 60, 0, 0, 0]]) {
    assert.deepEqual(decodeSnappyBundle(Buffer.from([61, ...extension, ...Buffer.alloc(61, 65)])), Buffer.alloc(61, 65));
  }
});

test('Snappy rejects truncation, illegal copies, size overflows and trailing input before JSON', () => {
  for (const value of [[], [128], [0], [1, 0], [1, 4, 97], [1, 240], [1, 1, 0], [4, 1, 1],
    [2, 0, 97], [1, 0, 97, 0], [2, 0, 97, 2, 0, 0], [255, 255, 255, 255, 31]]) {
    assert.throws(() => decodeSnappyBundle(Buffer.from(value)), code('INTEGRITY_FAILURE'));
  }
  assert.throws(() => decodeSnappyBundle(Buffer.from([129, 128, 64])), code('RESOURCE_LIMIT'));
  assert.throws(() => decodeSnappyBundle(Buffer.from([128, 8])), code('RESOURCE_LIMIT'));
  assert.throws(() => decodeSnappyBundle(Buffer.alloc(1024 * 1024 + 1)), code('RESOURCE_LIMIT'));
  assert.throws(() => decodeSnappyBundle(Buffer.from([2, 4, 123, 125]), 1), code('RESOURCE_LIMIT'));
});
function transport(t: TestContext, status = 200, headers: Record<string, string> = {}, chunks = [Buffer.from('{}')], address = '20.60.1.1', interrupt = false) {
  let calls = 0; let observed: RequestOptions | undefined;
  t.mock.method(dns, 'lookup', async () => ({ address, family: 4 }));
  t.mock.method(https, 'request', (_url: URL, options: RequestOptions, callback: (response: IncomingMessage) => void) => {
    calls++; observed = options;
    const req = new EventEmitter() as EventEmitter & { end(): void };
    req.end = () => queueMicrotask(() => {
      const response = new PassThrough(); Object.assign(response, { statusCode: status, headers });
      callback(response as unknown as IncomingMessage);
      if (response.destroyed) return;
      for (const chunk of chunks) response.write(chunk);
      if (interrupt) response.destroy(new Error('synthetic storage secret'));
      else response.end();
    });
    return req;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  return { calls: () => calls, options: () => observed };
}

test('attestation storage allows only fixed repository HTTPS read-only signed URLs', () => {
  assert.equal(attestationBundleUrl(location).href, location);
  for (const value of [location.replace('https:', 'http:'), location.replace('tmaproduction.', 'other.'),
    location.replace('1480954989', '1'), location.replace('sp=r', 'sp=rw'), location.replace('spr=https', 'spr=http'),
    location.replace('sr=b', 'sr=c'), location + '&sig=second', location + '&unexpected=1', location + '#fragment',
    location.replace('https://', 'https://user:secret@'), location.replace('/123.json.sn', '/%2f123.json.sn')]) {
    assert.throws(() => attestationBundleUrl(value), code('INVALID_INPUT'));
  }
});

test('bundle retrieval pins public DNS and sends no GitHub authorization', async t => {
  const wire = transport(t);
  assert.equal((await downloadAttestationBundle(location, 2)).toString(), '{}');
  assert.equal(wire.calls(), 1);
  const options = wire.options()!;
  assert.equal(options.family, 4); assert.ok(options.signal instanceof AbortSignal);
  const headers = options.headers as Record<string, string>;
  assert.equal(headers['Accept-Encoding'], 'identity'); assert.equal(headers.Authorization, undefined);
  let pinned: unknown[] = [];
  options.lookup!('ignored', {}, (...values: unknown[]) => { pinned = values; });
  assert.deepEqual(pinned, [null, '20.60.1.1', 4]);
});

test('private DNS is rejected before requesting a signed bundle', async t => {
  const wire = transport(t, 200, {}, [], '127.0.0.1');
  await assert.rejects(downloadAttestationBundle(location), code('NETWORK_FAILURE'));
  assert.equal(wire.calls(), 0);
});

test('attestation redirects are refused without forwarding signed query tokens', async t => {
  const wire = transport(t, 302, { location: 'https://localhost/private' });
  await assert.rejects(downloadAttestationBundle(location), code('UPSTREAM_UNAVAILABLE'));
  assert.equal(wire.calls(), 1);
});

test('declared and streamed oversized bundles are rejected', async t => {
  await t.test('declared', async child => {
    transport(child, 200, { 'content-length': '3' });
    await assert.rejects(downloadAttestationBundle(location, 2), code('RESOURCE_LIMIT'));
  });
  await t.test('streamed', async child => {
    transport(child, 200, {}, [Buffer.from('abc')]);
    await assert.rejects(downloadAttestationBundle(location, 2), code('RESOURCE_LIMIT'));
  });
});

test('encoded and interrupted responses never become accepted bundle bytes', async t => {
  await t.test('encoded', async child => {
    transport(child, 200, { 'content-encoding': 'gzip' });
    await assert.rejects(downloadAttestationBundle(location), code('UNSUPPORTED'));
  });
  await t.test('interrupted', async child => {
    transport(child, 200, {}, [Buffer.from('{')], '20.60.1.1', true);
    await assert.rejects(downloadAttestationBundle(location), code('NETWORK_FAILURE'));
  });
});

test('DNS deadline and invalid transfer caps fail before HTTP', async t => {
  const wire = transport(t);
  t.mock.method(dns, 'lookup', async () => new Promise(() => {})); syncBuiltinESMExports();
  const keepAlive = setInterval(() => {}, 100); t.after(() => clearInterval(keepAlive));
  await assert.rejects(downloadAttestationBundle(location, 10, 20), code('NETWORK_FAILURE'));
  await assert.rejects(downloadAttestationBundle(location, 1024 * 1024 + 1), code('INVALID_INPUT'));
  assert.equal(wire.calls(), 0);
});
