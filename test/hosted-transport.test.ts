import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import https from 'node:https';
import type { RequestOptions } from 'node:https';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { HostedStore } from '../src/hosted-store.js';
import { WinbinError } from '../src/errors.js';

function mockTransport(t: TestContext, bytes: Buffer[], address = '140.82.113.6', status = 200) {
  let requests = 0;
  t.mock.method(dns, 'lookup', async () => ({ address, family: 4 }));
  t.mock.method(https, 'request', (options: RequestOptions, callback: (response: PassThrough) => void) => {
    requests++;
    assert.equal(options.hostname, 'api.github.com');
    assert.equal(options.protocol, 'https:');
    assert.equal(options.path, '/repos/rcreecy/winbin-mcp');
    assert.equal(options.family, 4);
    assert.ok(options.lookup);
    const request = new EventEmitter() as EventEmitter & { end(): void };
    request.end = () => queueMicrotask(() => {
      const response = new PassThrough();
      Object.assign(response, { statusCode: status, headers: {} });
      callback(response);
      if (response.destroyed) return;
      for (const chunk of bytes) response.write(chunk);
      response.end();
    });
    return request;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  return () => requests;
}

test('hosted API uses fixed HTTPS and validated IPv4 without fetching arbitrary origins', async t => {
  const requests = mockTransport(t, [Buffer.from(JSON.stringify({ full_name: 'rcreecy/winbin-mcp', private: false,
    visibility: 'public', default_branch: 'main', archived: false, disabled: false }))]);
  await new HostedStore().assertPublicRepository();
  assert.equal(requests(), 1);
});
test('hosted API rejects private DNS destinations before a credential-bearing request', async t => {
  const previous = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'synthetic-token';
  t.after(() => { if (previous === undefined) delete process.env.GH_TOKEN; else process.env.GH_TOKEN = previous; });
  const requests = mockTransport(t, [], '127.0.0.1');
  await assert.rejects(new HostedStore().assertPublicRepository(), error => error instanceof WinbinError && error.code === 'NETWORK_FAILURE');
  assert.equal(requests(), 0);
});
test('hosted API enforces chunked response bounds without returning partial data', async t => {
  mockTransport(t, [Buffer.alloc(40000), Buffer.alloc(40000)]);
  await assert.rejects(new HostedStore().assertPublicRepository(), error => error instanceof WinbinError && error.code === 'RESOURCE_LIMIT');
});
test('hosted API never follows a redirect or emits upstream error body', async t => {
  const requests = mockTransport(t, [Buffer.from('synthetic secret')], '140.82.113.6', 302);
  await assert.rejects(new HostedStore().assertPublicRepository(), error => error instanceof WinbinError &&
    error.code === 'UPSTREAM_UNAVAILABLE' && !error.message.includes('secret'));
  assert.equal(requests(), 1);
});
