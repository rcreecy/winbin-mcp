import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import dns from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import https from 'node:https';
import type { RequestOptions } from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { createH0Capture, createM3ReleaseHistoryCapture, createH0FollowupCapture, createHistoricalContractCapture, historicalContractUrls, historicalContractBudget,
  createHistoricalDialogCapture, historicalDialogUrls, historicalDialogBudget, createHistoricalScriptCapture, historicalScriptUrls,
  historicalScriptBudget, createHistoricalResearchCapture, historicalResearchUrls, historicalResearchBudget,
  createHistoricalResearchTailCapture, historicalResearchTailUrls, historicalResearchTailBudget,
  createHistoricalWuaResearchCapture, historicalWuaResearchUrls, historicalWuaResearchBudget,
  createHistoricalCatalogDetailResearchCapture, historicalCatalogDetailResearchUrls, historicalCatalogDetailResearchBudget,
  createHistoricalCatalogCandidateDetailCapture, historicalCatalogCandidateDetailUrls, historicalCatalogCandidateDetailBudget,
  createHistoricalCatalogDialogPostCapture, historicalCatalogDialogPostUrl, historicalCatalogDialogPostBody, historicalCatalogDialogPostUpdateId, historicalCatalogDialogPostBudget,
  createHistoricalCatalogServerBaselineCapture, historicalCatalogServerBaselinePostBody, historicalCatalogServerBaselineUpdateId,
  historicalCatalogServerCheckpointPost, historicalCatalogServerSuccessorPost, historicalCatalogArm64SetupDuPost, historicalCatalogClient23h2LcuPost, historicalCatalogWindows10PreviewPost, historicalCatalogWindows10SsuPost,
  historicalWindows10SearchUrls, historicalWindows10SearchBudget, createHistoricalWindows10SearchCapture,
  h0Budget, h0Urls, h0FollowupUrls, h0FollowupBudget, h0HeldOutUrls, h0HeldOutBudget, createH0HeldOutCapture } from '../src/historical-source.js';
import { WinbinError } from '../src/errors.js';

