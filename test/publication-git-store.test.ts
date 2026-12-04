import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { PublicationGitStore } from '../src/publication-git-store.js';
import { encodePublicationControl } from '../src/publication-journal.js';
import type { PublicationControl } from '../src/publication-journal.js';
import { WinbinError } from '../src/errors.js';
import { LocalPublicationGit } from './helpers/publication-git-store.js';
import { Api } from './helpers/git-api.js';

const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const code = (wanted: string) => (error: unknown) => error instanceof WinbinError && error.code === wanted;
function root(): PublicationControl {
  return { schemaVersion: 1, scope: 'final-data-1-publication', controlRevision: 0, previousDigest: null, operationId: randomUUID(),
    phase: 'idle', publishedGeneration: 0, claim: null, publishedProofSha256: null };
}
function claim(previous: PublicationControl): PublicationControl {
  return { ...previous, controlRevision: previous.controlRevision + 1, previousDigest: digest(encodePublicationControl(previous)), operationId: randomUUID(),
    phase: 'claimed', claim: { claimId: randomUUID(), owner: { runId: '123', attempt: 1 }, intent: { dataGeneration: 1, expectedPublishedGeneration: 0,
      sourceRevision: 'a'.repeat(40), manifestSha256: 'b'.repeat(64), reviewSha256: 'c'.repeat(64), releaseId: '101', assetSetSha256: 'd'.repeat(64) } } };
}
async function initialized() { const api = new Api(), store = new PublicationGitStore(api.request), record = root(); const head = await store.append(null, encodePublicationControl(record)); return { api, store, record, head }; }

test('synthetic Git API stores only isolated canonical control objects with exact blob/tree hashes and parent', async () => {
  const { api, store, record, head } = await initialized();
  const bytes = encodePublicationControl(claim(record));
  const next = await store.append({ commit: head.commit, digest: digest(head.bytes) }, bytes);
  assert.deepEqual(await store.read(), next); assert.equal(next.parent!.commit, head.commit); assert.deepEqual(next.bytes, bytes);
  assert.equal(api.calls.filter(call => call.path.endsWith('/git/refs')).length, 1);
});

test('repository identity is required before treating ref404 as absence or creating objects', async () => {
  for (const repository of [null, { id: 1480954989 }, { id: 1480954989, full_name: 'foreign/repo' }]) {
    const api = new Api(); api.repository = repository;
    await assert.rejects(new PublicationGitStore(api.request).read(), code('INTEGRITY_FAILURE')); assert.equal(api.calls.length, 1);
  }
  const api = new Api(); (api.repository as Record<string, unknown>).private = true;
  await assert.rejects(new PublicationGitStore(api.request).append(null, encodePublicationControl(root())), code('INTEGRITY_FAILURE')); assert.equal(api.writes().length, 0);
  api.alter = () => ({ status: 404, body: null });
  await assert.rejects(new PublicationGitStore(api.request).read(), code('UPSTREAM_UNAVAILABLE'));
});

test('malformed tree/blob/current-parent records fail closed on read', async () => {
  for (const change of ['extra-tree', 'truncated', 'blob', 'parent'] as const) {
    const { api, store, record, head } = await initialized();
    await store.append({ commit: head.commit, digest: digest(head.bytes) }, encodePublicationControl(claim(record)));
    const commit = api.commits.get(api.head!)!, tree = api.trees.get(commit.tree.sha)!, blob = api.blobs.get(tree.tree[0]!.sha)!;
    if (change === 'extra-tree') tree.tree.push({ ...tree.tree[0]!, path: 'foreign' });
    if (change === 'truncated') tree.truncated = true;
    if (change === 'blob') blob.content = Buffer.from('modified').toString('base64');
    if (change === 'parent') commit.parents = [];
    await assert.rejects(store.read(), code('INTEGRITY_FAILURE'));
  }
});

test('every fetched predecessor must have physical root shape matching its control revision', async () => {
  for (const malformed of ['root-with-parent', 'nonroot-without-parent']) {
    const { api, store, record, head } = await initialized();
    const nextRecord = claim(record), nextBytes = encodePublicationControl(nextRecord);
    const next = await store.append({ commit: head.commit, digest: digest(head.bytes) }, nextBytes);
    if (malformed === 'root-with-parent') api.commits.get(head.commit)!.parents = [{ sha: 'f'.repeat(40) }];
    else {
      const armed: PublicationControl = { ...nextRecord, phase: 'armed', controlRevision: 2, previousDigest: digest(nextBytes), operationId: randomUUID() };
      api.head = api.object(encodePublicationControl(armed), next.commit); api.commits.get(next.commit)!.parents = [];
    }
    const before = api.writes().length;
    await assert.rejects(store.read(), code('INTEGRITY_FAILURE'));
    await assert.rejects(store.append({ commit: api.head!, digest: 'a'.repeat(64) }, encodePublicationControl(record)), code('INTEGRITY_FAILURE'));
    assert.equal(api.writes().length, before);
  }
});

