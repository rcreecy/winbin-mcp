import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import type { RequestOptions } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { download } from '../src/download.js';
import { WinbinError } from '../src/errors.js';

const origin = 'https://msdl.microsoft.com/download/symbols/example.dll/123456781000/example.dll';

interface Reply {
  status?: number;
  headers?: Record<string, string>;
  chunks?: Buffer[];
  interrupted?: boolean;
  waitForAbort?: boolean;
}

function transport(t: TestContext, replies: Reply[], address = '13.107.4.50') {
  const seen: { url: URL; options: RequestOptions }[] = [];
  const responses: PassThrough[] = [];
  const resolver = t.mock.method(dns, 'lookup', async () => ({ address, family: 4 }));
  t.mock.method(https, 'request', (url: URL, options: RequestOptions, callback: (response: IncomingMessage) => void) => {
    seen.push({ url, options });
    const reply = replies.shift();
    assert.ok(reply, 'No unexpected request may reach the network');
    const req = new EventEmitter() as EventEmitter & { end(): void };
    req.end = () => {
      if (reply.waitForAbort) {
        options.signal?.addEventListener('abort', () => req.emit('error', new Error('aborted')), { once: true });
        return;
      }
      queueMicrotask(() => {
        const response = new PassThrough();
        Object.assign(response, { statusCode: reply.status ?? 200, headers: reply.headers ?? {} });
        responses.push(response);
        callback(response as unknown as IncomingMessage);
        if (response.destroyed) return;
        for (const chunk of reply.chunks ?? []) response.write(chunk);
        if (reply.interrupted) response.destroy(new Error('connection reset'));
        else response.end();
      });
    };
    return req;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  return { seen, responses, resolver };
}

function hasCode(code: string) {
  return (error: unknown) => error instanceof WinbinError && error.code === code;
}

test('download pins the validated public IPv4 address and bounds an unlengthened body', async t => {
  const { seen, resolver } = transport(t, [{ chunks: [Buffer.from('a'), Buffer.from('bc')] }]);
  assert.equal((await download(origin, 3)).toString(), 'abc');
  assert.equal(resolver.mock.callCount(), 1);
  assert.equal(seen.length, 1);
  const options = seen[0]!.options;
  assert.equal(options.family, 4);
  assert.equal((options.headers as Record<string, string>)['Accept-Encoding'], 'identity');
  assert.ok(options.signal instanceof AbortSignal);
  assert.ok(options.lookup);
  let pinned: unknown[] = [];
  options.lookup('ignored.example', {}, (...values: unknown[]) => { pinned = values; });
  assert.deepEqual(pinned, [null, '13.107.4.50', 4]);
});

test('DNS failures are typed and do not initiate a request', async t => {
  const { seen, resolver } = transport(t, []);
  resolver.mock.mockImplementation(async () => { throw new Error('private resolver detail'); });
  syncBuiltinESMExports();
  await assert.rejects(download(origin, 10), error => hasCode('NETWORK_FAILURE')(error) &&
    !(error as Error).message.includes('private resolver detail'));
  assert.equal(seen.length, 0);
});

test('private DNS destination fails before any request', async t => {
  const { seen } = transport(t, [], '127.0.0.1');
  await assert.rejects(download(origin, 10), hasCode('NETWORK_FAILURE'));
  assert.equal(seen.length, 0);
});

test('allowed redirects are re-resolved and disallowed origins are never requested', async t => {
  const { seen, resolver, responses } = transport(t, [
    { status: 302, headers: { location: origin } },
    { status: 302, headers: { location: 'https://localhost/private' } },
  ]);
  await assert.rejects(download(origin, 10), hasCode('INVALID_INPUT'));
  assert.equal(seen.length, 2);
  assert.equal(resolver.mock.callCount(), 2);
  assert.ok(responses.every(response => response.destroyed));
  assert.ok(seen.every(entry => entry.url.hostname === 'msdl.microsoft.com'));
});

test('redirect loops stop after four requests', async t => {
  const { seen } = transport(t, Array.from({ length: 4 }, () => ({ status: 302, headers: { location: origin } })));
  await assert.rejects(download(origin, 10), hasCode('RESOURCE_LIMIT'));
  assert.equal(seen.length, 4);
});

test('malformed upstream redirect returns a safe typed error', async t => {
  const { seen } = transport(t, [{ status: 302, headers: { location: 'https://[' } }]);
  await assert.rejects(download(origin, 10), hasCode('INVALID_INPUT'));
  assert.equal(seen.length, 1);
});

for (const [status, code] of [[404, 'UPSTREAM_UNAVAILABLE'], [429, 'RATE_LIMITED'], [500, 'UPSTREAM_UNAVAILABLE']] as const) {
  test(`HTTP ${status} returns ${code} without returning response bytes`, async t => {
    const { responses } = transport(t, [{ status, chunks: [Buffer.from('untrusted body')] }]);
    await assert.rejects(download(origin, 10), hasCode(code));
    assert.ok(responses[0]!.destroyed);
  });
}

test('declared and streamed byte limits both reject before returning bytes', async t => {
  const { responses } = transport(t, [
    { headers: { 'content-length': '11' }, chunks: [Buffer.from('a')] },
    { chunks: [Buffer.from('12345'), Buffer.from('678901')] },
  ]);
  await assert.rejects(download(origin, 10), hasCode('RESOURCE_LIMIT'));
  await assert.rejects(download(origin, 10), hasCode('RESOURCE_LIMIT'));
  assert.ok(responses.every(response => response.destroyed));
});

test('encoded responses and interrupted transfers never return partial bytes', async t => {
  transport(t, [
    { headers: { 'content-encoding': 'gzip' } },
    { headers: { 'content-length': '10' }, chunks: [Buffer.from('partial')], interrupted: true },
  ]);
  await assert.rejects(download(origin, 10), hasCode('UNSUPPORTED'));
  await assert.rejects(download(origin, 10), hasCode('NETWORK_FAILURE'));
});

test('request deadline aborts an unfinished request with a typed failure', async t => {
  transport(t, [{ waitForAbort: true }]);
  // AbortSignal.timeout is unrefed; keep the test process alive until its bounded deadline.
  const keepAlive = setInterval(() => {}, 1000);
  try { await assert.rejects(download(origin, 10, 20), hasCode('NETWORK_FAILURE')); }
  finally { clearInterval(keepAlive); }
});

test('DNS deadline fails without issuing an HTTPS request', async t => {
  const { seen, resolver } = transport(t, []);
  resolver.mock.mockImplementation(() => new Promise<never>(() => {}));
  syncBuiltinESMExports();
  const keepAlive = setInterval(() => {}, 1000);
  try { await assert.rejects(download(origin, 10, 20), hasCode('NETWORK_FAILURE')); }
  finally { clearInterval(keepAlive); }
  assert.equal(seen.length, 0);
});