const code = (value: string) => (error: unknown) => error instanceof WinbinError && error.code === value;
function transport(t: TestContext, options: { address?: string; status?: number; headers?: Record<string, string>; chunks?: readonly Buffer[]; interrupt?: boolean; hold?: boolean } = {}) {
  let calls = 0;
  let dnsCalls = 0;
  let seen: RequestOptions | undefined;
  let target: string | undefined;
  let body: Buffer | undefined;
  t.mock.method(dns, 'lookup', async () => {
    dnsCalls++;
    return { address: options.address ?? '13.107.4.50', family: 4 };
  });
  t.mock.method(https, 'request', (_url: URL, settings: RequestOptions, callback: (response: IncomingMessage) => void) => {
    calls++; seen = settings; target = _url.href;
    const req = new EventEmitter() as EventEmitter & { end(data?: string | Buffer): void };
    settings.signal?.addEventListener('abort', () => req.emit('error', new Error('private-path-secret')), { once: true });
    req.end = (data?: string | Buffer) => { body = data === undefined ? undefined : Buffer.from(data); queueMicrotask(() => {
      const response = new PassThrough();
      Object.assign(response, { statusCode: options.status ?? 200,
        headers: options.headers ?? { 'content-type': 'text/html; charset=utf-8' } });
      callback(response as unknown as IncomingMessage);
      if (response.destroyed || options.hold) return;
      for (const chunk of options.chunks ?? [Buffer.from('<html>synthetic</html>')]) response.write(chunk);
      if (options.interrupt) response.destroy(new Error('private-path-secret'));
      else response.end();
    }); };
    return req;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  return { calls: () => calls, dnsCalls: () => dnsCalls, seen: () => seen, target: () => target, body: () => body };
}

test('held-out H0 capture freezes two GETs and refuses variants before DNS', async t => {
  const network = transport(t);
  const capture = createH0HeldOutCapture();
  assert.deepEqual(h0HeldOutUrls, [
    'https://www.catalog.update.microsoft.com/Search.aspx?q=KB5041585',
    'https://learn.microsoft.com/en-us/windows/release-health/release-information',
  ]);
  assert.deepEqual(h0HeldOutBudget, { maxRequests: 2, maxBytes: 4 * 1024 * 1024, maxResponseBytes: 2 * 1024 * 1024,
    maxMilliseconds: 60_000, requestMilliseconds: 30_000 });
  await assert.rejects(capture.get(h0HeldOutUrls[0]! + '&page=2'), code('INVALID_INPUT'));
  await assert.rejects(capture.post(h0HeldOutUrls[0]!, 'updateIDs=inert'), code('INVALID_INPUT'));
  assert.equal(network.dnsCalls(), 0);
  for (const url of h0HeldOutUrls) {
    await capture.get(url);
    assert.equal(network.seen()?.method, 'GET');
    assert.equal(network.body(), undefined);
    await assert.rejects(capture.get(url), code('RESOURCE_LIMIT'));
  }
  assert.equal(network.calls(), 2);
});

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

test('contract preparation has exactly two frozen locations and no H0 or arbitrary URI scope', async t => {
  const network = transport(t), capture = createHistoricalContractCapture();
  assert.deepEqual(historicalContractUrls, ['https://www.catalog.update.microsoft.com/Script/CommonTypes.js?7', 'https://www.catalog.update.microsoft.com/DownloadDialog.aspx']);
  const lookup = t.mock.method(dns, 'lookup', async () => { assert.fail('Disallowed profile URLs must not resolve.'); }); syncBuiltinESMExports();
  for (const url of [...h0Urls, ...h0FollowupUrls, historicalContractUrls[0]!.replace('?7', '?8'), historicalContractUrls[1]! + '?id=123',
    'https://www.catalog.update.microsoft.com/Script/CommonTypes.js?7#fragment', 'https://catalog.sf.dl.delivery.mp.microsoft.com/package.cab']) {
    await assert.rejects(capture.get(url), code('INVALID_INPUT'));
  }
  for (const url of historicalContractUrls) {
    await assert.rejects(createH0Capture().get(url), code('INVALID_INPUT'));
    await assert.rejects(createH0FollowupCapture().get(url), code('INVALID_INPUT'));
  }
  assert.equal(lookup.mock.callCount(), 0); assert.equal(network.calls(), 0);
});

for (const mime of ['application/javascript', 'text/javascript; charset=utf-8', 'text/plain']) test(`contract script permits inert ${mime} bytes with credential-free GET`, async t => {
  const previous = process.env.GH_TOKEN; process.env.GH_TOKEN = 'private-test-token';
  t.after(() => { if (previous === undefined) delete process.env.GH_TOKEN; else process.env.GH_TOKEN = previous; });
  const bytes = Buffer.from('throw new Error("Captured source must never execute");');
  const network = transport(t, { headers: { 'content-type': mime }, chunks: [bytes] }), capture = createHistoricalContractCapture();
  assert.deepEqual((await capture.get(historicalContractUrls[0]!)).bytes, bytes);
  const settings = network.seen()!, headers = settings.headers as Record<string, string>;
  assert.equal(settings.method, 'GET'); assert.equal(settings.agent, false); assert.equal(headers.Authorization, undefined); assert.equal(headers.Cookie, undefined);
  assert.equal(headers.Accept, 'application/javascript, text/javascript, text/plain'); assert.equal(headers['Accept-Encoding'], 'identity');
  assert.equal(capture.summary().requests, 1);
});

test('contract dialog remains HTML-only and old H0 still rejects script MIME', async t => {
  const network = transport(t), capture = createHistoricalContractCapture();
  await capture.get(historicalContractUrls[1]!); assert.equal((network.seen()!.headers as Record<string, string>).Accept, 'text/html');
});

for (const [route, mime] of [[0, 'text/html'], [0, 'application/octet-stream'], [1, 'application/javascript'], [1, 'text/plain']] as const) {
  test(`contract route ${route} rejects ${mime} and stops without retry`, async t => {
    const network = transport(t, { headers: { 'content-type': mime } }), capture = createHistoricalContractCapture();
    await assert.rejects(capture.get(historicalContractUrls[route]!), code('UNSUPPORTED'));
    await assert.rejects(capture.get(historicalContractUrls[1 - route]!), code('RESOURCE_LIMIT')); assert.equal(network.calls(), 1);
    if (mime === 'application/javascript') await assert.rejects(createH0Capture().get(h0Urls[0]!), code('UNSUPPORTED'));
  });
}

test('contract aggregate ceiling is one MiB, each response is at most 512 KiB, with serial admission', async t => {
  const options = { headers: { 'content-type': 'text/html' }, chunks: [Buffer.alloc(512 * 1024)] };
  const network = transport(t, options), capture = createHistoricalContractCapture();
  assert.deepEqual(historicalContractBudget, { maxRequests: 2, maxResponseBytes: 512 * 1024, maxBytes: 1024 * 1024, maxMilliseconds: 120000, requestMilliseconds: 30000 });
  // HTML on the first route is invalid; request the dialog first to exercise admission without broadening MIME.
  const first = capture.get(historicalContractUrls[1]!);
  await assert.rejects(capture.get(historicalContractUrls[0]!), code('RESOURCE_LIMIT')); await first;
  assert.equal(capture.summary().receivedBytes, 512 * 1024); assert.equal(network.calls(), 1);
  options.headers['content-type'] = 'application/javascript'; await capture.get(historicalContractUrls[0]!);
  assert.equal(capture.summary().receivedBytes, 1024 * 1024); assert.equal(network.calls(), 2);
  await assert.rejects(capture.get(historicalContractUrls[1]!), code('RESOURCE_LIMIT'));
});

for (const streamed of [false, true]) test(`contract ${streamed ? 'streamed' : 'declared'} response byte cap fails closed`, async t => {
  const network = transport(t, { headers: { 'content-type': 'application/javascript', ...(streamed ? {} : { 'content-length': String(512 * 1024 + 1) }) },
    chunks: streamed ? [Buffer.alloc(512 * 1024), Buffer.from('x')] : [] });
  const capture = createHistoricalContractCapture(); await assert.rejects(capture.get(historicalContractUrls[0]!), code('RESOURCE_LIMIT'));
  await assert.rejects(capture.get(historicalContractUrls[1]!), code('RESOURCE_LIMIT')); assert.equal(network.calls(), 1);
});

for (const status of [302, 429, 503]) test(`contract HTTP ${status} does not redirect or retry`, async t => {
  const network = transport(t, { status, headers: { location: 'https://foreign.invalid/private-path-secret' } }), capture = createHistoricalContractCapture();
  await assert.rejects(capture.get(historicalContractUrls[0]!), code(status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_UNAVAILABLE'));
  await assert.rejects(capture.get(historicalContractUrls[1]!), code('RESOURCE_LIMIT')); assert.equal(network.calls(), 1);
});

test('contract rejects private DNS and enforces its request deadline', async t => {
  const network = transport(t, { address: '127.0.0.1' }); const capture = createHistoricalContractCapture();
  await assert.rejects(capture.get(historicalContractUrls[0]!), code('NETWORK_FAILURE')); assert.equal(network.calls(), 0);
  const controller = new AbortController();
  t.mock.method(AbortSignal, 'timeout', (milliseconds: number) => { assert.ok(milliseconds <= 30000); return controller.signal; });
  t.mock.method(dns, 'lookup', async () => new Promise<never>(() => {})); syncBuiltinESMExports();
  const pending = createHistoricalContractCapture().get(historicalContractUrls[0]!); controller.abort();
  await assert.rejects(pending, error => code('NETWORK_FAILURE')(error) && !(error as Error).message.includes('private-path-secret'));
});

test('contract session deadline stops new requests at 120 seconds before DNS', async t => {
  const network = transport(t); let elapsed = 0;
  t.mock.method(performance, 'now', () => elapsed);
  const capture = createHistoricalContractCapture(); elapsed = 120000;
  await assert.rejects(capture.get(historicalContractUrls[0]!), code('RESOURCE_LIMIT')); assert.equal(network.calls(), 0);
});

test('contract failures retain only the observed numeric HTTP status while H0 error shapes stay unchanged', async t => {
  for (const profile of ['contract', 'h0', 'followup'] as const) await t.test(profile, async child => {
    const network = transport(child, { status: 503, headers: { location: 'https://foreign.invalid/private-path-secret',
      'x-private': 'private-path-secret' }, chunks: [Buffer.from('private-path-secret')] });
    const capture = profile === 'contract' ? createHistoricalContractCapture() : profile === 'h0' ? createH0Capture() : createH0FollowupCapture();
    const url = profile === 'contract' ? historicalContractUrls[0]! : profile === 'h0' ? h0Urls[0]! : h0FollowupUrls[0]!;
    await assert.rejects(capture.get(url), error => {
      assert.ok(code('UPSTREAM_UNAVAILABLE')(error));
      const failure = error as WinbinError;
      assert.deepEqual(failure.details, profile === 'contract' ? { httpStatus: 503 } : undefined);
      assert.equal(JSON.stringify(failure.toJSON()).includes('private-path-secret'), false); return true;
    });
    await assert.rejects(capture.get(url), code('RESOURCE_LIMIT')); assert.equal(network.calls(), 1);
  });
});

test('contract MIME, byte-bound and interrupted errors retain their observed HTTP 200 status only', async t => {
  for (const [label, options, expected] of [
    ['mime', { headers: { 'content-type': 'application/octet-stream' } }, 'UNSUPPORTED'],
    ['size', { headers: { 'content-type': 'application/javascript', 'content-length': '524289' } }, 'RESOURCE_LIMIT'],
    ['interrupted', { headers: { 'content-type': 'application/javascript' }, interrupt: true }, 'NETWORK_FAILURE'],
  ] as const) await t.test(label, async child => {
    transport(child, options);
    await assert.rejects(createHistoricalContractCapture().get(historicalContractUrls[0]!), error => {
      assert.ok(code(expected)(error)); assert.deepEqual((error as WinbinError).details, { httpStatus: 200 });
      assert.equal(JSON.stringify((error as WinbinError).toJSON()).includes('private-path-secret'), false); return true;
    });
  });
});

test('dialog profile permits only the exact previously unattempted dialog location before DNS', async t => {
  const network = transport(t), capture = createHistoricalDialogCapture();
  assert.deepEqual(historicalDialogUrls, [historicalContractUrls[1]]); assert.equal(Object.isFrozen(historicalDialogUrls), true);
  const lookup = t.mock.method(dns, 'lookup', async () => { assert.fail('Disallowed dialog locations must not resolve DNS.'); }); syncBuiltinESMExports();
  for (const url of [...h0Urls, ...h0FollowupUrls, historicalContractUrls[0]!, historicalDialogUrls[0]! + '?updateid=123',
    historicalDialogUrls[0]! + '#fragment', historicalDialogUrls[0]!.replace('https:', 'http:')]) await assert.rejects(capture.get(url), code('INVALID_INPUT'));
  assert.equal(lookup.mock.callCount(), 0); assert.equal(network.calls(), 0);
});

test('dialog capture is a fresh HTML-only credential-free GET with a single response budget', async t => {
  const network = transport(t, { chunks: [Buffer.alloc(524288)] }), capture = createHistoricalDialogCapture();
  assert.deepEqual(historicalDialogBudget, { maxRequests: 1, maxResponseBytes: 524288, maxBytes: 524288, maxMilliseconds: 60000, requestMilliseconds: 30000 });
  const pending = capture.get(historicalDialogUrls[0]!);
  await assert.rejects(capture.get(historicalDialogUrls[0]!), code('RESOURCE_LIMIT')); await pending;
  const settings = network.seen()!, headers = settings.headers as Record<string, string>;
  assert.equal(settings.method, 'GET'); assert.equal(settings.agent, false); assert.equal(headers.Accept, 'text/html');
  assert.equal(headers.Authorization, undefined); assert.equal(headers.Cookie, undefined); assert.equal(headers['Accept-Encoding'], 'identity');
  assert.equal(capture.summary().requests, 1); assert.equal(capture.summary().receivedBytes, 524288);
  await assert.rejects(capture.get(historicalDialogUrls[0]!), code('RESOURCE_LIMIT')); assert.equal(network.calls(), 1);
  assert.equal(createHistoricalDialogCapture().summary().requests, 0);
});

for (const [status, expected] of [[302, 'UPSTREAM_UNAVAILABLE'], [429, 'RATE_LIMITED'], [503, 'UPSTREAM_UNAVAILABLE']] as const) {
  test(`dialog HTTP ${status} preserves only numeric status and never redirects or retries`, async t => {
    const network = transport(t, { status, headers: { location: 'https://foreign.invalid/private-path-secret' } }), capture = createHistoricalDialogCapture();
    await assert.rejects(capture.get(historicalDialogUrls[0]!), error => {
      assert.ok(code(expected)(error)); assert.deepEqual((error as WinbinError).details, { httpStatus: status });
      assert.equal(JSON.stringify((error as WinbinError).toJSON()).includes('private-path-secret'), false); return true;
    });
    assert.equal(capture.summary().stopped, true); await assert.rejects(capture.get(historicalDialogUrls[0]!), code('RESOURCE_LIMIT')); assert.equal(network.calls(), 1);
  });
}

for (const [label, options, expected] of [
  ['script MIME', { headers: { 'content-type': 'application/javascript' } }, 'UNSUPPORTED'],
  ['declared bytes', { headers: { 'content-type': 'text/html', 'content-length': '524289' } }, 'RESOURCE_LIMIT'],
  ['streamed bytes', { chunks: [Buffer.alloc(524288), Buffer.from('x')] }, 'RESOURCE_LIMIT'],
] as const) test(`dialog rejects ${label} with observed HTTP 200 evidence`, async t => {
  const network = transport(t, options), capture = createHistoricalDialogCapture();
  await assert.rejects(capture.get(historicalDialogUrls[0]!), error => {
    assert.ok(code(expected)(error)); assert.deepEqual((error as WinbinError).details, { httpStatus: 200 }); return true;
  });
  await assert.rejects(capture.get(historicalDialogUrls[0]!), code('RESOURCE_LIMIT')); assert.equal(network.calls(), 1);
});

test('dialog request has a 30-second deadline and stops without a known response status on DNS failure', async t => {
  const network = transport(t), controller = new AbortController();
  t.mock.method(AbortSignal, 'timeout', (milliseconds: number) => { assert.ok(milliseconds <= 30000); return controller.signal; });
  t.mock.method(dns, 'lookup', async () => new Promise<never>(() => {})); syncBuiltinESMExports();
  const capture = createHistoricalDialogCapture(), pending = capture.get(historicalDialogUrls[0]!); controller.abort();
  await assert.rejects(pending, error => code('NETWORK_FAILURE')(error) && (error as WinbinError).details === undefined);
  assert.equal(network.calls(), 0); assert.equal(capture.summary().stopped, true);
});

test('dialog session stops at 60 seconds before DNS', async t => {
  const network = transport(t); let clock = 0; t.mock.method(performance, 'now', () => clock);
  const capture = createHistoricalDialogCapture(); clock = 60000;
  await assert.rejects(capture.get(historicalDialogUrls[0]!), code('RESOURCE_LIMIT')); assert.equal(network.calls(), 0);
});

test('script proposal freezes receiver-first URLs and budget and rejects wider scope before DNS', async t => {
  const network = transport(t), capture = createHistoricalScriptCapture();
  assert.deepEqual(historicalScriptUrls, ['https://www.catalog.update.microsoft.com/Script/DownloadDialog.js?7', historicalContractUrls[0]]);
  assert.equal(Object.isFrozen(historicalScriptUrls), true); assert.equal(Object.isFrozen(historicalScriptBudget), true);
  assert.deepEqual(historicalScriptBudget, { maxRequests: 2, maxResponseBytes: 524288, maxBytes: 1048576, maxMilliseconds: 120000, requestMilliseconds: 30000 });
  t.mock.method(dns, 'lookup', async () => { assert.fail('Disallowed script locations must not resolve DNS.'); }); syncBuiltinESMExports();
  for (const url of [...h0Urls, ...h0FollowupUrls, ...historicalDialogUrls, historicalScriptUrls[0]!.replace('?7', '?8'),
    historicalScriptUrls[0]! + '#fragment', historicalScriptUrls[1]!.replace('https:', 'http:')]) await assert.rejects(capture.get(url), code('INVALID_INPUT'));
  assert.equal(network.calls(), 0); assert.equal(capture.summary().requests, 0);
});
for (const mime of ['application/javascript', 'text/javascript', 'text/plain; charset=utf-8']) {
  test(`both script locations admit ${mime} as inert bounded credential-free GET bytes`, async t => {
    const network = transport(t, { headers: { 'content-type': mime }, chunks: [Buffer.alloc(524288)] }), capture = createHistoricalScriptCapture();
    const pending = capture.get(historicalScriptUrls[0]!);
    await assert.rejects(capture.get(historicalScriptUrls[1]!), code('RESOURCE_LIMIT')); await pending;
    await capture.get(historicalScriptUrls[1]!);
    assert.equal(network.calls(), 2); assert.equal(capture.summary().receivedBytes, 1048576);
    const options = network.seen()!; assert.equal(options.method, 'GET');
    const headers = options.headers as Record<string, string>;
    assert.equal(headers.Accept, 'application/javascript, text/javascript, text/plain'); assert.equal(headers['Accept-Encoding'], 'identity');
    assert.equal(headers.Authorization, undefined); assert.equal(headers.Cookie, undefined);
    await assert.rejects(capture.get(historicalScriptUrls[0]!), code('RESOURCE_LIMIT')); assert.equal(network.calls(), 2);
    assert.equal(createHistoricalScriptCapture().summary().requests, 0);
  });
}
for (const status of [302, 429, 503]) test(`script HTTP ${status} stops entire proposal with sanitized status and no retry`, async t => {
  const network = transport(t, { status, headers: { location: 'https://foreign.invalid/private-secret' } }), capture = createHistoricalScriptCapture();
  await assert.rejects(capture.get(historicalScriptUrls[0]!), error => {
    assert.ok(error instanceof WinbinError); assert.deepEqual(error.details, { httpStatus: status });
    assert.doesNotMatch(JSON.stringify(error), /private-secret|foreign/); return true;
  });
  await assert.rejects(capture.get(historicalScriptUrls[1]!), code('RESOURCE_LIMIT')); assert.equal(network.calls(), 1);
});
for (const options of [{ headers: { 'content-type': 'text/html' } },
  { headers: { 'content-type': 'text/javascript', 'content-length': '524289' } },
  { headers: { 'content-type': 'text/javascript' }, chunks: [Buffer.alloc(524289)] }]) {
  test('script MIME and declared/streamed per-response caps fail closed with numeric status', async t => {
    const network = transport(t, options), capture = createHistoricalScriptCapture();
    await assert.rejects(capture.get(historicalScriptUrls[0]!), error => error instanceof WinbinError && error.details?.httpStatus === 200);
    await assert.rejects(capture.get(historicalScriptUrls[1]!), code('RESOURCE_LIMIT')); assert.equal(network.calls(), 1);
  });
}
test('script DNS deadline is bounded to 30 seconds and failure prevents second request', async t => {
  const network = transport(t), controller = new AbortController();
  t.mock.method(AbortSignal, 'timeout', (milliseconds: number) => { assert.ok(milliseconds <= 30000); return controller.signal; });
  t.mock.method(dns, 'lookup', async () => new Promise<never>(() => {})); syncBuiltinESMExports();
  const capture = createHistoricalScriptCapture(), pending = capture.get(historicalScriptUrls[0]!); controller.abort();
  await assert.rejects(pending, error => code('NETWORK_FAILURE')(error) && (error as WinbinError).details === undefined);
  await assert.rejects(capture.get(historicalScriptUrls[1]!), code('RESOURCE_LIMIT')); assert.equal(network.calls(), 0);
});
test('script overall clock expires at 120 seconds before DNS', async t => {
  const network = transport(t); let clock = 0; t.mock.method(performance, 'now', () => clock);
  const capture = createHistoricalScriptCapture(); clock = 120000;
  await assert.rejects(capture.get(historicalScriptUrls[0]!), code('RESOURCE_LIMIT')); assert.equal(network.calls(), 0);
});

test('research campaign freezes ten Microsoft documentation URLs and its bounded GET envelope', async t => {
  const network = transport(t), capture = createHistoricalResearchCapture();
  assert.equal(historicalResearchUrls.length, 10); assert.equal(Object.isFrozen(historicalResearchUrls), true);
  assert.deepEqual(historicalResearchBudget, { maxRequests: 12, maxResponseBytes: 2 * 1024 * 1024, maxBytes: 12 * 1024 * 1024, maxMilliseconds: 15 * 60 * 1000, requestMilliseconds: 30000 });
  for (const value of [...h0Urls, ...historicalScriptUrls, historicalResearchUrls[0]!.replace('https:', 'http:')]) await assert.rejects(capture.get(value), code('INVALID_INPUT'));
  const result = await capture.get(historicalResearchUrls[0]!); assert.equal(result.bytes.toString(), '<html>synthetic</html>');
  const headers = network.seen()!.headers as Record<string, string>; assert.equal(network.seen()!.method, 'GET');
  assert.equal(headers.Accept, 'text/html'); assert.equal(headers.Authorization, undefined); assert.equal(headers.Cookie, undefined);
  await assert.rejects(capture.get(historicalResearchUrls[0]!), code('RESOURCE_LIMIT')); assert.equal(capture.summary().requests, 1);
});

test('research tail excludes every location reached by the first pre-acceptance attempt', async t => {
  const network = transport(t), capture = createHistoricalResearchTailCapture();
  assert.deepEqual(historicalResearchTailUrls, historicalResearchUrls.slice(3));
  assert.equal(historicalResearchTailBudget.maxRequests, 7);
  for (const url of historicalResearchUrls.slice(0, 3)) await assert.rejects(capture.get(url), code('INVALID_INPUT'));
  await capture.get(historicalResearchTailUrls[0]!); assert.equal(network.calls(), 1);
});

test('WUA research follow-up freezes only the two unattempted Open Specifications URLs', async t => {
  const network = transport(t), capture = createHistoricalWuaResearchCapture();
  assert.deepEqual(historicalWuaResearchUrls, [
    'https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-uamg/1ff68683-b0a6-4c1a-9044-38ad18abf720',
    'https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-uamg/52da3a07-e6a5-45c4-8d81-2209a52ced6f',
  ]);
  assert.equal(Object.isFrozen(historicalWuaResearchUrls), true);
  assert.deepEqual(historicalWuaResearchBudget, { maxRequests: 2, maxResponseBytes: 1024 * 1024,
    maxBytes: 2 * 1024 * 1024, maxMilliseconds: 90_000, requestMilliseconds: 30_000 });
  for (const value of [...historicalResearchUrls.slice(0, 4), historicalWuaResearchUrls[0]!.replace('https:', 'http:'),
    historicalWuaResearchUrls[0]! + '?retry=1', historicalWuaResearchUrls[0]! + '#fragment']) {
    await assert.rejects(capture.get(value), code('INVALID_INPUT'));
  }
  const result = await capture.get(historicalWuaResearchUrls[0]!);
  assert.equal(result.bytes.toString(), '<html>synthetic</html>');
  const headers = network.seen()!.headers as Record<string, string>;
  assert.equal(network.seen()!.method, 'GET'); assert.equal(headers.Accept, 'text/html');
  assert.equal(headers.Authorization, undefined); assert.equal(headers.Cookie, undefined);
  await assert.rejects(capture.get(historicalWuaResearchUrls[0]!), code('RESOURCE_LIMIT'));
  assert.equal(network.calls(), 1);
});

test('Catalog detail research freezes three fresh server identities within the bounded campaign envelope', async t => {
  const network = transport(t), capture = createHistoricalCatalogDetailResearchCapture();
  assert.deepEqual(historicalCatalogDetailResearchUrls, [
    'https://www.catalog.update.microsoft.com/ScopedViewInline.aspx?updateid=fe12f49d-f2f0-4de3-a2ed-2946a5bbd7ef',
    'https://www.catalog.update.microsoft.com/ScopedViewInline.aspx?updateid=9bf07a61-2f6e-4e2e-98ee-28d811dfd0ef',
    'https://www.catalog.update.microsoft.com/ScopedViewInline.aspx?updateid=936e11a3-ab06-481f-83e2-a1a5cfdd5bab',
  ]);
  assert.equal(Object.isFrozen(historicalCatalogDetailResearchUrls), true);
  assert.deepEqual(historicalCatalogDetailResearchBudget, { maxRequests: 3, maxResponseBytes: 2 * 1024 * 1024,
    maxBytes: 6 * 1024 * 1024, maxMilliseconds: 5 * 60 * 1000, requestMilliseconds: 30_000 });
  for (const value of [...h0Urls, ...h0FollowupUrls, historicalCatalogDetailResearchUrls[0]!.replace('https:', 'http:'),
    historicalCatalogDetailResearchUrls[0]! + '&retry=1']) await assert.rejects(capture.get(value), code('INVALID_INPUT'));
  const result = await capture.get(historicalCatalogDetailResearchUrls[0]!);
  assert.equal(result.bytes.toString(), '<html>synthetic</html>');
  const headers = network.seen()!.headers as Record<string, string>;
  assert.equal(network.seen()!.method, 'GET'); assert.equal(headers.Accept, 'text/html');
  assert.equal(headers.Authorization, undefined); assert.equal(headers.Cookie, undefined);
  await capture.get(historicalCatalogDetailResearchUrls[1]!); await capture.get(historicalCatalogDetailResearchUrls[2]!);
  await assert.rejects(capture.get(historicalCatalogDetailResearchUrls[0]!), code('RESOURCE_LIMIT'));
  assert.equal(capture.summary().requests, 3);
});

test('Catalog candidate detail profile freezes one disjoint bounded GET', async t => {
  const network = transport(t), capture = createHistoricalCatalogCandidateDetailCapture();
  assert.deepEqual(historicalCatalogCandidateDetailUrls, [
    'https://www.catalog.update.microsoft.com/ScopedViewInline.aspx?updateid=a21d8d4b-3c11-479b-922d-2f50fc9098bd',
  ]);
  assert.equal(Object.isFrozen(historicalCatalogCandidateDetailUrls), true);
  assert.deepEqual(historicalCatalogCandidateDetailBudget, { maxRequests: 1, maxResponseBytes: 2 * 1024 * 1024,
    maxBytes: 2 * 1024 * 1024, maxMilliseconds: 30_000, requestMilliseconds: 30_000 });
  for (const value of [...h0Urls, ...h0FollowupUrls, ...historicalCatalogDetailResearchUrls,
    historicalCatalogCandidateDetailUrls[0]!.replace('https:', 'http:'), historicalCatalogCandidateDetailUrls[0]! + '&retry=1']) {
    await assert.rejects(capture.get(value), code('INVALID_INPUT'));
  }
  const result = await capture.get(historicalCatalogCandidateDetailUrls[0]!);
  assert.equal(result.bytes.toString(), '<html>synthetic</html>');
  const headers = network.seen()!.headers as Record<string, string>;
  assert.equal(network.seen()!.method, 'GET'); assert.equal(headers.Accept, 'text/html');
  assert.equal(headers.Authorization, undefined); assert.equal(headers.Cookie, undefined);
  await assert.rejects(capture.get(historicalCatalogCandidateDetailUrls[0]!), code('RESOURCE_LIMIT'));
  assert.equal(capture.summary().requests, 1); assert.equal(network.calls(), 1);
});

test('Catalog dialog POST freezes one exact candidate body and never follows the response', async t => {
  const network = transport(t), capture = createHistoricalCatalogDialogPostCapture();
  assert.equal(historicalCatalogDialogPostUrl, 'https://www.catalog.update.microsoft.com/DownloadDialog.aspx');
  assert.equal(historicalCatalogDialogPostUpdateId, 'a21d8d4b-3c11-479b-922d-2f50fc9098bd');
  assert.deepEqual(historicalCatalogDialogPostBudget, { maxRequests: 1, maxResponseBytes: 2 * 1024 * 1024,
    maxBytes: 2 * 1024 * 1024, maxMilliseconds: 30_000, requestMilliseconds: 30_000 });
  await assert.rejects(capture.post(historicalCatalogDialogPostUrl + '?retry=1', historicalCatalogDialogPostBody), code('INVALID_INPUT'));
  const result = await capture.post(historicalCatalogDialogPostUrl, historicalCatalogDialogPostBody);
  assert.equal(result.bytes.toString(), '<html>synthetic</html>');
  assert.equal(network.seen()?.method, 'POST');
  const headers = network.seen()!.headers as Record<string, string>;
  assert.equal(headers['Content-Type'], 'application/x-www-form-urlencoded');
  assert.equal(headers.Authorization, undefined); assert.equal(headers.Cookie, undefined);
  assert.equal(network.body()?.toString(), historicalCatalogDialogPostBody);
  await assert.rejects(capture.post(historicalCatalogDialogPostUrl, historicalCatalogDialogPostBody), code('RESOURCE_LIMIT'));
  assert.equal(capture.summary().requests, 1); assert.equal(network.calls(), 1);
});

test('Catalog methods and POST bodies are frozen before DNS and Server declaration is a separate one-request profile', async t => {
  const network = transport(t);
  const candidate = createHistoricalCatalogDialogPostCapture();
  const server = createHistoricalCatalogServerBaselineCapture();
  assert.equal(historicalCatalogServerBaselineUpdateId, '936e11a3-ab06-481f-83e2-a1a5cfdd5bab');
  const expectedForm = new URLSearchParams(historicalCatalogServerBaselinePostBody);
  assert.deepEqual(JSON.parse(expectedForm.get('updateIDs')!), [{
    size: 0, updateID: historicalCatalogServerBaselineUpdateId, uidInfo: historicalCatalogServerBaselineUpdateId,
  }]);
  await assert.rejects(candidate.get(historicalCatalogDialogPostUrl), code('INVALID_INPUT'));
  await assert.rejects(candidate.post(historicalCatalogDialogPostUrl, 'updateIDs=inert-test'), code('INVALID_INPUT'));
  await assert.rejects(candidate.post(historicalCatalogDialogPostUrl, historicalCatalogServerBaselinePostBody), code('INVALID_INPUT'));
  await assert.rejects(server.post(historicalCatalogDialogPostUrl, historicalCatalogDialogPostBody), code('INVALID_INPUT'));
  await assert.rejects(createH0Capture().post(h0Urls[0]!, historicalCatalogServerBaselinePostBody), code('INVALID_INPUT'));
  assert.equal(network.dnsCalls(), 0);
  assert.equal(network.calls(), 0);
  await server.post(historicalCatalogDialogPostUrl, historicalCatalogServerBaselinePostBody);
  assert.equal(network.body()?.toString(), historicalCatalogServerBaselinePostBody);
  await assert.rejects(server.post(historicalCatalogDialogPostUrl, historicalCatalogServerBaselinePostBody), code('RESOURCE_LIMIT'));
  assert.equal(network.dnsCalls(), 1);
  assert.equal(network.calls(), 1);
  assert.equal(server.summary().requests, 1);
});

test('Server checkpoint and successor LCU declarations cannot exchange inputs or reuse a profile attempt', async t => {
  const network = transport(t);
  const checkpoint = historicalCatalogServerCheckpointPost;
  const successor = historicalCatalogServerSuccessorPost;
  assert.equal(checkpoint.updateId, 'fe12f49d-f2f0-4de3-a2ed-2946a5bbd7ef');
  assert.equal(successor.updateId, '9bf07a61-2f6e-4e2e-98ee-28d811dfd0ef');
  const checkpointCapture = checkpoint.create();
  const successorCapture = successor.create();
  await assert.rejects(checkpointCapture.post(historicalCatalogDialogPostUrl, successor.body), code('INVALID_INPUT'));
  await assert.rejects(successorCapture.post(historicalCatalogDialogPostUrl, checkpoint.body), code('INVALID_INPUT'));
  await assert.rejects(checkpointCapture.get(historicalCatalogDialogPostUrl), code('INVALID_INPUT'));
  assert.equal(network.dnsCalls(), 0);
  for (const [profile, capture] of [[checkpoint, checkpointCapture], [successor, successorCapture]] as const) {
    assert.deepEqual(JSON.parse(new URLSearchParams(profile.body).get('updateIDs')!), [
      { size: 0, updateID: profile.updateId, uidInfo: profile.updateId },
    ]);
    await capture.post(historicalCatalogDialogPostUrl, profile.body);
    assert.equal(network.body()?.toString(), profile.body);
    assert.equal(capture.summary().requests, 1);
    await assert.rejects(capture.post(historicalCatalogDialogPostUrl, profile.body), code('RESOURCE_LIMIT'));
  }
  assert.equal(network.dnsCalls(), 2);
  assert.equal(network.calls(), 2);
});

test('ARM64 Setup DU Catalog profile freezes the exact form and accepts only one bounded POST', async t => {
  const network = transport(t);
  const profile = historicalCatalogArm64SetupDuPost;
  assert.equal(profile.updateId, 'dd8a6bc2-a4b4-477e-8b8f-4a7f0c547fd1');
  assert.equal(createHash('sha256').update(profile.body).digest('hex'), '53a84930015bc82adb9b4d759308e823c228338b40efed2a5f9aca38ff575c90');
  const capture = profile.create();
  await assert.rejects(capture.get(historicalCatalogDialogPostUrl), code('INVALID_INPUT'));
  await assert.rejects(capture.post(historicalCatalogDialogPostUrl, historicalCatalogDialogPostBody), code('INVALID_INPUT'));
  assert.equal(network.dnsCalls(), 0);
  await capture.post(historicalCatalogDialogPostUrl, profile.body);
  assert.equal(network.body()?.toString(), profile.body);
  await assert.rejects(capture.post(historicalCatalogDialogPostUrl, profile.body), code('RESOURCE_LIMIT'));
  assert.equal(network.calls(), 1);
});

test('held-out follow-up profiles bind one declaration POST and one independent Windows 10 search', async t => {
  const network = transport(t);
  const declaration = historicalCatalogClient23h2LcuPost;
  const post = declaration.create();
  const search = createHistoricalWindows10SearchCapture();
  const url = 'https://www.catalog.update.microsoft.com/Search.aspx?q=KB5041580';
  assert.deepEqual(historicalWindows10SearchUrls, [url]);
  assert.deepEqual(historicalWindows10SearchBudget, historicalCatalogDialogPostBudget);
  assert.equal(declaration.updateId, '303d0d14-506a-4edb-8462-71ef4eb747ca');
  assert.equal(createHash('sha256').update(declaration.body).digest('hex'), '8bc4bd62165c0c714ff1d922479b0e8781357bef2104405b81d7a4a6cc455ab3');
  await assert.rejects(post.post(historicalCatalogDialogPostUrl, historicalCatalogArm64SetupDuPost.body), code('INVALID_INPUT'));
  await assert.rejects(post.get(url), code('INVALID_INPUT'));
  await assert.rejects(search.get(url + '&page=2'), code('INVALID_INPUT'));
  await assert.rejects(search.post(url, declaration.body), code('INVALID_INPUT'));
  assert.equal(network.dnsCalls(), 0);
  await post.post(historicalCatalogDialogPostUrl, declaration.body);
  assert.equal(network.body()?.toString(), declaration.body);
  await assert.rejects(post.post(historicalCatalogDialogPostUrl, declaration.body), code('RESOURCE_LIMIT'));
  await search.get(url);
  assert.equal(network.seen()?.method, 'GET');
  assert.equal(network.body(), undefined);
  await assert.rejects(search.get(url), code('RESOURCE_LIMIT'));
  assert.equal(network.calls(), 2);
});


test('Windows 10 preview declaration profile allows only its exact bounded metadata POST', async t => {
  const network = transport(t);
  const profile = historicalCatalogWindows10PreviewPost;
  const updateId = '1ae3eee4-d212-455d-9371-e56f0e5c405b';
  assert.equal(profile.updateId, updateId);
  assert.deepEqual(JSON.parse(new URLSearchParams(profile.body).get('updateIDs')!),
    [{ size: 0, updateID: updateId, uidInfo: updateId }]);
  const capture = profile.create();
  await assert.rejects(capture.get(historicalCatalogDialogPostUrl), code('INVALID_INPUT'));
  await assert.rejects(capture.post(historicalCatalogDialogPostUrl, historicalCatalogClient23h2LcuPost.body), code('INVALID_INPUT'));
  assert.equal(network.calls(), 0);
  await capture.post(historicalCatalogDialogPostUrl, profile.body);
  assert.equal(network.body()?.toString(), profile.body);
  await assert.rejects(capture.post(historicalCatalogDialogPostUrl, profile.body), code('RESOURCE_LIMIT'));
  assert.equal(network.calls(), 1);
});


test('Windows 10 SSU profile binds its own exact metadata request and consumes at most one POST', async t => {
  const network = transport(t);
  const profile = historicalCatalogWindows10SsuPost;
  const updateId = 'f4fce270-a397-467f-b121-aa24991da4e5';
  assert.equal(profile.updateId, updateId);
  assert.deepEqual(JSON.parse(new URLSearchParams(profile.body).get('updateIDs')!),
    [{ size: 0, updateID: updateId, uidInfo: updateId }]);
  const capture = profile.create();
  await assert.rejects(capture.get(historicalCatalogDialogPostUrl), code('INVALID_INPUT'));
  await assert.rejects(capture.post(historicalCatalogDialogPostUrl, historicalCatalogWindows10PreviewPost.body), code('INVALID_INPUT'));
  assert.equal(network.calls(), 0);
  await capture.post(historicalCatalogDialogPostUrl, profile.body);
  await assert.rejects(capture.post(historicalCatalogDialogPostUrl, profile.body), code('RESOURCE_LIMIT'));
  assert.equal(network.calls(), 1);
});


test('hosted release capture attempts only the single fixed credential-free GET', async t => {
  const network = transport(t, { status: 302, headers: { location: 'https://foreign.invalid/' } });
  assert.throws(() => createM3ReleaseHistoryCapture(0), code('RESOURCE_LIMIT'));
  assert.equal(network.dnsCalls(), 0);
  const capture = createM3ReleaseHistoryCapture(30_000);
  await assert.rejects(capture(), code('UPSTREAM_UNAVAILABLE'));
  assert.equal(network.target(), h0Urls[0]);
  assert.equal(network.seen()?.method, 'GET');
  assert.equal(network.body(), undefined);
  assert.equal((network.seen()?.headers as Record<string, string>).Authorization, undefined);
  await assert.rejects(capture(), code('RESOURCE_LIMIT'));
  assert.equal(network.calls(), 1);
});
