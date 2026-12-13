import assert from 'node:assert/strict';
import test from 'node:test';
import { HostedStore, HostedReleaseStore } from '../src/hosted-store.js';
import type { HostedRequest, HostedResponse, StoredCheckpoint } from '../src/hosted-store.js';
import { checkpointDigest, claimCheckpoint, encodeCheckpoint, finalizeCheckpoint, initialCheckpoint } from '../src/checkpoint.js';
import type { Checkpoint } from '../src/checkpoint.js';
import { claimHostedRelease, finalizeHostedRelease } from '../src/hosted-maintenance.js';
import { initialReleaseState, projectHostedReleaseCheck, releaseStateDigest } from '../src/hosted-release-check.js';
import { WinbinError } from '../src/errors.js';

const BASE = '/repos/rcreecy/winbin-mcp';
const REF = 'refs/heads/maintenance-state';
const REVISION = 'a'.repeat(40);
const OWNER = { runId: '12345', attempt: 1 };
type GitCommit = { sha: string; tree: { sha: string }; parents: Array<{ sha: string }> };
type GitTree = { sha: string; truncated: boolean; tree: Array<{ path: string; mode: string; type: string; sha: string }> };
type GitBlob = { sha: string; size: number; encoding: string; content: string };
type Call = { method: string; path: string; body: unknown };

class MemoryGit {
  constructor(private readonly ref = REF) {}

  head: string | null = null;
  readonly calls: Call[] = [];
  readonly commits = new Map<string, GitCommit>();
  readonly trees = new Map<string, GitTree>();
  readonly blobs = new Map<string, GitBlob>();
  update: 'ok' | 'conflict' | 'network-committed' | 'network-uncommitted' | '500-committed' | '500-uncommitted' = 'ok';
  repository: unknown = { full_name: 'rcreecy/winbin-mcp', private: false, visibility: 'public', default_branch: 'main', archived: false, disabled: false };
  owner: unknown = { id: 12345, run_attempt: 1, path: '.github/workflows/maintenance.yml', head_branch: 'main',
    head_sha: REVISION, status: 'completed' };
  private serial = 0;

  private id(): string { return (++this.serial).toString(16).padStart(40, '0'); }
  private blob(bytes: Buffer): string {
    const sha = this.id();
    this.blobs.set(sha, { sha, size: bytes.length, encoding: 'base64', content: `${bytes.toString('base64')}\n` });
    return sha;
  }
  seed(checkpoint: Checkpoint, parent: string | null = null): StoredCheckpoint {
    const blob = this.blob(encodeCheckpoint(checkpoint));
    const treeSha = this.id();
    this.trees.set(treeSha, { sha: treeSha, truncated: false,
      tree: [{ path: 'checkpoint.json', mode: '100644', type: 'blob', sha: blob }] });
    const commit = this.id();
    this.commits.set(commit, { sha: commit, tree: { sha: treeSha }, parents: parent ? [{ sha: parent }] : [] });
    this.head = commit;
    return { commit, checkpoint };
  }
  treeAtHead(): GitTree { return this.trees.get(this.commits.get(this.head!)!.tree.sha)!; }
  blobAtHead(): GitBlob { return this.blobs.get(this.treeAtHead().tree[0]!.sha)!; }

