import assert from 'node:assert/strict';
import test from 'node:test';
import { checkDependencyFreshness, readRegistryLatest } from '../scripts/check-dependency-freshness.js';

const pack = (name: string, version: string) => ({
  version, resolved: `https://registry.npmjs.org/${name}/-/archive-${version}.tgz`,
});
const lock = (packages: object) => Buffer.from(JSON.stringify({ lockfileVersion: 3, packages }));

test('dependency freshness compares each lock entry and fetches each public package only once', async () => {
  const calls: string[] = [];
  const result = await checkDependencyFreshness(lock({
    '': { dependencies: { 'sample-package': '2.0.0' } },
    'node_modules/sample-package': pack('sample-package', '2.0.0'),
    'node_modules/sample-package/node_modules/alias-package': {
      ...pack('sample-package', '1.0.0'), name: 'sample-package', dev: true,
    },
  }), async name => {
    calls.push(name);
    return '1.0.0';
  });
  assert.deepEqual(calls, ['sample-package']);
  assert.equal(result.status, 'complete');
  assert.match(result.lockSha256, /^[a-f0-9]{64}$/u);
  assert.deepEqual(result.dependencies.map(({ direct, development, status }) => ({ direct, development, status })), [
    { direct: true, development: false, status: 'different-from-latest' },
    { direct: false, development: true, status: 'matches-latest' },
  ]);
});

test('dependency freshness distinguishes failed reads, elapsed deadlines and non-registry pins', async () => {
  const calls: string[] = [];
  const bytes = lock({
    '': {},
    'node_modules/public-package': pack('public-package', '1.0.0'),
    'node_modules/scoped-out': { version: '1.0.0', resolved: 'https://other.example/scoped-out/-/archive.tgz' },
  });
  const read = async (name: string) => {
    calls.push(name);
    throw new Error('untrusted response details');
  };
  const result = await checkDependencyFreshness(bytes, read);
  assert.equal(result.status, 'incomplete');
  assert.deepEqual(calls, ['public-package']);
  assert.deepEqual(result.dependencies.map(pin => [pin.status, pin.registryLatest]), [['unavailable', null], ['out-of-scope', null]]);
  assert.doesNotMatch(JSON.stringify(result), /other\.example|untrusted response/u);
  await checkDependencyFreshness(bytes, read, AbortSignal.abort());
  assert.deepEqual(calls, ['public-package']);
  await assert.rejects(checkDependencyFreshness(lock({ '': {}, 'node_modules/../x': pack('x', '1.0.0') }), read));
  await assert.rejects(checkDependencyFreshness(lock({
    '': { dependencies: { missing: '1.0.0' } },
    'node_modules/public-package': pack('public-package', '1.0.0'),
  }), read), /no resolved lockfile entry/);
  assert.deepEqual(calls, ['public-package']);
});

test('registry reads pin the metadata endpoint, omit credentials and reject malformed or oversized tag data', async () => {
  const signal = new AbortController().signal;
  const latest = await readRegistryLatest('@scope/example', signal, async (input, options) => {
    assert.equal(input, 'https://registry.npmjs.org/-/package/%40scope%2Fexample/dist-tags');
    assert.equal(options?.method, 'GET');
    assert.equal(options?.credentials, 'omit');
    assert.equal(options?.redirect, 'error');
    assert.ok(options?.signal);
    return Response.json({ latest: '2.0.0', next: '3.0.0-beta.1' });
  });
  assert.equal(latest, '2.0.0');
  await assert.rejects(readRegistryLatest('example', signal, async () => Response.json({ latest: 'untrusted' })));
  await assert.rejects(readRegistryLatest('example', signal, async () => new Response('x'.repeat(65537))), /exceeds its bound/);
  await assert.rejects(readRegistryLatest('example', signal, async () => new Response('untrusted', { status: 429 })), /unavailable/);
});
