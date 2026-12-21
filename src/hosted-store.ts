import { claimCheckpoint, decodeCheckpoint, encodeCheckpoint, checkpointDigest, finalizeCheckpoint } from './checkpoint.js';
import type { Checkpoint, CheckpointOwner } from './checkpoint.js';
import { checkReleaseSuccessor, decodeReleaseState, encodeReleaseState, releaseStateDigest } from './hosted-release-check.js';
import type { HostedReleaseState } from './hosted-release-check.js';
import { WinbinError } from './errors.js';
import { request as httpsRequest } from 'node:https';
import { lookup } from 'node:dns/promises';
import { publicIPv4 } from './download.js';

const BASE = '/repos/rcreecy/winbin-mcp';
type StateBranch = 'maintenance-state' | 'maintenance-release-history';
const SHA = /^[a-f0-9]{40}$/;
const MAX_RESPONSE = 65536;

type CheckpointLink = { generation: number; previousDigest: string | null };
interface StoredState<State> { commit: string; checkpoint: State }
export type StoredCheckpoint = StoredState<Checkpoint>;
interface StateCodec<State> {
  encode(state: State): Buffer;
  decode(bytes: Buffer): State;
  digest(state: State): string;
  successor(previous: State, next: State): void;
}
export interface HostedResponse { status: number; body: unknown }
export type HostedRequest = (method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown) => Promise<HostedResponse>;

function integrity(message: string): never { throw new WinbinError('INTEGRITY_FAILURE', message); }
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function hash(value: unknown): string {
  if (typeof value !== 'string' || !SHA.test(value)) return integrity('Invalid hosted Git object identity.');
  return value;
}

function checkSuccessor(previous: Checkpoint, next: Checkpoint): void {
  const digest = checkpointDigest(previous);
  let expected: Checkpoint | null;
  try {
    switch (next.processing.state) {
      case 'processing':
        // Check the transition's shape. The claim path separately verifies a prior owner is terminal.
        expected = claimCheckpoint(previous, digest, next.sourceRevision, next.owner, next.processing.lastAttemptAt!, true);
        break;
      case 'processed_partial':
        expected = finalizeCheckpoint(previous, digest, { state: 'processed_partial', observation: next.observation! },
          next.processing.lastSuccessAt!);
        break;
      case 'failed':
        // Schema 1 retains the attempt start on failure and has no finalization timestamp.
        expected = finalizeCheckpoint(previous, digest, { state: 'failed', errorCode: next.processing.errorCode! },
          next.processing.lastAttemptAt!);
        break;
      default:
        expected = null;
    }
  } catch (error) {
    if (!(error instanceof WinbinError)) throw error;
    return integrity('Hosted checkpoint is not a valid maintenance transition.');
  }
  if (!expected || !encodeCheckpoint(expected).equals(encodeCheckpoint(next))) {
    integrity('Hosted checkpoint is not a valid maintenance transition.');
  }
}
function allowedRoute(method: string, path: string, branch: StateBranch): boolean {
  if (!path.startsWith(BASE)) return false;
  const suffix = path.slice(BASE.length);
  if (method === 'GET') return suffix === '' || suffix === `/git/ref/heads/${branch}` ||
    /^\/git\/(commits|trees|blobs)\/[a-f0-9]{40}$/.test(suffix) ||
    /^\/actions\/runs\/[1-9][0-9]{0,19}\/attempts\/[1-9][0-9]{0,3}$/.test(suffix);
  if (method === 'POST') return ['/git/blobs', '/git/trees', '/git/commits', '/git/refs'].includes(suffix);
  return method === 'PATCH' && suffix === `/git/refs/heads/${branch}`;
}

