import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import https from 'node:https';
import type { RequestOptions } from 'node:https';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { syncBuiltinESMExports } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { createPublicationGitRequest } from '../src/publication-control-transport.js';
import { PublicationGitStore } from '../src/publication-git-store.js';
import { WinbinError } from '../src/errors.js';

const BASE = '/repos/rcreecy/winbin-mcp';
const token = 'synthetic-private-token';
const code = (wanted: string) => (error: unknown) => error instanceof WinbinError && error.code === wanted;

test('publication control rejects cross-profile ref bodies and forced updates before DNS', async t => {
  const observed = wire(t);
  t.mock.method(dns, 'lookup', async () => { assert.fail('invalid ref bodies must never reach DNS'); }); syncBuiltinESMExports();
  const request = createPublicationGitRequest('control-write', token);
  await assert.rejects(request('POST', BASE + '/git/refs', { ref: 'refs/heads/staging-state', sha: 'a'.repeat(40) }), code('INVALID_INPUT'));
  await assert.rejects(request('PATCH', BASE + '/git/refs/heads/publication-state', { sha: 'a'.repeat(40), force: true }), code('INVALID_INPUT'));
  assert.equal(observed.requests.length, 0);
});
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

test('publication transport authenticates fixed HTTPS and captures the operator credential', async t => {
  const observed = wire(t);
  const request = createPublicationGitRequest('read-only', token);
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
    assert.throws(() => createPublicationGitRequest('read-only', invalid), code('UNSUPPORTED'));
  }
  const request = createPublicationGitRequest('read-only', token);
  for (const path of ['https://api.github.com' + BASE, BASE + '/releases', BASE + '/git/ref/heads/maintenance-state', BASE + '/git/ref/heads/publication-state?x=1', '/repos/foreign/repo']) {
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
  const request = createPublicationGitRequest('control-write', token), body = { sha: 'a'.repeat(40), force: false };
  const pending = request('PATCH', BASE + '/git/refs/heads/publication-state', body);
  body.force = true; release(); await pending;
  assert.deepEqual(JSON.parse(observed.bodies[0] as string), { sha: 'a'.repeat(40), force: false });
  await assert.rejects(request('PATCH', BASE + '/releases/101', {}), code('INVALID_INPUT'));
  await assert.rejects(request('POST', BASE + '/git/blobs', { content: 'x'.repeat(32768) }), code('RESOURCE_LIMIT'));
  const circular: { self?: unknown } = {}; circular.self = circular;
  await assert.rejects(request('POST', BASE + '/git/blobs', circular), code('INVALID_INPUT'));
  assert.equal(observed.requests.length, 1);
});

test('private DNS is rejected before a credential-bearing publication request', async t => {
  const observed = wire(t, { address: '127.0.0.1' });
  await assert.rejects(createPublicationGitRequest('read-only', token)('GET', BASE), code('NETWORK_FAILURE'));
  assert.equal(observed.requests.length, 0);
});

test('redirect and error bodies are discarded without retries or credential forwarding', async t => {
  const observed = wire(t, { status: 302, headers: { location: 'https://foreign.invalid/' }, chunks: [Buffer.from(token)] });
  const result = await createPublicationGitRequest('read-only', token)('GET', BASE);
  assert.deepEqual(result, { status: 302, body: null }); assert.equal(observed.requests.length, 1);
  assert.ok(!JSON.stringify(result).includes(token));
});

test('publication streaming and declared response limits reject partial data', async t => {
  wire(t, { chunks: [Buffer.alloc(40000), Buffer.alloc(40000)] });
  await assert.rejects(createPublicationGitRequest('read-only', token)('GET', BASE), code('RESOURCE_LIMIT'));
});

test('declared oversized and encoded publication responses are refused', async t => {
  wire(t, { headers: { 'content-length': '65537' } });
  await assert.rejects(createPublicationGitRequest('read-only', token)('GET', BASE), code('RESOURCE_LIMIT'));
});

test('encoded publication responses cannot bypass byte bounds', async t => {
  wire(t, { headers: { 'content-encoding': 'gzip' } });
  await assert.rejects(createPublicationGitRequest('read-only', token)('GET', BASE), code('RESOURCE_LIMIT'));
});

