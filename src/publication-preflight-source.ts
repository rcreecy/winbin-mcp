import { WinbinError } from './errors.js';
import { githubControlRequest } from './hosted-store.js';
import { decodePublicationManifest } from './publication-manifest.js';
import { snapshotPreparedPublication } from './publication-preparation.js';
import type { PreparedPublication } from './publication-preparation.js';
import type { PublicationPreflightSource } from './publication-preflight.js';
import { validatePublicationReleaseCandidate } from './release-policy.js';
import { publisherAssetRead } from './release-http.js';

const BASE = '/repos/rcreecy/winbin-mcp';
let activeReads = 0;

/** Trusted publisher configuration, not a CLI/MCP provider or a publication/rights/provenance receipt.
 * Methods issue GET only. Consumer and Git-control route policies are unchanged. */
export function createPublicationPreflightSource(candidate: PreparedPublication,
  credential = process.env.GH_TOKEN): PublicationPreflightSource {
  if (typeof credential !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(credential)) {
    throw new WinbinError('UNSUPPORTED', 'A bounded existing publisher credential is required.');
  }
  const capturedCredential = credential, assets = snapshotPreparedPublication(candidate);
  const manifestBytes = assets.get('catalog.json')!, manifest = decodePublicationManifest(manifestBytes);
  if (manifest.dataset.generation !== 1 || manifest.dataset.publication.state !== 'published') {
    throw new WinbinError('UNSUPPORTED', 'Publisher preflight reads support the bounded data-1 candidate only.');
  }
  const releaseId = manifest.dataset.publication.release.id;
  const sizes = new Map([...assets].map(([file, bytes]) => [file, bytes.length]));
  let selected = new Map<string, number>(), busy = false;
  async function read<T>(operation: () => Promise<T>): Promise<T> {
    if (busy || activeReads >= 4) throw new WinbinError('RESOURCE_LIMIT', 'Publisher preflight read admission is exhausted.');
    busy = true; activeReads++;
    try { return await operation(); }
    catch (error) {
      selected.clear();
      throw new WinbinError(error instanceof WinbinError ? error.code : 'NETWORK_FAILURE', 'Publisher preflight read failed safely.');
    } finally { busy = false; activeReads--; }
  }
  async function json(path: string): Promise<unknown> {
    const response = await githubControlRequest('GET', path, undefined, capturedCredential);
    if (response.status !== 200) throw new WinbinError(response.status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_UNAVAILABLE', 'Publisher metadata read was unsuccessful.');
    return response.body;
  }
  return Object.freeze({
    readRepository: () => read(() => json(BASE)),
    readImmutablePolicy: () => read(() => json(`${BASE}/immutable-releases`)),
    readTag: () => read(() => json(`${BASE}/git/ref/tags/data-1`)),
    readDraft: (id: string) => read(async () => {
      selected.clear();
      if (id !== releaseId) throw new WinbinError('INVALID_INPUT', 'Publisher release ID differs from its candidate.');
      const value = await json(`${BASE}/releases/${releaseId}`);
      const selection = validatePublicationReleaseCandidate(value, manifest, manifestBytes);
      const identities = new Map([['catalog.json', selection.catalogAssetId], [manifest.dataset.shards[0].file, selection.shardAssetId], ...selection.documentAssetIds]);
      selected = new Map([...identities].map(([file, assetId]) => [assetId, sizes.get(file)!]));
      return value;
    }),
    readAsset: (id: string, maximum: number) => read(async () => {
      const size = selected.get(id);
      if (typeof id !== 'string' || size === undefined || maximum !== size) {
        throw new WinbinError('INVALID_INPUT', 'Publisher asset ID or byte bound is not selected by the validated draft.');
      }
      return publisherAssetRead(id, size, capturedCredential);
    }),
  });
}
