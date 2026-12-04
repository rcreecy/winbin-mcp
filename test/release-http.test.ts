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
import { WinbinError } from '../src/errors.js';
import { publisherAssetRead, releaseAssetRedirect, releaseRead } from '../src/release-http.js';

const asset = '/repos/rcreecy/winbin-mcp/releases/assets/123';
const metadata = '/repos/rcreecy/winbin-mcp/releases/tags/data-1';
const redirect = 'https://release-assets.githubusercontent.com/github-production-release-asset/1480954989/12345678-1234-1234-1234-123456789abc?sp=r&sr=b&spr=https&sig=synthetic&jwt=synthetic';
const code = (expected: string) => (error: unknown) => error instanceof WinbinError && error.code === expected && !error.message.includes('synthetic');
interface Reply { status?: number; headers?: Record<string, string>; bytes?: Buffer[]; interrupt?: boolean; hold?: boolean }
function wire(t: TestContext, replies: Reply[], addresses = ['20.60.1.1', '20.60.1.2']) {
  const seen: Array<{ url: URL; options: RequestOptions }> = [];
  t.mock.method(dns, 'lookup', async () => ({ address: addresses.shift() ?? '20.60.1.1', family: 4 }));
  t.mock.method(https, 'request', (url: URL, options: RequestOptions, callback: (response: IncomingMessage) => void) => {
    seen.push({ url, options }); const reply = replies.shift(); assert.ok(reply, 'no unexpected network');
    const req = new EventEmitter() as EventEmitter & { end(): void };
    options.signal?.addEventListener('abort', () => req.emit('error', new Error('synthetic deadline')), { once: true });
    req.end = () => queueMicrotask(() => {
      const response = new PassThrough(); Object.assign(response, { statusCode: reply.status ?? 200, headers: reply.headers ?? {} });
      callback(response as unknown as IncomingMessage); if (response.destroyed || reply.hold) return;
      for (const bytes of reply.bytes ?? [Buffer.from('{}')]) response.write(bytes);
      if (reply.interrupt) response.destroy(new Error('synthetic secret')); else response.end();
    }); return req;
  });
  syncBuiltinESMExports(); t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); }); return seen;
}

test('release routes, transfer limits and entity tags reject arbitrary caller locations before DNS', async t => {
  const seen = wire(t, []);
  for (const path of ['https://localhost/private', metadata + '?q=1', metadata + '\n', metadata.replace('data-1', 'latest'),
    metadata.replace('rcreecy', 'other'), '/repos/rcreecy/winbin-mcp/releases/assets/0']) {
    await assert.rejects(releaseRead(path, 10), code('INVALID_INPUT'));
  }
  await assert.rejects(releaseRead(metadata, 2 * 1024 * 1024 + 1), code('INVALID_INPUT'));
  await assert.rejects(releaseRead(metadata, 10, 'injected\r\nheader'), code('INVALID_INPUT'));
  await assert.rejects(releaseRead(asset, 10, '"etag"'), code('INVALID_INPUT'));
  assert.equal(seen.length, 0);
});
test('release redirect binds exact repository, host and read-only signed query', () => {
  assert.equal(releaseAssetRedirect(redirect).href, redirect);
  for (const value of [redirect.replace('1480954989', '1'), redirect.replace('https:', 'http:'), redirect + '&sig=duplicate',
    redirect + '&unknown=1', redirect.replace('sp=r', 'sp=rw'), redirect.replace('sr=b', 'sr=c'), redirect.replace('spr=https', 'spr=http'),
    redirect.replace('https://', 'https://caller:secret@'), redirect + '#fragment', redirect.replace('release-assets.', 'other.')]) {
    assert.throws(() => releaseAssetRedirect(value), code('INTEGRITY_FAILURE'));
  }
});
test('release reads never inherit credentials and pin each public redirect hop', async t => {
  const seen = wire(t, [{ status: 302, headers: { location: redirect } }, { bytes: [Buffer.from('abc')] }]);
  assert.equal((await releaseRead(asset, 3)).bytes.toString(), 'abc'); assert.equal(seen.length, 2);
  for (const hop of seen) {
    const headers = hop.options.headers as Record<string, string>;
    assert.equal(headers.Authorization, undefined); assert.equal(headers.Cookie, undefined); assert.equal(hop.options.agent, false);
    assert.equal(headers['Accept-Encoding'], 'identity');
    let resolved: unknown[] = []; hop.options.lookup!('ignored', {}, (...values: unknown[]) => { resolved = values; });
    assert.equal(resolved[1], hop === seen[0] ? '20.60.1.1' : '20.60.1.2');
  }
  assert.equal(seen[0]!.options.signal, seen[1]!.options.signal);
  assert.equal((seen[1]!.options.headers as Record<string, string>)['X-GitHub-Api-Version'], undefined);
});
test('conditional responses require a supplied bounded ETag', async t => {
  const seen = wire(t, [{ status: 304 }, { status: 304 }, { headers: { etag: 'W/"new"' } }]);
  const response = await releaseRead(metadata, 10, '"old"'); assert.equal(response.status, 304); assert.equal(response.bytes.length, 0);
  assert.equal((seen[0]!.options.headers as Record<string, string>)['If-None-Match'], '"old"');
  await assert.rejects(releaseRead(metadata, 10), code('UPSTREAM_UNAVAILABLE'));
  assert.equal((await releaseRead(metadata, 10)).etag, 'W/"new"');
});
test('private DNS on either hop and repeated redirects fail closed', async t => {
  await t.test('first hop', async child => {
    const seen = wire(child, [], ['127.0.0.1']); await assert.rejects(releaseRead(metadata, 10), code('NETWORK_FAILURE')); assert.equal(seen.length, 0);
  });
  await t.test('redirect hop', async child => {
    const seen = wire(child, [{ status: 302, headers: { location: redirect } }], ['20.60.1.1', '10.1.1.1']);
    await assert.rejects(releaseRead(asset, 10), code('NETWORK_FAILURE')); assert.equal(seen.length, 1);
  });
  await t.test('repeated redirect', async child => {
    const seen = wire(child, [{ status: 302, headers: { location: redirect } }, { status: 302, headers: { location: redirect } }]);
    await assert.rejects(releaseRead(asset, 10), code('UPSTREAM_UNAVAILABLE')); assert.equal(seen.length, 2);
  });
});
test('release responses enforce declared/stream bounds, encoding, length and interruption', async t => {
  for (const [reply, expected] of [
    [{ headers: { 'content-length': '11' } }, 'RESOURCE_LIMIT'], [{ bytes: [Buffer.alloc(11)] }, 'RESOURCE_LIMIT'],
    [{ headers: { 'content-encoding': 'gzip' } }, 'RESOURCE_LIMIT'], [{ headers: { 'content-length': '3' } }, 'INTEGRITY_FAILURE'],
    [{ interrupt: true }, 'NETWORK_FAILURE'], [{ status: 429 }, 'RATE_LIMITED'], [{ status: 404 }, 'UPSTREAM_UNAVAILABLE'],
  ] as Array<[Reply, string]>) await t.test(expected, async child => {
    wire(child, [reply]); await assert.rejects(releaseRead(metadata, 10), code(expected));
  });
});
test('release DNS deadline does not initiate HTTP', async t => {
  const seen = wire(t, []);
  const nativeTimeout = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', () => nativeTimeout(20));
  t.mock.method(dns, 'lookup', async () => new Promise(() => {})); syncBuiltinESMExports();
  const keepAlive = setInterval(() => {}, 100); t.after(() => clearInterval(keepAlive));
  await assert.rejects(releaseRead(metadata, 10), code('NETWORK_FAILURE')); assert.equal(seen.length, 0);
});