/** Internal fixed-host transport. Store/wrapper callers must enforce their own route and request policy. */
export const githubControlRequest = async (method: Parameters<HostedRequest>[0], path: string, body?: unknown,
  credential = process.env.GH_TOKEN): Promise<HostedResponse> => {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2026-03-10',
    'User-Agent': 'winbin-mcp/0.0.0 bounded-maintenance', 'Accept-Encoding': 'identity', 'Cache-Control': 'no-cache',
  };
  if (credential) headers.Authorization = `Bearer ${credential}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const signal = AbortSignal.timeout(15000);
  let abort: () => void = () => {};
  let addresses;
  try {
    addresses = await Promise.race([lookup('api.github.com', { family: 4, all: true }), new Promise<never>((_, reject) => {
      abort = () => reject(new WinbinError('NETWORK_FAILURE', 'Hosted DNS deadline exceeded'));
      signal.addEventListener('abort', abort, { once: true });
    })]);
  } catch { throw new WinbinError('NETWORK_FAILURE', 'Hosted DNS resolution failed'); }
  finally { signal.removeEventListener('abort', abort); }
  // Select only a validated public address from this one lookup; never connect to a refused answer.
  const address = addresses.find(answer => answer.family === 4 && publicIPv4(answer.address));
  if (!address) throw new WinbinError('NETWORK_FAILURE', `No public hosted API address (${addresses.length} IPv4 answers)`);
  return new Promise<HostedResponse>((resolve, reject) => {
    const request = httpsRequest({ protocol: 'https:', hostname: 'api.github.com', path, method, headers,
      signal, agent: false, family: 4, lookup: (_host, _options, done) => done(null, address.address, 4) }, response => {
      const status = response.statusCode ?? 0;
      // Redirects are never followed. Error bodies are discarded without logging them.
      if (status !== 200 && status !== 201) { response.destroy(); resolve({ status, body: null }); return; }
      const declared = response.headers['content-length'];
      if ((declared && (!/^\d+$/.test(declared) || Number(declared) > MAX_RESPONSE)) ||
          (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity')) {
        response.destroy(); reject(new WinbinError('RESOURCE_LIMIT', 'Hosted response exceeds transfer policy')); return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (part: Buffer) => {
        size += part.length;
        if (size > MAX_RESPONSE) { reject(new WinbinError('RESOURCE_LIMIT', 'Hosted state response exceeds 64 KiB')); response.destroy(); }
        else chunks.push(part);
      });
      response.on('error', () => reject(new WinbinError('NETWORK_FAILURE', 'Hosted state response interrupted')));
      response.on('end', () => {
        try { resolve({ status, body: size ? JSON.parse(Buffer.concat(chunks, size).toString('utf8')) : null }); }
        catch { reject(new WinbinError('INTEGRITY_FAILURE', 'Hosted state response is not JSON')); }
      });
    });
    request.on('error', () => reject(new WinbinError('NETWORK_FAILURE', 'Hosted state request failed')));
    request.end(body === undefined ? undefined : JSON.stringify(body));
  });
};

function responseError(status: number): never {
  if (status === 409 || status === 422) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Hosted state changed or Git update was rejected.');
  if (status === 429) throw new WinbinError('RATE_LIMITED', 'Hosted state request was rate limited.');
  throw new WinbinError('UPSTREAM_UNAVAILABLE', 'Hosted state request was not successful.');
}
function rootState(checkpoint: CheckpointLink, parents: string[]): void {
  if ((parents.length === 0) !== (checkpoint.generation === 0)) {
    return integrity('Hosted root checkpoint and parent identity disagree.');
  }
}

/** Internal Git control records only. Both scope codecs validate root content and transitions. */
class HostedStateStore<State extends CheckpointLink> {
  constructor(private readonly branch: StateBranch, private readonly codec: StateCodec<State>,
    private readonly request: HostedRequest) {}

  private async send(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<HostedResponse> {
    if (!allowedRoute(method, path, this.branch)) throw new WinbinError('INVALID_INPUT', 'Unsupported hosted state route.');
    if (body !== undefined && Buffer.byteLength(JSON.stringify(body)) > 32768) {
      throw new WinbinError('RESOURCE_LIMIT', 'Hosted write body exceeds 32 KiB.');
    }
    let response: HostedResponse;
    try { response = await this.request(method, path, body); }
    catch (error) {
      if (error instanceof WinbinError) throw error;
      throw new WinbinError('NETWORK_FAILURE', 'Hosted state request failed.');
    }
    if (!Number.isInteger(response.status) || response.status < 100 || response.status > 599) return integrity('Invalid hosted response status.');
    if (Buffer.byteLength(JSON.stringify(response.body) ?? '') > MAX_RESPONSE) {
      throw new WinbinError('RESOURCE_LIMIT', 'Hosted state response exceeds 64 KiB.');
    }
    return response;
  }

  private async get(path: string): Promise<unknown> {
    const response = await this.send('GET', `${BASE}${path}`);
    if (response.status !== 200) return responseError(response.status);
    return response.body;
  }

  private async readCommit(commit: string): Promise<{ checkpoint: State; parents: string[] }> {
    hash(commit);
    const value = await this.get(`/git/commits/${commit}`);
    if (!object(value) || value.sha !== commit || !object(value.tree) || !Array.isArray(value.parents) || value.parents.length > 1) {
      return integrity('Invalid hosted state commit.');
    }
    const parents = value.parents.map(parent => object(parent) ? hash(parent.sha) : integrity('Invalid hosted parent.'));
    const treeSha = hash(value.tree.sha);
    const tree = await this.get(`/git/trees/${treeSha}`);
    if (!object(tree) || tree.sha !== treeSha || tree.truncated !== false || !Array.isArray(tree.tree) || tree.tree.length !== 1) {
      return integrity('Hosted state tree must contain exactly one file.');
    }
    const entry: unknown = tree.tree[0];
    if (!object(entry) || entry.path !== 'checkpoint.json' || entry.mode !== '100644' || entry.type !== 'blob') {
      return integrity('Hosted state tree contains an unsupported entry.');
    }
    const blobSha = hash(entry.sha);
    const blob = await this.get(`/git/blobs/${blobSha}`);
    if (!object(blob) || blob.sha !== blobSha || blob.encoding !== 'base64' || !Number.isSafeInteger(blob.size) ||
        (blob.size as number) < 1 || (blob.size as number) > 16384 || typeof blob.content !== 'string' ||
        !/^[A-Za-z0-9+/=\r\n]+$/.test(blob.content)) return integrity('Invalid hosted checkpoint blob.');
    const base64 = blob.content.replace(/[\r\n]/g, '');
    const bytes = Buffer.from(base64, 'base64');
    if (bytes.length !== blob.size || bytes.length > 16384 || bytes.toString('base64') !== base64) {
      return integrity('Hosted checkpoint blob size or encoding mismatch.');
    }
    const checkpoint = this.codec.decode(bytes);
    rootState(checkpoint, parents);
    return { checkpoint, parents };
  }

  async read(): Promise<StoredState<State> | null> {
    const response = await this.send('GET', `${BASE}/git/ref/heads/${this.branch}`);
    if (response.status === 404) return null;
    if (response.status !== 200) return responseError(response.status);
    const value = response.body;
    if (!object(value) || value.ref !== `refs/heads/${this.branch}` || !object(value.object) || value.object.type !== 'commit') {
      return integrity('Invalid hosted state reference.');
    }
    const commit = hash(value.object.sha);
    const current = await this.readCommit(commit);
    if (current.parents.length === 1) {
      const previous = await this.readCommit(current.parents[0]!);
      if (current.checkpoint.generation !== previous.checkpoint.generation + 1 ||
          current.checkpoint.previousDigest !== this.codec.digest(previous.checkpoint)) return integrity('Hosted checkpoint predecessor does not match.');
      this.codec.successor(previous.checkpoint, current.checkpoint);
    }
    return { commit, checkpoint: current.checkpoint };
  }

  async append(previous: StoredState<State> | null, next: State): Promise<StoredState<State>> {
    const encoded = this.codec.encode(next);
    const checked = this.codec.decode(encoded);
    if (previous) {
      hash(previous.commit);
      this.codec.decode(this.codec.encode(previous.checkpoint));
      if (checked.generation !== previous.checkpoint.generation + 1 || checked.previousDigest !== this.codec.digest(previous.checkpoint)) {
        throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Checkpoint successor does not match its expected predecessor.');
      }
      this.codec.successor(previous.checkpoint, checked);
    } else rootState(checked, []);
    const current = await this.read();
    if (current?.commit !== previous?.commit || (current && previous && this.codec.digest(current.checkpoint) !== this.codec.digest(previous.checkpoint))) {
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Hosted state no longer matches the expected predecessor.');
    }
    const blob = await this.send('POST', `${BASE}/git/blobs`, { content: encoded.toString('utf8'), encoding: 'utf-8' });
    if (blob.status !== 201) return responseError(blob.status);
    if (!object(blob.body)) return integrity('Invalid hosted blob creation response.');
    const blobSha = hash(blob.body.sha);
    const tree = await this.send('POST', `${BASE}/git/trees`, { tree: [{ path: 'checkpoint.json', mode: '100644', type: 'blob', sha: blobSha }] });
    if (tree.status !== 201) return responseError(tree.status);
    if (!object(tree.body)) return integrity('Invalid hosted tree creation response.');
    const treeSha = hash(tree.body.sha);
    const parents = previous ? [previous.commit] : [];
    const created = await this.send('POST', `${BASE}/git/commits`, { message: `chore: checkpoint bounded maintenance generation ${checked.generation}`,
      tree: treeSha, parents });
    if (created.status !== 201) return responseError(created.status);
    if (!object(created.body) || !object(created.body.tree) || created.body.tree.sha !== treeSha || !Array.isArray(created.body.parents) ||
        JSON.stringify(created.body.parents.map(parent => object(parent) ? parent.sha : null)) !== JSON.stringify(parents)) {
      return integrity('Invalid hosted commit creation response.');
    }
    const commit = hash(created.body.sha);
    const confirm = async (): Promise<StoredState<State>> => {
      const present = await this.read();
      if (present?.commit === commit && this.codec.digest(present.checkpoint) === this.codec.digest(checked)) return present;
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Hosted state update acknowledgement is ambiguous; inspect before retrying.');
    };
    let updated: HostedResponse;
    try {
      updated = await this.send(previous ? 'PATCH' : 'POST', `${BASE}/git/refs${previous ? `/heads/${this.branch}` : ''}`,
        previous ? { sha: commit, force: false } : { ref: `refs/heads/${this.branch}`, sha: commit });
    } catch (error) {
      if (error instanceof WinbinError && error.code === 'NETWORK_FAILURE') return confirm();
      throw error;
    }
    if (updated.status >= 500) return confirm();
    if (updated.status !== (previous ? 200 : 201)) return responseError(updated.status);
    if (!object(updated.body) || updated.body.ref !== `refs/heads/${this.branch}` || !object(updated.body.object) ||
        updated.body.object.type !== 'commit' || updated.body.object.sha !== commit) return integrity('Hosted reference update returned unexpected identity.');
    return { commit, checkpoint: checked };
  }

  async priorOwnerTerminal(owner: CheckpointOwner, sourceRevision: string): Promise<boolean> {
    if (!owner || typeof owner.runId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(owner.runId) ||
        !Number.isSafeInteger(owner.attempt) || owner.attempt < 1 || owner.attempt > 1000 ||
        typeof sourceRevision !== 'string' || !SHA.test(sourceRevision)) {
      throw new WinbinError('INVALID_INPUT', 'Invalid hosted maintenance owner.');
    }
    const value = await this.get(`/actions/runs/${owner.runId}/attempts/${owner.attempt}`);
    if (!object(value) || !Number.isSafeInteger(value.id) || String(value.id) !== owner.runId || value.run_attempt !== owner.attempt ||
        value.path !== '.github/workflows/maintenance.yml' || value.head_branch !== 'main' || value.head_sha !== sourceRevision ||
        !['completed', 'queued', 'in_progress', 'requested', 'waiting', 'pending'].includes(value.status as string)) {
      return integrity('Prior maintenance owner cannot be verified.');
    }
    return value.status === 'completed';
  }

  async assertPublicRepository(): Promise<void> {
    const value = await this.get('');
    if (!object(value) || value.full_name !== 'rcreecy/winbin-mcp' || value.private !== false ||
        value.visibility !== 'public' || value.default_branch !== 'main' || value.archived !== false || value.disabled !== false) {
      throw new WinbinError('UNSUPPORTED', 'Hosted maintenance requires the expected public, active repository and main branch.');
    }
  }
}

export class HostedStore extends HostedStateStore<Checkpoint> {
  constructor(request: HostedRequest = githubControlRequest) {
    super('maintenance-state', { encode: encodeCheckpoint, decode: decodeCheckpoint,
      digest: checkpointDigest, successor: checkSuccessor }, request);
  }
}

/** The release scope has no default transport or scheduled caller. */
export class HostedReleaseStore extends HostedStateStore<HostedReleaseState> {
  constructor(request: HostedRequest) {
    super('maintenance-release-history', { encode: encodeReleaseState, decode: decodeReleaseState,
      digest: releaseStateDigest, successor: checkReleaseSuccessor }, request);
  }
}
