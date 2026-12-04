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
import { createH0Capture, createH0FollowupCapture, h0Budget, h0Urls, h0FollowupUrls, h0FollowupBudget } from '../src/historical-source.js';
import { WinbinError } from '../src/errors.js';

const code = (value: string) => (error: unknown) => error instanceof WinbinError && error.code === value;
function transport(t: TestContext, options: { address?: string; status?: number; headers?: Record<string, string>; chunks?: readonly Buffer[]; interrupt?: boolean } = {}) {
  let calls = 0;
  let seen: RequestOptions | undefined;
  t.mock.method(dns, 'lookup', async () => ({ address: options.address ?? '13.107.4.50', family: 4 }));
  t.mock.method(https, 'request', (_url: URL, settings: RequestOptions, callback: (response: IncomingMessage) => void) => {
    calls++; seen = settings;
    const req = new EventEmitter() as EventEmitter & { end(): void };
    req.end = () => queueMicrotask(() => {
      const response = new PassThrough();
      Object.assign(response, { statusCode: options.status ?? 200,
        headers: options.headers ?? { 'content-type': 'text/html; charset=utf-8' } });
      callback(response as unknown as IncomingMessage);
      if (response.destroyed) return;
      for (const chunk of options.chunks ?? [Buffer.from('<html>synthetic</html>')]) response.write(chunk);
      if (options.interrupt) response.destroy(new Error('private-path-secret'));
      else response.end();
    });
    return req;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  return { calls: () => calls, seen: () => seen };
}

test('H0 admits only exact frozen metadata URLs before DNS and never repeats a location', async t => {
  const network = transport(t);
  const capture = createH0Capture();
  for (const value of ['https://localhost/', `${h0Urls[0]}?token=private`,
    'https://www.catalog.update.microsoft.com/DownloadDialog.aspx',
    'https://catalog.sf.dl.delivery.mp.microsoft.com/package.cab', `${h0Urls[0]}#fragment`]) {
    await assert.rejects(capture.get(value), code('INVALID_INPUT'));
  }
  assert.equal(network.calls(), 0);
  const result = await capture.get(h0Urls[0]!);
  assert.equal(result.bytes.toString(), '<html>synthetic</html>');
  assert.equal(network.seen()?.method, 'GET');
  assert.equal(network.seen()?.agent, false);
  assert.equal((network.seen()?.headers as Record<string, string>)['Accept-Encoding'], 'identity');
  assert.equal((network.seen()?.headers as Record<string, string>).Authorization, undefined);
  await assert.rejects(capture.get(h0Urls[0]!), code('RESOURCE_LIMIT'));
  assert.equal(capture.summary().requests, 1);
});

test('H0 refuses private DNS and sanitizes lookup exceptions without an HTTPS start', async t => {
  const network = transport(t, { address: '127.0.0.1' });
  const capture = createH0Capture();
  await assert.rejects(capture.get(h0Urls[0]!), code('NETWORK_FAILURE'));
  await assert.rejects(capture.get(h0Urls[1]!), code('RESOURCE_LIMIT'));
  assert.equal(network.calls(), 0);
  assert.equal(capture.summary().stopped, true);
});

test('H0 never follows redirects or retries throttling/status failures', async t => {
  for (const status of [302, 429, 503]) await t.test(String(status), async child => {
    const network = transport(child, { status, headers: { location: 'https://localhost/private-secret' } });
    const capture = createH0Capture();
    await assert.rejects(capture.get(h0Urls[0]!), code(status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_UNAVAILABLE'));
    await assert.rejects(capture.get(h0Urls[1]!), code('RESOURCE_LIMIT'));
    assert.equal(network.calls(), 1);
  });
});

test('H0 rejects payload/encoded/oversized/interrupted responses and preserves safe failures', async t => {
  for (const [label, options, expected] of [
    ['payload', { headers: { 'content-type': 'application/octet-stream' } }, 'UNSUPPORTED'],
    ['encoded', { headers: { 'content-type': 'text/html', 'content-encoding': 'gzip' } }, 'UNSUPPORTED'],
    ['declared', { headers: { 'content-type': 'text/html', 'content-length': String(h0Budget.maxResponseBytes + 1) } }, 'RESOURCE_LIMIT'],
    ['streamed', { chunks: [Buffer.alloc(h0Budget.maxResponseBytes), Buffer.from('x')] }, 'RESOURCE_LIMIT'],
    ['short', { headers: { 'content-type': 'text/html', 'content-length': '999' } }, 'INTEGRITY_FAILURE'],
    ['interrupted', { interrupt: true }, 'NETWORK_FAILURE'],
  ] as const) await t.test(label, async child => {
    transport(child, options);
    const capture = createH0Capture();
    await assert.rejects(capture.get(h0Urls[0]!), error => {
      assert.ok(code(expected)(error));
      assert.ok(!(error as Error).message.includes('private-path-secret')); return true;
    });
    assert.equal(capture.summary().stopped, true);
  });
});

test('H0 serializes even after HTTPS starts and accounts aggregate response bytes', async t => {
  const network = transport(t, { chunks: [Buffer.alloc(h0Budget.maxResponseBytes)] });
  const capture = createH0Capture();
  const first = capture.get(h0Urls[0]!);
  await assert.rejects(capture.get(h0Urls[1]!), code('RESOURCE_LIMIT'));
  await first;
  for (const url of h0Urls.slice(1, 5)) await capture.get(url);
  assert.equal(capture.summary().receivedBytes, h0Budget.maxBytes);
  await assert.rejects(capture.get(h0Urls[5]!), code('RESOURCE_LIMIT'));
  assert.equal(network.calls(), 5);
});

test('separate followup profile permits only four frozen GETs under its own eight-MiB cap', async t => {
  const network = transport(t, { chunks: [Buffer.alloc(2 * 1024 * 1024)] });
  const capture = createH0FollowupCapture();
  await assert.rejects(capture.get(h0Urls[0]!), code('INVALID_INPUT'));
  for (const url of h0FollowupUrls) await capture.get(url);
  assert.equal(capture.summary().requests, 4);
  assert.equal(capture.summary().receivedBytes, h0FollowupBudget.maxBytes);
  assert.equal(network.calls(), 4);
  assert.equal(network.seen()?.agent, false);
  await assert.rejects(capture.get(h0FollowupUrls[0]!), code('RESOURCE_LIMIT'));
  await assert.rejects(createH0Capture().get(h0FollowupUrls[0]!), code('INVALID_INPUT'));
});
