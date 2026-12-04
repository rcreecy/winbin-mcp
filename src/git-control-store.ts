import { createHash } from 'node:crypto';
import { WinbinError } from './errors.js';

const BASE = '/repos/rcreecy/winbin-mcp';
export type GitControlKind = 'publication' | 'staging';
const profiles = {
  publication: { branch: 'publication-state', ref: 'refs/heads/publication-state', file: 'publication.json' },
  staging: { branch: 'staging-state', ref: 'refs/heads/staging-state', file: 'staging.json' },
} as const;
export interface GitControlHead { commit: string; bytes: Buffer; parent: { commit: string; bytes: Buffer } | null }
const SHA = /^[a-f0-9]{40}$/;
const HASH = /^[a-f0-9]{64}$/;
export type GitControlRequest = (method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown) => Promise<{ status: number; body: unknown }>;
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
function integrity(): never { throw new WinbinError('INTEGRITY_FAILURE', 'Publication Git response differs from the exact control-object policy.'); }
function object(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
function sha(value: unknown): string { if (typeof value !== 'string' || !SHA.test(value)) return integrity(); return value; }
function gitHash(type: string, bytes: Buffer): string { return createHash('sha1').update(`${type} ${bytes.length}\0`).update(bytes).digest('hex'); }
function treeHash(blob: string, file: string): string { return gitHash('tree', Buffer.concat([Buffer.from(`100644 ${file}\0`), Buffer.from(blob, 'hex')])); }
function failure(status: number): never {
  throw new WinbinError(status === 409 || status === 422 ? 'SNAPSHOT_UNAVAILABLE' : status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_UNAVAILABLE',
    'Publication Git request was rejected or unavailable.');
}

/** Internal fixed-profile route policy. Concrete wrappers choose the profile, never a CLI/MCP argument. */
export function gitControlRoute(kind: GitControlKind, method: string, path: string): boolean {
  if (!Object.hasOwn(profiles, kind)) return false;
  const profile = profiles[kind];
  if (!profile || typeof path !== 'string') return false;
  if (!path.startsWith(BASE)) return false;
  const suffix = path.slice(BASE.length);
  return method === 'GET' ? suffix === '' || suffix === `/git/ref/heads/${profile.branch}` || /^\/git\/(commits|trees|blobs)\/[a-f0-9]{40}$/.test(suffix) :
    method === 'POST' ? ['/git/blobs', '/git/trees', '/git/commits', '/git/refs'].includes(suffix) : method === 'PATCH' && suffix === `/git/refs/heads/${profile.branch}`;
}

/** Ref identity and non-force policy are part of the namespace boundary, not merely the endpoint path. */
export function assertGitControlRefBody(kind: GitControlKind, method: string, path: string, body: unknown): void {
  const profile = profiles[kind];
  if (method !== 'PATCH' && !(method === 'POST' && path === `${BASE}/git/refs`)) return;
  const keys = method === 'POST' ? ['ref', 'sha'] : ['sha', 'force'];
  if (!profile || !object(body) || Object.keys(body).length !== 2 || !keys.every(key => Object.hasOwn(body, key)) ||
      typeof body.sha !== 'string' || !SHA.test(body.sha) || (method === 'POST' ? body.ref !== profile.ref : body.force !== false)) {
    throw new WinbinError('INVALID_INPUT', 'Git control ref body violates its fixed namespace or non-force policy.');
  }
}

/** Injected authenticated, bounded JSON transport only. No default network adapter, release mutation or publication authority.
 * The transport must bound wire bytes/time before decoding; this adapter additionally bounds JSON request/response values.
 * Cooperating forward writers only: neither hosted durability nor administrator rollback resistance is established here. */
export abstract class GitControlStore {
  private readonly profile: typeof profiles[GitControlKind];
  protected abstract validateControlHead(value: GitControlHead): GitControlHead;
  protected abstract validateControlAppend(previous: GitControlHead | null, bytes: Buffer): Buffer;
  protected abstract controlRevision(bytes: Buffer): number;
  protected constructor(private readonly request: GitControlRequest, private readonly kind: GitControlKind) {
    if (!Object.hasOwn(profiles, kind)) throw new WinbinError('INVALID_INPUT', 'Invalid Git control profile.');
    this.profile = profiles[kind];
    if (!this.profile) throw new WinbinError('INVALID_INPUT', 'Invalid Git control profile.');
    if (typeof request !== 'function') throw new WinbinError('INVALID_INPUT', 'An authenticated publication Git request seam is required.');
  }
  private async send(method: 'GET' | 'POST' | 'PATCH', suffix: string, body?: unknown) {
    if (!gitControlRoute(this.kind, method, `${BASE}${suffix}`)) throw new WinbinError('INVALID_INPUT', 'Unsupported publication control route.');
    if (body !== undefined && Buffer.byteLength(JSON.stringify(body)) > 32768) throw new WinbinError('RESOURCE_LIMIT', 'Publication Git request exceeds 32 KiB.');
    let result;
    try { result = await this.request(method, `${BASE}${suffix}`, body); }
    catch (error) { throw new WinbinError(error instanceof WinbinError ? error.code : 'NETWORK_FAILURE', 'Publication Git request failed safely.'); }
    if (!result || !Number.isInteger(result.status) || result.status < 100 || result.status > 599) return integrity();
    // Discard upstream error bodies without exposing them or allocating copies of them.
    if (result.status !== 200 && result.status !== 201) return { status: result.status, body: null };
    let encoded: string;
    try { encoded = JSON.stringify(result.body); }
    catch { return integrity(); }
    if (typeof encoded !== 'string') return integrity();
    if (Buffer.byteLength(encoded) > 65536) throw new WinbinError('RESOURCE_LIMIT', 'Publication Git response exceeds 64 KiB.');
    return { status: result.status, body: JSON.parse(encoded) as unknown };
  }
  private async get(suffix: string): Promise<unknown> {
    const result = await this.send('GET', suffix);
    if (result.status !== 200) return failure(result.status);
    return result.body;
  }
  private async repository(): Promise<void> {
    const value = await this.get('');
    if (!object(value) || value.id !== 1480954989 || value.full_name !== 'rcreecy/winbin-mcp' || value.private !== false ||
        value.visibility !== 'public' || value.default_branch !== 'main' || value.archived !== false || value.disabled !== false) return integrity();
  }
  private async commit(commit: string): Promise<{ bytes: Buffer; parent: string | null; tree: string }> {
    const value = await this.get(`/git/commits/${sha(commit)}`);
    if (!object(value) || value.sha !== commit || !object(value.tree) || !Array.isArray(value.parents) || value.parents.length > 1) return integrity();
    const parent = value.parents.length ? object(value.parents[0]) ? sha(value.parents[0].sha) : integrity() : null;
    const treeId = sha(value.tree.sha), tree = await this.get(`/git/trees/${treeId}`);
    if (!object(tree) || tree.sha !== treeId || tree.truncated !== false || !Array.isArray(tree.tree) || tree.tree.length !== 1) return integrity();
    const entry = tree.tree[0];
    if (!object(entry) || entry.path !== this.profile.file || entry.mode !== '100644' || entry.type !== 'blob') return integrity();
    const blobId = sha(entry.sha);
    if (treeHash(blobId, this.profile.file) !== treeId) return integrity();
    const blob = await this.get(`/git/blobs/${blobId}`);
    if (!object(blob) || blob.sha !== blobId || blob.encoding !== 'base64' || !Number.isSafeInteger(blob.size) ||
        (blob.size as number) < 1 || (blob.size as number) > 8192 || typeof blob.content !== 'string' || !/^[A-Za-z0-9+/=\r\n]+$/.test(blob.content)) return integrity();
    const base64 = blob.content.replace(/[\r\n]/g, ''), bytes = Buffer.from(base64, 'base64');
    if (bytes.length !== blob.size || bytes.toString('base64') !== base64 || gitHash('blob', bytes) !== blobId) return integrity();
    if ((this.controlRevision(bytes) === 0) !== (parent === null)) return integrity();
    return { bytes, parent, tree: treeId };
  }
  async read(): Promise<GitControlHead | null> {
    await this.repository();
    const result = await this.send('GET', `/git/ref/heads/${this.profile.branch}`);
    if (result.status === 404) return null;
    if (result.status !== 200) return failure(result.status);
    const value = result.body;
    if (!object(value) || value.ref !== this.profile.ref || !object(value.object) || value.object.type !== 'commit') return integrity();
    const commit = sha(value.object.sha), current = await this.commit(commit);
    const parent = current.parent ? { commit: current.parent, bytes: (await this.commit(current.parent)).bytes } : null;
    return this.validateControlHead({ commit, bytes: current.bytes, parent });
  }
  async append(expected: { commit: string; digest: string } | null, bytes: Buffer): Promise<GitControlHead> {
    if (expected !== null && (!object(expected) || Object.keys(expected).length !== 2 || !Object.hasOwn(expected, 'commit') || !Object.hasOwn(expected, 'digest') ||
        typeof expected.commit !== 'string' || !SHA.test(expected.commit) || typeof expected.digest !== 'string' || !HASH.test(expected.digest))) {
      throw new WinbinError('INVALID_INPUT', 'Invalid expected publication predecessor.');
    }
    // Snapshot before the first await. A caller cannot change its expected head or bounded control bytes mid-operation.
    const predecessor = expected ? { ...expected } : null;
    if (!Buffer.isBuffer(bytes) || bytes.length > 8192) throw new WinbinError('RESOURCE_LIMIT', 'Publication control exceeds 8 KiB.');
    const input = Buffer.from(bytes), current = await this.read();
    if ((current?.commit ?? null) !== (predecessor?.commit ?? null) || (current && digest(current.bytes) !== predecessor?.digest)) {
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Publication predecessor changed.');
    }
    const canonical = this.validateControlAppend(current, input), blobId = gitHash('blob', canonical), treeId = treeHash(blobId, this.profile.file);
    const blob = await this.send('POST', '/git/blobs', { content: canonical.toString('utf8'), encoding: 'utf-8' });
    if (blob.status !== 201) return failure(blob.status);
    if (!object(blob.body) || blob.body.sha !== blobId) return integrity();
    const tree = await this.send('POST', '/git/trees', { tree: [{ path: this.profile.file, mode: '100644', type: 'blob', sha: blobId }] });
    if (tree.status !== 201) return failure(tree.status);
    if (!object(tree.body) || tree.body.sha !== treeId) return integrity();
    const parents = current ? [current.commit] : [];
    const created = await this.send('POST', '/git/commits', { message: 'chore: checkpoint final publication control', tree: treeId, parents });
    if (created.status !== 201) return failure(created.status);
    const value = created.body;
    if (!object(value) || !object(value.tree) || value.tree.sha !== treeId || !Array.isArray(value.parents) ||
        JSON.stringify(value.parents.map(parent => object(parent) ? parent.sha : null)) !== JSON.stringify(parents)) return integrity();
    const commit = sha(value.sha), actual = await this.commit(commit);
    if (actual.tree !== treeId || actual.parent !== (current?.commit ?? null) || !actual.bytes.equals(canonical)) return integrity();
    const ownHead = this.validateControlHead({ commit, bytes: actual.bytes, parent: current ? { commit: current.commit, bytes: current.bytes } : null });
    const confirm = async () => {
      try { const present = await this.read(); if (present?.commit === commit && present.bytes.equals(canonical) && present.parent?.commit === ownHead.parent?.commit) return present; }
      catch { /* Ambiguous writes never trigger a second write. */ }
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Publication CAS acknowledgement is uncertain; inspect durable control state before retrying.');
    };
    let updated;
    try { updated = await this.send(current ? 'PATCH' : 'POST', current ? `/git/refs/heads/${this.profile.branch}` : '/git/refs',
      current ? { sha: commit, force: false } : { ref: this.profile.ref, sha: commit }); }
    catch (error) { if (error instanceof WinbinError && error.code === 'NETWORK_FAILURE') return confirm(); throw error; }
    if (updated.status >= 500) return confirm();
    if (updated.status !== (current ? 200 : 201)) return failure(updated.status);
    if (!object(updated.body) || updated.body.ref !== this.profile.ref || !object(updated.body.object) || updated.body.object.type !== 'commit' || updated.body.object.sha !== commit) return integrity();
    return ownHead;
  }
}
