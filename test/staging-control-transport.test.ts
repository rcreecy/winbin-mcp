import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import https from 'node:https';
import type { RequestOptions } from 'node:https';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { createStagingGitRequest } from '../src/staging-control-transport.js';
import { StagingGitStore } from '../src/staging-git-store.js';
import { WinbinError } from '../src/errors.js';

const BASE = '/repos/rcreecy/winbin-mcp';
const token = 'synthetic-private-token';
const code = (wanted: string) => (error: unknown) => error instanceof WinbinError && error.code === wanted;
interface WireOptions {
  address?: string;
  status?: number;
  headers?: Record<string, string>;
  chunks?: Buffer[];
  interrupt?: boolean;
  hold?: boolean;
}
function wire(t: TestContext, options: WireOptions = {}) {
  const requests: RequestOptions[] = [], bodies: unknown[] = [], responses: PassThrough[] = [];
  t.mock.method(dns, 'lookup', async () => [{ address: options.address ?? '140.82.113.6', family: 4 }]);
  t.mock.method(https, 'request', (configuration: RequestOptions, callback: (response: PassThrough) => void) => {
    requests.push(configuration);
    const request = new EventEmitter() as EventEmitter & { end(body?: unknown): void };
    configuration.signal?.addEventListener('abort', () => request.emit('error', new Error('private abort detail')), { once: true });
    request.end = body => { bodies.push(body); queueMicrotask(() => {
      const response = new PassThrough(); responses.push(response);
      Object.assign(response, { statusCode: options.status ?? 200, headers: options.headers ?? {} });
      callback(response);
      if (response.destroyed || options.hold) return;
      for (const bytes of options.chunks ?? [Buffer.from('{}')]) response.write(bytes);
      if (options.interrupt) response.destroy(new Error('private wire detail')); else response.end();
    }); };
    return request;
  });
  syncBuiltinESMExports();
  t.after(() => { for (const response of responses) response.destroy(); t.mock.restoreAll(); syncBuiltinESMExports(); });
  return { requests, bodies, responses };
}

test('staging transport authenticates fixed HTTPS and captures the operator credential', async t => {
  const observed = wire(t);
  const request = createStagingGitRequest('read-only', token);
  assert.deepEqual(await request('GET', BASE), { status: 200, body: {} });
  const options = observed.requests[0]!;
  assert.equal(options.hostname, 'api.github.com'); assert.equal(options.protocol, 'https:');
  assert.equal(options.path, BASE); assert.equal(options.family, 4); assert.equal(options.agent, false);
  const headers = options.headers as Record<string, string>;
  assert.equal(headers.Authorization, `Bearer ${token}`); assert.equal(headers['X-GitHub-Api-Version'], '2026-03-10');
  assert.equal(headers.Accept, 'application/vnd.github+json'); assert.equal(headers['Accept-Encoding'], 'identity');
  assert.ok(headers['User-Agent']); assert.equal(observed.bodies[0], undefined);
});

test('invalid credentials, foreign routes and default writes fail before DNS or HTTPS', async t => {
  const observed = wire(t), lookup = t.mock.method(dns, 'lookup', async () => { assert.fail('invalid requests must not resolve DNS'); });
  syncBuiltinESMExports();
  for (const invalid of ['', 'has space', 'line\nbreak', '\u007f', 'é', 'x'.repeat(4097)]) {
    assert.throws(() => createStagingGitRequest('read-only', invalid), code('UNSUPPORTED'));
  }
  const request = createStagingGitRequest('read-only', token);
  for (const path of ['https://api.github.com' + BASE, BASE + '/releases', BASE + '/git/ref/heads/publication-state', BASE + '/git/ref/heads/maintenance-state', BASE + '/git/ref/heads/staging-state?x=1', '/repos/foreign/repo']) {
    await assert.rejects(request('GET', path), code('INVALID_INPUT'));
  }
  await assert.rejects(request('POST', BASE + '/git/refs', {}), code('UNSUPPORTED'));
  await assert.rejects(request('GET', BASE, {}), code('INVALID_INPUT'));
  assert.equal(lookup.mock.callCount(), 0); assert.equal(observed.requests.length, 0);
});

test('control-write access captures one bounded body before DNS without permitting release routes', async t => {
  const observed = wire(t);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  t.mock.method(dns, 'lookup', async () => { await gate; return [{ address: '140.82.113.6', family: 4 }]; }); syncBuiltinESMExports();
  const request = createStagingGitRequest('control-write', token), body = { sha: 'a'.repeat(40), force: false };
  const pending = request('PATCH', BASE + '/git/refs/heads/staging-state', body);
  body.force = true; release(); await pending;
  assert.deepEqual(JSON.parse(observed.bodies[0] as string), { sha: 'a'.repeat(40), force: false });
  await assert.rejects(request('PATCH', BASE + '/releases/101', {}), code('INVALID_INPUT'));
  await assert.rejects(request('POST', BASE + '/git/blobs', { content: 'x'.repeat(32768) }), code('RESOURCE_LIMIT'));
  const circular: { self?: unknown } = {}; circular.self = circular;
  await assert.rejects(request('POST', BASE + '/git/blobs', circular), code('INVALID_INPUT'));
  assert.equal(observed.requests.length, 1);
});

test('private DNS is rejected before a credential-bearing staging request', async t => {
  const observed = wire(t, { address: '127.0.0.1' });
  await assert.rejects(createStagingGitRequest('read-only', token)('GET', BASE), code('NETWORK_FAILURE'));
  assert.equal(observed.requests.length, 0);
});

