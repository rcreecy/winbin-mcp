import { createHash } from 'node:crypto';
import { WinbinError } from './errors.js';
import { githubControlRequest } from './hosted-store.js';
import { publisherAssetRead } from './release-http.js';
import { decodeStagingControl, validateStagingControlHead } from './staging-journal.js';
import type { StagingControlHead } from './staging-journal.js';
import { stagingOwnerMarker } from './staging-handoff.js';

const BASE = '/repos/rcreecy/winbin-mcp';
let activeInspections = 0;
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
function object(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
function integrity(): never { throw new WinbinError('INTEGRITY_FAILURE', 'Staging observation metadata is malformed, ambiguous or changed.'); }
function id(value: unknown): string {
  if (typeof value === 'number') { if (!Number.isSafeInteger(value) || value < 1) return integrity(); return String(value); }
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,19}$/.test(value)) return integrity(); return value;
}
interface AssetFact {
  file: string; assetId: string | null;
  state: 'missing' | 'starter' | 'unknown' | 'unverified' | 'conflict' | 'verified-bytes';
}
export interface StagingObservation {
  phase: 'staging-observation'; kind: 'unresolved-identity' | 'observed' | 'conflict'; observedAt: string;
  stagingCommit: string; releaseId: string | null; logicalReads: number;
  policyEnabled: boolean | null; markerMatches: boolean | null; sourceMatches: boolean | null; tagMatches: boolean | null; draftMatches: boolean | null;
  assets: AssetFact[];
  rightsEligibility: 'not-assessed'; catalogVerified: false; handoffVerified: false; retryAllowed: false; mutationAllowed: false;
}
interface SelectedAsset { id: string; state: string; size: number; digest: string | null; contentType: string }

/** Fixed read-only facts, never a recovery/rights/provenance/handoff capability. No discovery when an acknowledged ID is unavailable.
 * Takes validated historical control bytes so expired-review attempts remain inspectable without weakening current-eligibility APIs. */