test('publisher asset reads authenticate only the first hop and never contaminate consumer requests', async t => {
  const previous = process.env.GH_TOKEN; process.env.GH_TOKEN = 'synthetic-environment-token';
  t.after(() => { if (previous === undefined) delete process.env.GH_TOKEN; else process.env.GH_TOKEN = previous; });
  const seen = wire(t, [{ status: 302, headers: { location: redirect } }, { bytes: [Buffer.from('abc')] }, { bytes: [Buffer.from('abc')] }]);
  assert.equal((await publisherAssetRead('123', 3, 'synthetic-publisher-token')).toString(), 'abc');
  assert.equal((await releaseRead(asset, 3)).bytes.toString(), 'abc');
  const headers = seen.map(hop => hop.options.headers as Record<string, string>);
  assert.equal(headers[0]!.Authorization, 'Bearer synthetic-publisher-token');
  for (const index of [1, 2]) { assert.equal(headers[index]!.Authorization, undefined); assert.equal(headers[index]!.Cookie, undefined); }
  assert.equal(headers[1]!['X-GitHub-Api-Version'], undefined); assert.equal(headers[0]!.Accept, 'application/octet-stream');
  assert.equal(seen[0]!.options.signal, seen[1]!.options.signal);
});

test('publisher asset arguments are bounded before DNS and consumer policy remains unchanged', async t => {
  const seen = wire(t, []);
  for (const [id, maximum, credential] of [['../123', 1, 'valid'], ['0', 1, 'valid'], ['123', 0, 'valid'], ['123', 2097153, 'valid'],
    ['123', 1, ''], ['123', 1, 'bad\r\nheader'], ['123', 1, 'x'.repeat(4097)]] as const) {
    await assert.rejects(publisherAssetRead(id, maximum, credential), code('INVALID_INPUT'));
  }
  await assert.rejects(releaseRead('/repos/rcreecy/winbin-mcp/immutable-releases', 4096), code('INVALID_INPUT'));
  assert.equal(seen.length, 0);
});

test('publisher redirect refuses foreign storage before credentials can reach it', async t => {
  const seen = wire(t, [{ status: 302, headers: { location: redirect.replace('1480954989', '99') } }]);
  await assert.rejects(publisherAssetRead('123', 3, 'synthetic-token'), code('INTEGRITY_FAILURE'));
  assert.equal(seen.length, 1);
});

test('publisher asset deadline covers a stalled redirected response', async t => {
  const controller = new AbortController();
  t.mock.method(AbortSignal, 'timeout', (milliseconds: number) => { assert.equal(milliseconds, 15000); return controller.signal; });
  const seen = wire(t, [{ status: 302, headers: { location: redirect } }, { hold: true }]);
  const pending = publisherAssetRead('123', 3, 'synthetic-token');
  await new Promise(resolve => setImmediate(resolve)); assert.equal(seen.length, 2);
  controller.abort(); await assert.rejects(pending, code('NETWORK_FAILURE'));
});