test('redirect and error bodies are discarded without retries or credential forwarding', async t => {
  const observed = wire(t, { status: 302, headers: { location: 'https://foreign.invalid/' }, chunks: [Buffer.from(token)] });
  const result = await createStagingGitRequest('read-only', token)('GET', BASE);
  assert.deepEqual(result, { status: 302, body: null }); assert.equal(observed.requests.length, 1);
  assert.ok(!JSON.stringify(result).includes(token));
});

test('staging streaming and declared response limits reject partial data', async t => {
  wire(t, { chunks: [Buffer.alloc(40000), Buffer.alloc(40000)] });
  await assert.rejects(createStagingGitRequest('read-only', token)('GET', BASE), code('RESOURCE_LIMIT'));
});

test('declared oversized and encoded staging responses are refused', async t => {
  wire(t, { headers: { 'content-length': '65537' } });
  await assert.rejects(createStagingGitRequest('read-only', token)('GET', BASE), code('RESOURCE_LIMIT'));
});

test('encoded staging responses cannot bypass byte bounds', async t => {
  wire(t, { headers: { 'content-encoding': 'gzip' } });
  await assert.rejects(createStagingGitRequest('read-only', token)('GET', BASE), code('RESOURCE_LIMIT'));
});

test('malformed and interrupted staging responses use sanitized typed errors', async t => {
  wire(t, { chunks: [Buffer.from('not-json ' + token)] });
  await assert.rejects(createStagingGitRequest('read-only', token)('GET', BASE), error =>
    code('INTEGRITY_FAILURE')(error) && !(error as Error).message.includes(token));
});

test('interrupted staging responses cannot return partial bytes', async t => {
  wire(t, { chunks: [Buffer.from('{')], interrupt: true });
  await assert.rejects(createStagingGitRequest('read-only', token)('GET', BASE), code('NETWORK_FAILURE'));
});

test('staging DNS and HTTPS share a fifteen-second deadline', async t => {
  const observed = wire(t), controller = new AbortController();
  t.mock.method(AbortSignal, 'timeout', (milliseconds: number) => { assert.equal(milliseconds, 15000); return controller.signal; });
  t.mock.method(dns, 'lookup', async () => new Promise<never>(() => {})); syncBuiltinESMExports();
  const pending = createStagingGitRequest('read-only', token)('GET', BASE);
  controller.abort(); await assert.rejects(pending, code('NETWORK_FAILURE'));
  assert.equal(observed.requests.length, 0);
});

test('HTTPS deadline aborts a stalled response and releases admission', async t => {
  const observed = wire(t, { hold: true }), controller = new AbortController();
  t.mock.method(AbortSignal, 'timeout', (milliseconds: number) => { assert.equal(milliseconds, 15000); return controller.signal; });
  const pending = createStagingGitRequest('read-only', token)('GET', BASE);
  await new Promise(resolve => setImmediate(resolve)); assert.equal(observed.requests.length, 1);
  controller.abort(); await assert.rejects(pending, code('NETWORK_FAILURE'));
});

test('staging admission is bounded across factories and released after failures', async t => {
  const observed = wire(t);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  t.mock.method(dns, 'lookup', async () => { await gate; return [{ address: '140.82.113.6', family: 4 }]; }); syncBuiltinESMExports();
  const pending = Array.from({ length: 4 }, () => createStagingGitRequest('read-only', token)('GET', BASE));
  await assert.rejects(createStagingGitRequest('read-only', token)('GET', BASE), code('RESOURCE_LIMIT'));
  release(); await Promise.all(pending);
  await createStagingGitRequest('read-only', token)('GET', BASE); assert.equal(observed.requests.length, 5);
});

test('Git control store preserves transport resource-limit classification', async t => {
  wire(t, { chunks: [Buffer.alloc(40000), Buffer.alloc(40000)] });
  await assert.rejects(new StagingGitStore(createStagingGitRequest('read-only', token)).read(), code('RESOURCE_LIMIT'));
});

test('Git control store preserves malformed-response classification without private details', async t => {
  wire(t, { chunks: [Buffer.from('not-json ' + token)] });
  await assert.rejects(new StagingGitStore(createStagingGitRequest('read-only', token)).read(), error =>
    code('INTEGRITY_FAILURE')(error) && !(error as Error).message.includes(token));
});


test('staging reference mutations reject foreign refs and force before DNS', async t => {
 const observed=wire(t); const lookup=t.mock.method(dns,'lookup',async()=>{assert.fail('invalid ref bodies must not resolve DNS');}); syncBuiltinESMExports();
 const request=createStagingGitRequest('control-write',token),sha='a'.repeat(40);
 for(const ref of ['refs/heads/publication-state','refs/heads/maintenance-state','refs/tags/data-1']) await assert.rejects(request('POST',BASE+'/git/refs',{ref,sha}),code('INVALID_INPUT'));
 for(const body of [{sha,force:true},{sha},{sha,force:false,extra:true}]) await assert.rejects(request('PATCH',BASE+'/git/refs/heads/staging-state',body),code('INVALID_INPUT'));
 assert.equal(lookup.mock.callCount(),0);assert.equal(observed.requests.length,0);
});

test('explicit staging control-write permits only the exact staging root reference body', async t => {
  const observed = wire(t), request = createStagingGitRequest('control-write', token);
  const body = { ref: 'refs/heads/staging-state', sha: 'a'.repeat(40) };
  await request('POST', BASE + '/git/refs', body);
  assert.deepEqual(JSON.parse(observed.bodies[0] as string), body);
  assert.equal(observed.requests.length, 1);
});