test('malformed and interrupted publication responses use sanitized typed errors', async t => {
  wire(t, { chunks: [Buffer.from('not-json ' + token)] });
  await assert.rejects(createPublicationGitRequest('read-only', token)('GET', BASE), error =>
    code('INTEGRITY_FAILURE')(error) && !(error as Error).message.includes(token));
});

test('interrupted publication responses cannot return partial bytes', async t => {
  wire(t, { chunks: [Buffer.from('{')], interrupt: true });
  await assert.rejects(createPublicationGitRequest('read-only', token)('GET', BASE), code('NETWORK_FAILURE'));
});

test('publication DNS and HTTPS share a fifteen-second deadline', async t => {
  const observed = wire(t), controller = new AbortController();
  t.mock.method(AbortSignal, 'timeout', (milliseconds: number) => { assert.equal(milliseconds, 15000); return controller.signal; });
  t.mock.method(dns, 'lookup', async () => new Promise<never>(() => {})); syncBuiltinESMExports();
  const pending = createPublicationGitRequest('read-only', token)('GET', BASE);
  controller.abort(); await assert.rejects(pending, code('NETWORK_FAILURE'));
  assert.equal(observed.requests.length, 0);
});

test('HTTPS deadline aborts a stalled response and releases admission', async t => {
  const observed = wire(t, { hold: true }), controller = new AbortController();
  t.mock.method(AbortSignal, 'timeout', (milliseconds: number) => { assert.equal(milliseconds, 15000); return controller.signal; });
  const pending = createPublicationGitRequest('read-only', token)('GET', BASE);
  await new Promise(resolve => setImmediate(resolve)); assert.equal(observed.requests.length, 1);
  controller.abort(); await assert.rejects(pending, code('NETWORK_FAILURE'));
});

test('publication admission is bounded across factories and released after failures', async t => {
  const observed = wire(t);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  t.mock.method(dns, 'lookup', async () => { await gate; return [{ address: '140.82.113.6', family: 4 }]; }); syncBuiltinESMExports();
  const pending = Array.from({ length: 4 }, () => createPublicationGitRequest('read-only', token)('GET', BASE));
  await assert.rejects(createPublicationGitRequest('read-only', token)('GET', BASE), code('RESOURCE_LIMIT'));
  release(); await Promise.all(pending);
  await createPublicationGitRequest('read-only', token)('GET', BASE); assert.equal(observed.requests.length, 5);
});

test('Git control store preserves transport resource-limit classification', async t => {
  wire(t, { chunks: [Buffer.alloc(40000), Buffer.alloc(40000)] });
  await assert.rejects(new PublicationGitStore(createPublicationGitRequest('read-only', token)).read(), code('RESOURCE_LIMIT'));
});

test('Git control store preserves malformed-response classification without private details', async t => {
  wire(t, { chunks: [Buffer.from('not-json ' + token)] });
  await assert.rejects(new PublicationGitStore(createPublicationGitRequest('read-only', token)).read(), error =>
    code('INTEGRITY_FAILURE')(error) && !(error as Error).message.includes(token));
});

test('publication control proof requires exact opt-in before using credentials or network', async () => {
  for (const args of [[], ['--live', 'extra']]) {
    await assert.rejects(promisify(execFile)(process.execPath, [fileURLToPath(new URL('../scripts/m4-publication-control.js', import.meta.url)), ...args],
      { timeout: 10000, maxBuffer: 4096, windowsHide: true }), error => {
      const result = error as Error & { code: number; stdout: string; stderr: string };
      return result.code === 2 && result.stdout === '' && result.stderr.includes('Opt-in required:');
    });
  }
});

test('control initialization refuses ordinary live opt-in and extra arguments before credential access', async () => {
  for (const args of [[], ['--live'], ['--live-initialize-control', 'extra']]) {
    await assert.rejects(promisify(execFile)(process.execPath, [fileURLToPath(new URL('../scripts/m4-publication-control-init.js', import.meta.url)), ...args],
      { timeout: 10000, maxBuffer: 4096, windowsHide: true }), error => {
      const result = error as Error & { code: number; stdout: string; stderr: string };
      return result.code === 2 && result.stdout === '' && result.stderr.includes('Separate authorization and exact opt-in required:');
    });
  }
});