  readonly request: HostedRequest = async (method, path, body) => {
    this.calls.push({ method, path, body });
    assert.ok(path === BASE || path.startsWith(`${BASE}/`));
    const suffix = path.slice(BASE.length);
    if (method === 'GET') {
      if (suffix === '') return { status: 200, body: this.repository };
      if (suffix === `/git/ref/${this.ref.slice(5)}`) return this.head
        ? { status: 200, body: { ref: this.ref, object: { type: 'commit', sha: this.head } } }
        : { status: 404, body: null };
      if (suffix.startsWith('/git/commits/')) return { status: 200, body: this.commits.get(suffix.split('/').at(-1)!) };
      if (suffix.startsWith('/git/trees/')) return { status: 200, body: this.trees.get(suffix.split('/').at(-1)!) };
      if (suffix.startsWith('/git/blobs/')) return { status: 200, body: this.blobs.get(suffix.split('/').at(-1)!) };
      if (suffix.startsWith('/actions/runs/')) return { status: 200, body: this.owner };
    }
    const input = body as Record<string, unknown>;
    if (method === 'POST' && suffix === '/git/blobs') {
      assert.equal(input.encoding, 'utf-8');
      return { status: 201, body: { sha: this.blob(Buffer.from(input.content as string)) } };
    }
    if (method === 'POST' && suffix === '/git/trees') {
      assert.deepEqual(Object.keys(input), ['tree']);
      const sha = this.id();
      this.trees.set(sha, { sha, truncated: false, tree: input.tree as GitTree['tree'] });
      return { status: 201, body: { sha } };
    }
    if (method === 'POST' && suffix === '/git/commits') {
      const sha = this.id();
      const commit = { sha, tree: { sha: input.tree as string }, parents: (input.parents as string[]).map(parent => ({ sha: parent })) };
      this.commits.set(sha, commit);
      return { status: 201, body: commit };
    }
    if ((method === 'POST' && suffix === '/git/refs') || (method === 'PATCH' && suffix === `/git/${this.ref}`)) {
      const commit = input.sha as string;
      if (method === 'PATCH') assert.equal(input.force, false);
      else assert.equal(input.ref, this.ref);
      if (this.update === 'conflict') return { status: 409, body: { message: 'synthetic secret must not escape' } };
      const changed = this.update === 'ok' || this.update.endsWith('-committed');
      if (changed) this.head = commit;
      if (this.update.startsWith('network-')) throw new Error('synthetic token must not escape');
      if (this.update.startsWith('500-')) return { status: 500, body: null };
      return { status: method === 'POST' ? 201 : 200, body: { ref: this.ref, object: { type: 'commit', sha: commit } } };
    }
    throw new Error('Unexpected fixed API request.');
  };
}

function root(): Checkpoint { return initialCheckpoint(REVISION, OWNER); }
function claim(previous: Checkpoint): Checkpoint {
  const claimed = claimCheckpoint(previous, checkpointDigest(previous), REVISION, OWNER, '2026-12-02T12:00:00.000Z');
  assert.ok(claimed);
  return claimed;
}
function code(expected: string): (error: unknown) => boolean {
  return error => error instanceof WinbinError && error.code === expected && !error.message.includes('synthetic token');
}

test('missing fixed ref is empty; root creation writes only canonical checkpoint Git objects', async () => {
  const git = new MemoryGit();
  const store = new HostedStore(git.request);
  assert.equal(await store.read(), null);
  const stored = await store.append(null, root());
  assert.deepEqual(await store.read(), stored);
  assert.equal(git.commits.get(stored.commit)!.parents.length, 0);
  assert.deepEqual(git.treeAtHead().tree.map(item => [item.path, item.mode, item.type]), [['checkpoint.json', '100644', 'blob']]);
  assert.deepEqual(Buffer.from(git.blobAtHead().content, 'base64'), encodeCheckpoint(root()));
  assert.equal(git.calls.filter(call => call.method === 'POST' && call.path.endsWith('/git/refs')).length, 1);
});

test('successor uses exact parent and non-force update; reads validate only two commits', async () => {
  const git = new MemoryGit();
  const previous = git.seed(root());
  const store = new HostedStore(git.request);
  const next = await store.append(previous, claim(previous.checkpoint));
  assert.deepEqual(git.commits.get(next.commit)!.parents, [{ sha: previous.commit }]);
  assert.deepEqual(git.calls.find(call => call.method === 'PATCH')?.body, { sha: next.commit, force: false });
  git.calls.length = 0;
  assert.deepEqual(await store.read(), next);
  assert.equal(git.calls.filter(call => call.path.includes('/git/commits/')).length, 2);
});

test('stale predecessor and malformed successor reject before any writes', async () => {
  const git = new MemoryGit();
  const previous = git.seed(root());
  const store = new HostedStore(git.request);
  const next = claim(previous.checkpoint);
  git.seed(next, previous.commit);
  await assert.rejects(store.append(previous, next), code('SNAPSHOT_UNAVAILABLE'));
  assert.equal(git.calls.some(call => call.method !== 'GET'), false);
  git.calls.length = 0;
  await assert.rejects(store.append(previous, { ...next, previousDigest: 'f'.repeat(64) }), code('SNAPSHOT_UNAVAILABLE'));
  assert.equal(git.calls.length, 0);
});