export async function inspectStagingAttempt(head: StagingControlHead, releaseId: string | null,
  credential = process.env.GH_TOKEN): Promise<StagingObservation> {
  const captured = validateStagingControlHead(head), record = decodeStagingControl(captured.bytes);
  if (!record.claim || !['armed', 'handoff-armed', 'handed-off'].includes(record.phase)) throw new WinbinError('UNSUPPORTED', 'Only a retained armed/terminal staging attempt may be inspected.');
  const intent = record.claim.intent, marker = stagingOwnerMarker(record.claim.claimId);
  const files = new Map([[intent.shard.file, { size: intent.shard.compressed.size, sha256: intent.shard.compressed.sha256, types: ['application/gzip'] }],
    ...intent.documents.map(document => [document.file, { size: document.size, sha256: document.sha256,
      types: document.file === 'rights-review.json' ? ['application/json'] : document.file === 'CITATION.cff' ? ['text/plain', 'application/octet-stream'] : ['text/plain'] }] as const)]);
  const facts: AssetFact[] = [...files.keys(), 'catalog.json'].map(file => ({ file, assetId: null, state: 'missing' }));
  const result: StagingObservation = { phase: 'staging-observation', kind: 'unresolved-identity', observedAt: new Date().toISOString(),
    stagingCommit: captured.commit, releaseId, logicalReads: 0, policyEnabled: null, markerMatches: null, sourceMatches: null, tagMatches: null, draftMatches: null,
    assets: facts, rightsEligibility: 'not-assessed', catalogVerified: false, handoffVerified: false, retryAllowed: false, mutationAllowed: false };
  if (releaseId === null) { result.assets = []; return Object.freeze(result); }
  if (typeof releaseId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(releaseId)) throw new WinbinError('INVALID_INPUT', 'A known canonical staging release ID is required.');
  if (typeof credential !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(credential)) throw new WinbinError('UNSUPPORTED', 'A bounded existing inspection credential is required.');
  const capturedCredential = credential;
  if (activeInspections >= 4) throw new WinbinError('RESOURCE_LIMIT', 'Staging observation admission exceeds four.');
  activeInspections++;
  async function json(path: string): Promise<unknown> {
    result.logicalReads++;
    const response = await githubControlRequest('GET', path, undefined, capturedCredential);
    if (response.status !== 200) throw new WinbinError(response.status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_UNAVAILABLE', 'Staging inspection request was unavailable; absence and retry safety are unknown.');
    return response.body;
  }
  async function snapshot() {
    const repo = await json(BASE);
    if (!object(repo) || repo.id !== 1480954989 || repo.full_name !== 'rcreecy/winbin-mcp' || repo.private !== false || repo.visibility !== 'public' ||
        repo.default_branch !== 'main' || repo.archived !== false || repo.disabled !== false) return integrity();
    const policy = await json(`${BASE}/immutable-releases`);
    if (!object(policy) || typeof policy.enabled !== 'boolean' || typeof policy.enforced_by_owner !== 'boolean') return integrity();
    const draft = await json(`${BASE}/releases/${releaseId}`), tag = await json(`${BASE}/git/ref/tags/data-1`);
    if (!object(draft) || id(draft.id) !== releaseId || draft.url !== `https://api.github.com${BASE}/releases/${releaseId}` ||
        !Array.isArray(draft.assets) || typeof draft.draft !== 'boolean' || typeof draft.immutable !== 'boolean' || typeof draft.prerelease !== 'boolean') return integrity();
    if (draft.assets.length > 7) throw new WinbinError('RESOURCE_LIMIT', 'Staging inventory exceeds seven assets.');
    const selected = new Map<string, SelectedAsset>(), ids = new Set<string>();
    for (const asset of draft.assets) {
      if (!object(asset) || typeof asset.name !== 'string' || (!files.has(asset.name) && asset.name !== 'catalog.json') ||
          typeof asset.state !== 'string' || asset.state.length > 32 || !Number.isSafeInteger(asset.size) || (asset.size as number) < 0 ||
          typeof asset.content_type !== 'string' || asset.content_type.length > 128 || (asset.digest != null && typeof asset.digest !== 'string')) return integrity();
      const assetId = id(asset.id);
      if (selected.has(asset.name) || ids.has(assetId)) return integrity(); ids.add(assetId);
      selected.set(asset.name, { id: assetId, state: asset.state, size: asset.size as number, digest: typeof asset.digest === 'string' ? asset.digest : null, contentType: asset.content_type });
    }
    return { policyEnabled: policy.enabled, ownerEnforced: policy.enforced_by_owner,
      markerMatches: draft.body === marker, sourceMatches: draft.target_commitish === intent.sourceRevision,
      draftMatches: draft.tag_name === 'data-1' && draft.draft && !draft.immutable && !draft.prerelease,
      tagMatches: object(tag) && tag.ref === 'refs/tags/data-1' && object(tag.object) && tag.object.type === 'commit' && tag.object.sha === intent.sourceRevision,
      assets: facts.map(fact => [fact.file, selected.get(fact.file) ?? null] as const) };
  }
  try {
    const first = await snapshot();
    result.policyEnabled = first.policyEnabled; result.markerMatches = first.markerMatches; result.sourceMatches = first.sourceMatches;
    result.tagMatches = first.tagMatches; result.draftMatches = first.draftMatches;
    const owned = first.markerMatches && first.sourceMatches && first.tagMatches && first.draftMatches;
    result.kind = owned && first.policyEnabled ? 'observed' : 'conflict';
    for (let index = 0; index < first.assets.length; index++) {
      const [file, asset] = first.assets[index]!, fact = facts[index]!; if (!asset) continue; fact.assetId = asset.id;
      const expected = files.get(file);
      if (asset.state === 'starter') { fact.state = 'starter'; continue; }
      if (asset.state !== 'uploaded') { fact.state = 'unknown'; continue; }
      if (!expected) { fact.state = 'unverified'; continue; } // Catalog identity is ID-dependent; only normal eligible preflight may verify it.
      if (asset.size !== expected.size || asset.digest !== `sha256:${expected.sha256}` || !expected.types.includes(asset.contentType)) { fact.state = 'conflict'; continue; }
      if (!owned) { fact.state = 'unverified'; continue; }
      result.logicalReads++;
      const bytes = await publisherAssetRead(asset.id, expected.size, capturedCredential);
      fact.state = bytes.length === expected.size && digest(bytes) === expected.sha256 ? 'verified-bytes' : 'conflict';
    }
    const final = await snapshot();
    if (JSON.stringify(first) !== JSON.stringify(final)) return integrity();
    if (facts.some(fact => fact.state === 'conflict')) result.kind = 'conflict';
    result.observedAt = new Date().toISOString(); return Object.freeze(result);
  } catch (error) {
    throw new WinbinError(error instanceof WinbinError ? error.code : 'NETWORK_FAILURE', 'Staging inspection failed safely; mutation/retry authority remains unavailable.');
  } finally { activeInspections--; }
}