test('control blob and isolated tree identities agree with actual local Git objects', async t => {
  const parent = await realpath(tmpdir()), path = await realpath(await mkdtemp(join(parent, 'winbin-git-format-')));
  t.after(async () => { assert.equal(dirname(path), parent); assert.ok(basename(path).startsWith('winbin-git-format-')); assert.equal(await realpath(path), path); await rm(path, { recursive: true, force: true }); });
  const real = await LocalPublicationGit.create(path), record = root(), bytes = encodePublicationControl(record);
  const head = await real.append(null, bytes);
  const { stdout } = await promisify(execFile)('git', ['--git-dir', real.remote, 'rev-parse', `${head.commit}^{tree}`, `${head.commit}:publication.json`],
    { timeout: 10000, maxBuffer: 4096, windowsHide: true });
  const [tree, blob] = stdout.trim().split(/\r?\n/);
  const api = new Api(); await new PublicationGitStore(api.request).append(null, bytes);
  assert.equal(api.commits.get(api.head!)!.tree.sha, tree); assert.ok(api.blobs.has(blob!));
});

test('forged predecessor and forbidden successors are rejected before object writes', async () => {
  const { api, store, record, head } = await initialized(), before = api.writes().length;
  await assert.rejects(store.append({ commit: '../foreign', digest: digest(head.bytes) }, encodePublicationControl(claim(record))), code('INVALID_INPUT'));
  await assert.rejects(store.append({ commit: head.commit, digest: '0'.repeat(64) }, encodePublicationControl(claim(record))), code('SNAPSHOT_UNAVAILABLE'));
  const invalid = { ...claim(record), phase: 'armed' as const };
  await assert.rejects(store.append({ commit: head.commit, digest: digest(head.bytes) }, encodePublicationControl(invalid)), code('INTEGRITY_FAILURE'));
  assert.equal(api.writes().length, before);
});

test('corrupted blob/tree/commit creation acknowledgement never updates the ref', async () => {
  for (const suffix of ['/git/blobs', '/git/trees', '/git/commits']) {
    const { api, store, record, head } = await initialized();
    api.alter = (method, path, result) => method === 'POST' && path === suffix ? { ...result, body: { sha: 'f'.repeat(40) } } : result;
    await assert.rejects(store.append({ commit: head.commit, digest: digest(head.bytes) }, encodePublicationControl(claim(record))), code('INTEGRITY_FAILURE'));
    assert.equal(api.head, head.commit); assert.equal(api.calls.filter(call => call.method === 'PATCH').length, 0);
  }
});

test('same-owner sibling writers with distinct nonces cannot both update the branch', async () => {
  const { api, store, record, head } = await initialized(); let arrivals = 0, release!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  api.beforeUpdate = async () => { if (++arrivals === 2) release(); await barrier; };
  const expected = { commit: head.commit, digest: digest(head.bytes) };
  const values = await Promise.allSettled([store.append(expected, encodePublicationControl(claim(record))), store.append(expected, encodePublicationControl(claim(record)))]);
  assert.equal(values.filter(value => value.status === 'fulfilled').length, 1);
  assert.ok(code('SNAPSHOT_UNAVAILABLE')((values.find(value => value.status === 'rejected') as PromiseRejectedResult).reason));
});

test('unknown acknowledgement succeeds only for exact own readback without retrying the write', async () => {
  for (const ack of ['network', '500'] as const) {
    const { api, store, record, head } = await initialized(); api.ack = ack;
    const next = await store.append({ commit: head.commit, digest: digest(head.bytes) }, encodePublicationControl(claim(record)));
    assert.equal(next.commit, api.head); assert.equal(api.calls.filter(call => call.method === 'PATCH').length, 1);
  }
  const { api, record, head } = await initialized();
  const native = api.request;
  const adapter = new PublicationGitStore(async (...args) => {
    const result = await native(...args);
    if (args[0] === 'PATCH') { api.head = api.object(encodePublicationControl(claim(record)), head.commit); throw new Error('private acknowledgement'); }
    return result;
  });
  await assert.rejects(adapter.append({ commit: head.commit, digest: digest(head.bytes) }, encodePublicationControl(claim(record))), code('SNAPSHOT_UNAVAILABLE'));
});

test('limits and private transport errors fail safely without arbitrary request routes', async () => {
  const { api, store } = await initialized(); const count = api.calls.length;
  await assert.rejects(store.append(null, Buffer.alloc(8193)), code('RESOURCE_LIMIT')); assert.equal(api.calls.length, count);
  api.alter = () => ({ status: 200, body: 'x'.repeat(65537) }); await assert.rejects(store.read(), code('RESOURCE_LIMIT'));
  await assert.rejects(new PublicationGitStore(async () => { throw new Error('private token'); }).read(), error =>
    code('NETWORK_FAILURE')(error) && !(error as Error).message.includes('private token'));
});