test('durable read and append require a legal transition with exact attempt accounting and ownership', async () => {
  const git = new MemoryGit();
  const initial = git.seed(root());
  const store = new HostedStore(git.request);
  const processing = await store.append(initial, claim(initial.checkpoint));
  const failed = finalizeCheckpoint(processing.checkpoint, checkpointDigest(processing.checkpoint),
    { state: 'failed', errorCode: 'RESOURCE_LIMIT' }, '2026-12-02T12:00:01.000Z');
  for (const invalid of [
    { ...failed, processing: { ...failed.processing, attempts: 2 } },
    { ...failed, owner: { runId: '124', attempt: 1 } },
    { ...failed, sourceRevision: 'b'.repeat(40) },
  ]) {
    const attemptsBefore = git.calls.length;
    await assert.rejects(store.append(processing, invalid), code('INTEGRITY_FAILURE'));
    assert.equal(git.calls.length, attemptsBefore);
    git.seed(invalid, processing.commit);
    await assert.rejects(store.read(), code('INTEGRITY_FAILURE'));
    git.head = processing.commit;
  }
  const terminal = await store.append(processing, failed);
  const retry = claimCheckpoint(terminal.checkpoint, checkpointDigest(terminal.checkpoint), 'b'.repeat(40),
    { runId: '124', attempt: 1 }, '2026-12-02T12:01:00.000Z')!;
  const recovered = await store.append(terminal, retry);
  assert.equal(recovered.checkpoint.processing.attempts, 2);
  assert.deepEqual(await store.read(), recovered);
});

test('non-fast-forward conflict is visible and never retried with force', async () => {
  const git = new MemoryGit();
  const previous = git.seed(root());
  git.update = 'conflict';
  await assert.rejects(new HostedStore(git.request).append(previous, claim(previous.checkpoint)), code('SNAPSHOT_UNAVAILABLE'));
  assert.equal(git.head, previous.commit);
  assert.equal(git.calls.filter(call => call.method === 'PATCH').length, 1);
});

test('ambiguous network and 5xx acknowledgements accept only the exact newly committed head', async () => {
  for (const update of ['network-committed', '500-committed'] as const) {
    const git = new MemoryGit();
    const previous = git.seed(root());
    git.update = update;
    const stored = await new HostedStore(git.request).append(previous, claim(previous.checkpoint));
    assert.equal(git.head, stored.commit);
    assert.equal(git.calls.filter(call => call.method === 'PATCH').length, 1);
  }
  for (const update of ['network-uncommitted', '500-uncommitted'] as const) {
    const git = new MemoryGit();
    const previous = git.seed(root());
    git.update = update;
    await assert.rejects(new HostedStore(git.request).append(previous, claim(previous.checkpoint)), code('SNAPSHOT_UNAVAILABLE'));
    assert.equal(git.head, previous.commit);
    assert.equal(git.calls.filter(call => call.method === 'PATCH').length, 1);
  }
});

test('rejects extra tree entries, traversal names, symlinks, nested trees and truncation', async () => {
  for (const mutate of [
    (tree: GitTree) => { tree.tree.push({ ...tree.tree[0]!, path: 'payload.dll' }); },
    (tree: GitTree) => { tree.tree[0]!.path = '../checkpoint.json'; },
    (tree: GitTree) => { tree.tree[0]!.mode = '120000'; },
    (tree: GitTree) => { tree.tree[0]!.type = 'tree'; },
    (tree: GitTree) => { tree.truncated = true; },
  ]) {
    const git = new MemoryGit();
    git.seed(root());
    mutate(git.treeAtHead());
    await assert.rejects(new HostedStore(git.request).read(), code('INTEGRITY_FAILURE'));
    assert.equal(git.calls.some(call => call.path.includes('/git/blobs/')), false);
  }
});

