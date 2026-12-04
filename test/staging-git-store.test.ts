import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { StagingGitStore, stagingGitRoute } from '../src/staging-git-store.js';
import { PublicationJournal } from '../src/publication-journal.js';
import { StagingJournal, encodeStagingControl } from '../src/staging-journal.js';
import type { StagingControl } from '../src/staging-journal.js';
import type { StagingIntent } from '../src/staging-intent.js';
import { WinbinError } from '../src/errors.js';
import { Api } from './helpers/git-api.js';

const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const code = (wanted: string) => (error: unknown) => error instanceof WinbinError && error.code === wanted;
function root(): StagingControl { return { schemaVersion: 1, scope: 'pre-id-data-1-staging-control', controlRevision: 0, previousDigest: null,
  operationId: randomUUID(), phase: 'idle', claim: null, finalClaim: null }; }
function intent(): StagingIntent {
  return { schemaVersion: 1, scope: 'pre-id-data-1-staging', dataGeneration: 1, expectedPublishedGeneration: 0,
    sourceRevision: 'a'.repeat(40), localCatalogSha256: 'b'.repeat(64), reviewSha256: 'c'.repeat(64), policyVersion: 1,
    shard: { id: 'windows-11-24h2-x64', snapshotId: `local:${'d'.repeat(64)}`, compression: 'gzip', file: `${'e'.repeat(64)}.sqlite.gz`,
      compressed: { sha256: 'e'.repeat(64), size: 100 }, uncompressed: { sha256: 'f'.repeat(64), size: 1000 } },
    documents: [['database-license', 'LICENSE-DATABASE.txt'], ['documentation-license', 'LICENSE-DOCUMENTATION.txt'],
      ['notices', 'NOTICE.txt'], ['citation', 'CITATION.cff'], ['rights-review', 'rights-review.json']].map(([role, file]) =>
      ({ role, file, sha256: 'c'.repeat(64), size: 1 })) as StagingIntent['documents'] };
}
function claim(previous: StagingControl): StagingControl {
 return {...previous,controlRevision:previous.controlRevision+1,previousDigest:digest(encodeStagingControl(previous)),operationId:randomUUID(),phase:'reserved',
 claim:{claimId:randomUUID(),owner:{runId:'123',attempt:1},intent:intent()}};
}
async function initialized() { const api = new Api('staging'), store = new StagingGitStore(api.request); const initial = await new StagingJournal(store).initialize(); const record = initial.record, head = (await store.read())!; return {api,store,record,head}; }

test('staging profile refuses final-control routes, file names and canonical old-root schema', async () => {
  assert.throws(() => new StagingGitStore(undefined as never), code('INVALID_INPUT'));
  assert.equal(stagingGitRoute('GET', '/repos/rcreecy/winbin-mcp/git/ref/heads/publication-state'), false);
  assert.equal(stagingGitRoute('PATCH', '/repos/rcreecy/winbin-mcp/git/refs/heads/maintenance-state'), false);
  const { api, store } = await initialized();
  const tree = api.trees.get(api.commits.get(api.head!)!.tree.sha)!; assert.equal(tree.tree[0]!.path, 'staging.json');
  tree.tree[0]!.path = 'publication.json'; await assert.rejects(store.read(), code('INTEGRITY_FAILURE'));
  const final = await new PublicationJournal({ read: async () => null, append: async (_expected, bytes) => ({ commit: '1'.repeat(40), bytes, parent: null }) }).initialize();
  const fresh = new Api('staging');
  await assert.rejects(new StagingGitStore(fresh.request).append(null, Buffer.from(JSON.stringify(final.record) + '\n')), code('INTEGRITY_FAILURE'));
  assert.equal(fresh.writes().length, 0);
});

test('synthetic Git API stores only isolated canonical control objects with exact blob/tree hashes and parent', async () => {
  const { api, store, record, head } = await initialized();
  const bytes = encodeStagingControl(claim(record));
  const next = await store.append({ commit: head.commit, digest: digest(head.bytes) }, bytes);
  assert.deepEqual(await store.read(), next); assert.equal(next.parent!.commit, head.commit); assert.deepEqual(next.bytes, bytes);
  assert.equal(api.calls.filter(call => call.path.endsWith('/git/refs')).length, 1);
});

test('repository identity is required before treating ref404 as absence or creating objects', async () => {
  for (const repository of [null, { id: 1480954989 }, { id: 1480954989, full_name: 'foreign/repo' }]) {
    const api = new Api('staging'); api.repository = repository;
    await assert.rejects(new StagingGitStore(api.request).read(), code('INTEGRITY_FAILURE')); assert.equal(api.calls.length, 1);
  }
  const api = new Api('staging'); (api.repository as Record<string, unknown>).private = true;
  await assert.rejects(new StagingGitStore(api.request).append(null, encodeStagingControl(root())), code('INTEGRITY_FAILURE')); assert.equal(api.writes().length, 0);
  api.alter = () => ({ status: 404, body: null });
  await assert.rejects(new StagingGitStore(api.request).read(), code('UPSTREAM_UNAVAILABLE'));
});

