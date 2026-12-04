import { createHash } from 'node:crypto';
import { WinbinError } from './errors.js';
import { decodePublicationControl, validatePublicationControlAppend, validatePublicationControlHead } from './publication-journal.js';
import type { PublicationControlHead, PublicationControlStore } from './publication-journal.js';

const BASE = '/repos/rcreecy/winbin-mcp';
const REF = 'refs/heads/publication-state';
const SHA = /^[a-f0-9]{40}$/;
const HASH = /^[a-f0-9]{64}$/;
export type PublicationGitRequest = (method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown) => Promise<{ status: number; body: unknown }>;
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
function integrity(): never { throw new WinbinError('INTEGRITY_FAILURE', 'Publication Git response differs from the exact control-object policy.'); }
function object(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
function sha(value: unknown): string { if (typeof value !== 'string' || !SHA.test(value)) return integrity(); return value; }
function gitHash(type: string, bytes: Buffer): string { return createHash('sha1').update(`${type} ${bytes.length}\0`).update(bytes).digest('hex'); }
function treeHash(blob: string): string { return gitHash('tree', Buffer.concat([Buffer.from('100644 publication.json\0'), Buffer.from(blob, 'hex')])); }
function failure(status: number): never {
  throw new WinbinError(status === 409 || status === 422 ? 'SNAPSHOT_UNAVAILABLE' : status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_UNAVAILABLE',
    'Publication Git request was rejected or unavailable.');
}

/** Shared publication-only route policy for the store and authenticated transport boundary. */
export function publicationGitRoute(method: string, path: string): boolean {
  if (!path.startsWith(BASE)) return false;
  const suffix = path.slice(BASE.length);
  return method === 'GET' ? suffix === '' || suffix === '/git/ref/heads/publication-state' || /^\/git\/(commits|trees|blobs)\/[a-f0-9]{40}$/.test(suffix) :
    method === 'POST' ? ['/git/blobs', '/git/trees', '/git/commits', '/git/refs'].includes(suffix) : method === 'PATCH' && suffix === '/git/refs/heads/publication-state';
}

/** Injected authenticated, bounded JSON transport only. No default network adapter, release mutation or publication authority.
 * The transport must bound wire bytes/time before decoding; this adapter additionally bounds JSON request/response values.
 * Cooperating forward writers only: neither hosted durability nor administrator rollback resistance is established here. */
export class PublicationGitStore implements PublicationControlStore {
  constructor(private readonly request: PublicationGitRequest) {
    if (typeof request !== 'function') throw new WinbinError('INVALID_INPUT', 'An authenticated publication Git request seam is required.');
  }
  private async send(method: 'GET' | 'POST' | 'PATCH', suffix: string, body?: unknown) {
    if (!publicationGitRoute(method, `${BASE}${suffix}`)) throw new WinbinError('INVALID_INPUT', 'Unsupported publication control route.');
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
    if (!object(entry) || entry.path !== 'publication.json' || entry.mode !== '100644' || entry.type !== 'blob') return integrity();
    const blobId = sha(entry.sha);
    if (treeHash(blobId) !== treeId) return integrity();
    const blob = await this.get(`/git/blobs/${blobId}`);
    if (!object(blob) || blob.sha !== blobId || blob.encoding !== 'base64' || !Number.isSafeInteger(blob.size) ||
        (blob.size as number) < 1 || (blob.size as number) > 8192 || typeof blob.content !== 'string' || !/^[A-Za-z0-9+/=\r\n]+$/.test(blob.content)) return integrity();
    const base64 = blob.content.replace(/[\r\n]/g, ''), bytes = Buffer.from(base64, 'base64');
    if (bytes.length !== blob.size || bytes.toString('base64') !== base64 || gitHash('blob', bytes) !== blobId) return integrity();
    if ((decodePublicationControl(bytes).controlRevision === 0) !== (parent === null)) return integrity();
    return { bytes, parent, tree: treeId };
  }
  async read(): Promise<PublicationControlHead | null> {
    await this.repository();
    const result = await this.send('GET', '/git/ref/heads/publication-state');
    if (result.status === 404) return null;
    if (result.status !== 200) return failure(result.status);
    const value = result.body;
    if (!object(value) || value.ref !== REF || !object(value.object) || value.object.type !== 'commit') return integrity();
    const commit = sha(value.object.sha), current = await this.commit(commit);
    const parent = current.parent ? { commit: current.parent, bytes: (await this.commit(current.parent)).bytes } : null;
    return validatePublicationControlHead({ commit, bytes: current.bytes, parent });
  }
  async append(expected: { commit: string; digest: string } | null, bytes: Buffer): Promise<PublicationControlHead> {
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
    const canonical = validatePublicationControlAppend(current, input), blobId = gitHash('blob', canonical), treeId = treeHash(blobId);
    const blob = await this.send('POST', '/git/blobs', { content: canonical.toString('utf8'), encoding: 'utf-8' });
    if (blob.status !== 201) return failure(blob.status);
    if (!object(blob.body) || blob.body.sha !== blobId) return integrity();
    const tree = await this.send('POST', '/git/trees', { tree: [{ path: 'publication.json', mode: '100644', type: 'blob', sha: blobId }] });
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
    const ownHead = validatePublicationControlHead({ commit, bytes: actual.bytes, parent: current ? { commit: current.commit, bytes: current.bytes } : null });
    const confirm = async () => {
      try { const present = await this.read(); if (present?.commit === commit && present.bytes.equals(canonical) && present.parent?.commit === ownHead.parent?.commit) return present; }
      catch { /* Ambiguous writes never trigger a second write. */ }
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Publication CAS acknowledgement is uncertain; inspect durable control state before retrying.');
    };
    let updated;
    try { updated = await this.send(current ? 'PATCH' : 'POST', current ? '/git/refs/heads/publication-state' : '/git/refs',
      current ? { sha: commit, force: false } : { ref: REF, sha: commit }); }
    catch (error) { if (error instanceof WinbinError && error.code === 'NETWORK_FAILURE') return confirm(); throw error; }
    if (updated.status >= 500) return confirm();
    if (updated.status !== (current ? 200 : 201)) return failure(updated.status);
    if (!object(updated.body) || updated.body.ref !== REF || !object(updated.body.object) || updated.body.object.type !== 'commit' || updated.body.object.sha !== commit) return integrity();
    return ownHead;
  }
}