test('rejects oversized or malformed blob encodings and unsupported checkpoint schema', async () => {
  for (const mutate of [
    (blob: GitBlob) => { blob.size = 16385; },
    (blob: GitBlob) => { blob.size++; },
    (blob: GitBlob) => { blob.content += '!'; },
    (blob: GitBlob) => { blob.encoding = 'utf-8'; },
  ]) {
    const git = new MemoryGit();
    git.seed(root());
    mutate(git.blobAtHead());
    await assert.rejects(new HostedStore(git.request).read(), code('INTEGRITY_FAILURE'));
  }
  const git = new MemoryGit();
  git.seed(root());
  const blob = git.blobAtHead();
  const unsupported = Buffer.from(encodeCheckpoint(root()).toString('utf8').replace('"schemaVersion":1', '"schemaVersion":2'));
  blob.size = unsupported.length;
  blob.content = unsupported.toString('base64');
  await assert.rejects(new HostedStore(git.request).read(), code('INCOMPATIBLE_SCHEMA'));
});

test('rejects merge commits, non-root genesis, and broken immediate digest links', async () => {
  const merged = new MemoryGit();
  const original = merged.seed(root());
  merged.commits.get(original.commit)!.parents = [{ sha: 'b'.repeat(40) }, { sha: 'c'.repeat(40) }];
  await assert.rejects(new HostedStore(merged.request).read(), code('INTEGRITY_FAILURE'));
  const nonroot = new MemoryGit();
  nonroot.seed(root(), 'b'.repeat(40));
  await assert.rejects(new HostedStore(nonroot.request).read(), code('INTEGRITY_FAILURE'));
  const unlinked = new MemoryGit();
  const previous = unlinked.seed(root());
  unlinked.seed({ ...claim(previous.checkpoint), previousDigest: 'f'.repeat(64) }, previous.commit);
  await assert.rejects(new HostedStore(unlinked.request).read(), code('INTEGRITY_FAILURE'));
});

test('prior owner status requires matching run attempt, workflow path, main branch and source revision', async () => {
  const git = new MemoryGit();
  const store = new HostedStore(git.request);
  assert.equal(await store.priorOwnerTerminal(OWNER, REVISION), true);
  git.owner = { ...(git.owner as Record<string, unknown>), status: 'in_progress' };
  assert.equal(await store.priorOwnerTerminal(OWNER, REVISION), false);
  for (const replacement of [{ id: 678 }, { run_attempt: 2 }, { path: '.github/workflows/ci.yml' }, { head_branch: 'untrusted' },
    { head_sha: 'b'.repeat(40) }, { head_sha: undefined }, { status: 'unknown' }]) {
    const invalid = new MemoryGit();
    invalid.owner = { ...(invalid.owner as Record<string, unknown>), ...replacement };
    await assert.rejects(new HostedStore(invalid.request).priorOwnerTerminal(OWNER, REVISION), code('INTEGRITY_FAILURE'));
  }
  await assert.rejects(store.priorOwnerTerminal({ runId: '../12345', attempt: 1 }, REVISION), code('INVALID_INPUT'));
  await assert.rejects(store.priorOwnerTerminal({ runId: '12345', attempt: 0 }, REVISION), code('INVALID_INPUT'));
  await assert.rejects(store.priorOwnerTerminal(OWNER, 'main'), code('INVALID_INPUT'));
  assert.ok(git.calls.every(call => call.path === `${BASE}/actions/runs/12345/attempts/1`));
});

test('repository policy rejects private, wrong, archived, disabled, or non-main repositories', async () => {
  const git = new MemoryGit();
  await new HostedStore(git.request).assertPublicRepository();
  for (const replacement of [{ private: true }, { visibility: 'private' }, { full_name: 'other/repo' }, { archived: true }, { disabled: true }, { default_branch: 'development' }]) {
    const invalid = new MemoryGit();
    invalid.repository = { ...(invalid.repository as Record<string, unknown>), ...replacement };
    await assert.rejects(new HostedStore(invalid.request).assertPublicRepository(), code('UNSUPPORTED'));
  }
});

test('bounded response and status errors cannot expose upstream bodies', async () => {
  const cases: Array<[HostedResponse, string]> = [
    [{ status: 200, body: { padding: 'x'.repeat(65536) } }, 'RESOURCE_LIMIT'],
    [{ status: 422, body: { message: 'synthetic token must not escape' } }, 'SNAPSHOT_UNAVAILABLE'],
    [{ status: 429, body: { message: 'synthetic token must not escape' } }, 'RATE_LIMITED'],
    [{ status: 403, body: { message: 'synthetic token must not escape' } }, 'UPSTREAM_UNAVAILABLE'],
  ];
  for (const [response, expected] of cases) {
    await assert.rejects(new HostedStore(async () => response).read(), code(expected));
  }
});