test('malformed tree/blob/current-parent records fail closed on read', async () => {
  for (const change of ['extra-tree', 'truncated', 'blob', 'parent'] as const) {
    const { api, store, record, head } = await initialized();
    await store.append({ commit: head.commit, digest: digest(head.bytes) }, encodeStagingControl(claim(record)));
    const commit = api.commits.get(api.head!)!, tree = api.trees.get(commit.tree.sha)!, blob = api.blobs.get(tree.tree[0]!.sha)!;
    if (change === 'extra-tree') tree.tree.push({ ...tree.tree[0]!, path: 'foreign' });
    if (change === 'truncated') tree.truncated = true;
    if (change === 'blob') {
      const bytes = Buffer.from(blob.content.trim(), 'base64'); bytes[0] = bytes[0]! ^ 1;
      blob.content = bytes.toString('base64'); // Preserve declared size so the Git object digest must detect this corruption.
    }
    if (change === 'parent') commit.parents = [];
    await assert.rejects(store.read(), code('INTEGRITY_FAILURE'));
  }
});

test('every fetched predecessor must have physical root shape matching its control revision', async () => {
  for (const malformed of ['root-with-parent', 'nonroot-without-parent']) {
    const { api, store, record, head } = await initialized();
    const nextRecord = claim(record), nextBytes = encodeStagingControl(nextRecord);
    const next = await store.append({ commit: head.commit, digest: digest(head.bytes) }, nextBytes);
    if (malformed === 'root-with-parent') api.commits.get(head.commit)!.parents = [{ sha: 'f'.repeat(40) }];
    else {
      const armed: StagingControl = { ...nextRecord, phase: 'armed', controlRevision: 2, previousDigest: digest(nextBytes), operationId: randomUUID() };
      api.head = api.object(encodeStagingControl(armed), next.commit); api.commits.get(next.commit)!.parents = [];
    }
    const before = api.writes().length;
    await assert.rejects(store.read(), code('INTEGRITY_FAILURE'));
    await assert.rejects(store.append({ commit: api.head!, digest: 'a'.repeat(64) }, encodeStagingControl(record)), code('INTEGRITY_FAILURE'));
    assert.equal(api.writes().length, before);
  }
});

test('forged predecessor and forbidden successors are rejected before object writes', async () => {
  const { api, store, record, head } = await initialized(), before = api.writes().length;
  await assert.rejects(store.append({ commit: '../foreign', digest: digest(head.bytes) }, encodeStagingControl(claim(record))), code('INVALID_INPUT'));
  await assert.rejects(store.append({ commit: head.commit, digest: '0'.repeat(64) }, encodeStagingControl(claim(record))), code('SNAPSHOT_UNAVAILABLE'));
  const invalid = { ...claim(record), phase: 'armed' as const };
  await assert.rejects(store.append({ commit: head.commit, digest: digest(head.bytes) }, encodeStagingControl(invalid)), code('INTEGRITY_FAILURE'));
  assert.equal(api.writes().length, before);
});

test('corrupted blob/tree/commit creation acknowledgement never updates the ref', async () => {
  for (const suffix of ['/git/blobs', '/git/trees', '/git/commits']) {
    const { api, store, record, head } = await initialized();
    api.alter = (method, path, result) => method === 'POST' && path === suffix ? { ...result, body: { sha: 'f'.repeat(40) } } : result;
    await assert.rejects(store.append({ commit: head.commit, digest: digest(head.bytes) }, encodeStagingControl(claim(record))), code('INTEGRITY_FAILURE'));
    assert.equal(api.head, head.commit); assert.equal(api.calls.filter(call => call.method === 'PATCH').length, 0);
  }
});

test('same-owner sibling writers with distinct nonces cannot both update the branch', async () => {
  const { api, store, record, head } = await initialized(); let arrivals = 0, release!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  api.beforeUpdate = async () => { if (++arrivals === 2) release(); await barrier; };
  const expected = { commit: head.commit, digest: digest(head.bytes) };
  const values = await Promise.allSettled([store.append(expected, encodeStagingControl(claim(record))), store.append(expected, encodeStagingControl(claim(record)))]);
  assert.equal(values.filter(value => value.status === 'fulfilled').length, 1);
  assert.ok(code('SNAPSHOT_UNAVAILABLE')((values.find(value => value.status === 'rejected') as PromiseRejectedResult).reason));
});

test('unknown acknowledgement succeeds only for exact own readback without retrying the write', async () => {
  for (const ack of ['network', '500'] as const) {
    const { api, store, record, head } = await initialized(); api.ack = ack;
    const next = await store.append({ commit: head.commit, digest: digest(head.bytes) }, encodeStagingControl(claim(record)));
    assert.equal(next.commit, api.head); assert.equal(api.calls.filter(call => call.method === 'PATCH').length, 1);
  }
  const { api, record, head } = await initialized();
  const native = api.request;
  const adapter = new StagingGitStore(async (...args) => {
    const result = await native(...args);
    if (args[0] === 'PATCH') { api.head = api.object(encodeStagingControl(claim(record)), head.commit); throw new Error('private acknowledgement'); }
    return result;
  });
  await assert.rejects(adapter.append({ commit: head.commit, digest: digest(head.bytes) }, encodeStagingControl(claim(record))), code('SNAPSHOT_UNAVAILABLE'));
});

test('limits and private transport errors fail safely without arbitrary request routes', async () => {
  const { api, store } = await initialized(); const count = api.calls.length;
  await assert.rejects(store.append(null, Buffer.alloc(8193)), code('RESOURCE_LIMIT')); assert.equal(api.calls.length, count);
  api.alter = () => ({ status: 200, body: 'x'.repeat(65537) }); await assert.rejects(store.read(), code('RESOURCE_LIMIT'));
  await assert.rejects(new StagingGitStore(async () => { throw new Error('private token'); }).read(), error =>
    code('NETWORK_FAILURE')(error) && !(error as Error).message.includes('private token'));
});
