import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { PublicationGitRequest } from '../../src/publication-git-store.js';
const BASE = '/repos/rcreecy/winbin-mcp';
const gitHash = (type: string, bytes: Buffer) => createHash('sha1').update(`${type} ${bytes.length}\0`).update(bytes).digest('hex');
const treeHash = (blob: string, file: string) => gitHash('tree', Buffer.concat([Buffer.from(`100644 ${file}\0`), Buffer.from(blob, 'hex')]));
// Synthetic API only; commit counters are not native Git object identities.
type Reply = { status: number; body: unknown };
type Commit = { sha: string; tree: { sha: string }; parents: Array<{ sha: string }> };
export class Api {
  readonly ref: string;
  readonly file: string;
  readonly branch: string;
  constructor(kind: 'publication' | 'staging' = 'publication') { this.file = kind === 'publication' ? 'publication.json' : 'staging.json'; this.branch = kind === 'publication' ? 'publication-state' : 'staging-state'; this.ref = 'refs/heads/' + this.branch; }
  head: string | null = null;
  calls: Array<{ method: string; path: string; body: unknown }> = [];
  repository: unknown = { id: 1480954989, full_name: 'rcreecy/winbin-mcp', private: false, visibility: 'public', default_branch: 'main', archived: false, disabled: false };
  blobs = new Map<string, { sha: string; size: number; encoding: string; content: string }>();
  trees = new Map<string, { sha: string; truncated: boolean; tree: Array<{ path: string; mode: string; type: string; sha: string }> }>();
  commits = new Map<string, Commit>();
  alter?: (method: string, path: string, reply: Reply) => Reply;
  beforeUpdate?: () => Promise<void>;
  ack: 'ok' | 'network' | '500' = 'ok';
  serial = 0;
  object(bytes: Buffer, parent: string | null): string {
    const blob = gitHash('blob', bytes), tree = treeHash(blob, this.file);
    this.blobs.set(blob, { sha: blob, size: bytes.length, encoding: 'base64', content: bytes.toString('base64') + '\n' });
    this.trees.set(tree, { sha: tree, truncated: false, tree: [{ path: this.file, mode: '100644', type: 'blob', sha: blob }] });
    const sha = (++this.serial).toString(16).padStart(40, '0');
    this.commits.set(sha, { sha, tree: { sha: tree }, parents: parent ? [{ sha: parent }] : [] }); return sha;
  }
  readonly request: PublicationGitRequest = async (method, path, body) => {
    this.calls.push({ method, path, body }); assert.ok(path === BASE || path.startsWith(`${BASE}/git/`));
    const suffix = path.slice(BASE.length); let reply: Reply;
    if (method === 'GET') {
      const id = suffix.split('/').at(-1)!;
      if (suffix === '') reply = { status: 200, body: this.repository };
      else if (suffix === `/git/ref/heads/${this.branch}`) reply = this.head ? { status: 200, body: { ref: this.ref, object: { type: 'commit', sha: this.head } } } : { status: 404, body: null };
      else if (suffix.startsWith('/git/commits/')) reply = { status: 200, body: this.commits.get(id) };
      else if (suffix.startsWith('/git/trees/')) reply = { status: 200, body: this.trees.get(id) };
      else reply = { status: 200, body: this.blobs.get(id) };
    } else {
      const input = body as Record<string, unknown>;
      if (suffix === '/git/blobs') {
        assert.equal(input.encoding, 'utf-8'); const bytes = Buffer.from(input.content as string), sha = gitHash('blob', bytes);
        this.blobs.set(sha, { sha, size: bytes.length, encoding: 'base64', content: bytes.toString('base64') }); reply = { status: 201, body: { sha } };
      } else if (suffix === '/git/trees') {
        assert.deepEqual(Object.keys(input), ['tree']); const entries = input.tree as Array<{ path: string; mode: string; type: string; sha: string }>;
        const sha = treeHash(entries[0]!.sha, this.file); this.trees.set(sha, { sha, truncated: false, tree: entries }); reply = { status: 201, body: { sha } };
      } else if (suffix === '/git/commits') {
        const sha = (++this.serial).toString(16).padStart(40, '0'); const value = { sha, tree: { sha: input.tree as string }, parents: (input.parents as string[]).map(sha => ({ sha })) };
        this.commits.set(sha, value); reply = { status: 201, body: value };
      } else {
        assert.ok(suffix === '/git/refs' || suffix === `/git/refs/heads/${this.branch}`);
        if (method === 'PATCH') assert.equal(input.force, false); else assert.equal(input.ref, this.ref);
        await this.beforeUpdate?.();
        const sha = input.sha as string, parent = this.commits.get(sha)!.parents[0]?.sha ?? null;
        if (parent !== this.head) return { status: 422, body: { message: 'private upstream detail' } };
        this.head = sha;
        if (this.ack === 'network') throw new Error('private token detail');
        if (this.ack === '500') return { status: 500, body: 'private upstream detail' };
        reply = { status: method === 'PATCH' ? 200 : 201, body: { ref: this.ref, object: { type: 'commit', sha } } };
      }
    }
    return this.alter?.(method, suffix, reply) ?? reply;
  };
  writes() { return this.calls.filter(call => call.method !== 'GET'); }
}