test('hosted release checkpoints reuse Git fencing, spend each daily slot once and recover without changing prior freshness', async () => {
  const git = new MemoryGit('refs/heads/maintenance-release-history');
  const store = new HostedReleaseStore(git.request);
  const policy = 'b'.repeat(64);
  function request(day: number, runId: string, predecessorSha256: string) {
    return { owner: { runId, attempt: 1 }, sourceRevision: REVISION, policySha256: policy, predecessorSha256,
      startedAt: `2026-12-0${day}T12:00:00.000Z`, expiresAt: `2026-12-0${day}T12:05:00.000Z` };
  }
  const first = request(2, OWNER.runId, releaseStateDigest(initialReleaseState()));
  await assert.rejects(claimHostedRelease(store, first, null, first.startedAt), code('SNAPSHOT_UNAVAILABLE'));
  assert.equal(git.calls.length, 0);
  const opened = await claimHostedRelease(store, first, policy, first.startedAt);
  assert.equal(opened.status, 'claimed');
  assert.ok(opened.stored);
  const capture = '2026-12-02T12:00:01.000Z';
  const html = Buffer.from('<details><summary><strong>Version 24H2 (OS build 26100)</strong></summary>' +
    "<table id='historyTable_1'><tr><th>Header</th></tr>" +
    '<tr><td>Channel</td><td>Update</td><td>2026-12-01</td><td>26100.1000</td><td><a>KB5000001</a></td></tr></table></details>');
  const receipt = JSON.stringify(projectHostedReleaseCheck(first, html, capture));
  await assert.rejects(finalizeHostedRelease(store, { owner: OWNER, sourceRevision: REVISION }, opened.stored,
    null, receipt, capture), code('INTEGRITY_FAILURE'));
  const completed = await finalizeHostedRelease(store, { owner: OWNER, sourceRevision: REVISION }, opened.stored,
    policy, receipt, capture);
  assert.deepEqual(await new HostedReleaseStore(git.request).read(), completed);
  assert.equal(completed.checkpoint.lastCheck!.lastChangedAt, capture);
  const repeated = request(2, '12346', releaseStateDigest(completed.checkpoint));
  assert.equal((await claimHostedRelease(store, repeated, policy, repeated.startedAt)).status, 'reused');
  assert.equal(git.head, completed.commit);
  await assert.rejects(finalizeHostedRelease(store, { owner: OWNER, sourceRevision: REVISION }, opened.stored,
    policy, receipt, capture), code('SNAPSHOT_UNAVAILABLE'));

  const second = request(3, '12347', releaseStateDigest(completed.checkpoint));
  const interrupted = await claimHostedRelease(store, second, policy, second.startedAt);
  assert.ok(interrupted.stored);
  const third = request(4, '12348', releaseStateDigest(interrupted.stored.checkpoint));
  const prior = { id: 12347, run_attempt: 1, path: '.github/workflows/maintenance.yml', head_branch: 'main', head_sha: REVISION };
  git.owner = { ...prior, status: 'in_progress' };
  await assert.rejects(claimHostedRelease(store, third, policy, third.startedAt), code('RESOURCE_LIMIT'));
  git.owner = { ...prior, status: 'completed' };
  const recovered = await claimHostedRelease(store, third, policy, third.startedAt);
  assert.equal(recovered.status, 'recovered');
  assert.ok(recovered.stored);
  assert.equal(recovered.stored.checkpoint.failure, 'interrupted');
  assert.deepEqual(recovered.stored.checkpoint.lastCheck, completed.checkpoint.lastCheck);
  assert.equal((await claimHostedRelease(store,
    request(3, '12349', releaseStateDigest(recovered.stored.checkpoint)), policy, second.startedAt)).status, 'reused');
  const fresh = await claimHostedRelease(store, { ...third, predecessorSha256: releaseStateDigest(recovered.stored.checkpoint) }, policy, third.startedAt);
  assert.equal(fresh.status, 'claimed');
  assert.deepEqual(await store.read(), fresh.stored);
  assert.ok(git.calls.filter(call => call.method === 'PATCH').every(call =>
    call.path.endsWith('/maintenance-release-history') && (call.body as { force: boolean }).force === false));
});
