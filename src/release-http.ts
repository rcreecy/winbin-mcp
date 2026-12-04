import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { publicIPv4 } from './download.js';
import { WinbinError } from './errors.js';

const BASE = '/repos/rcreecy/winbin-mcp';
const ID = '[1-9][0-9]{0,19}';
const ASSET = new RegExp(`^${BASE}/releases/assets/${ID}$`);
const ROUTES = new RegExp(`^${BASE}(?:/releases/tags/data-1|/releases/${ID}|/git/ref/tags/data-1|/attestations/sha256:[a-f0-9]{64}\\?per_page=4)?$`);

function validEtag(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 256 && /^(?:W\/)?"[\x21\x23-\x7e]*"$/.test(value);
}
export function releaseAssetRedirect(value: string): URL {
  if (typeof value !== 'string' || value.length > 4096) throw new WinbinError('INTEGRITY_FAILURE', 'Invalid release asset redirect.');
  let url: URL;
  try { url = new URL(value); } catch { throw new WinbinError('INTEGRITY_FAILURE', 'Invalid release asset redirect.'); }
  const keys = [...url.searchParams.keys()];
  const allowed = new Set(['jwt', 'response-content-disposition', 'response-content-type', 'rscd', 'rsct', 'se', 'sig',
    'ske', 'skoid', 'sks', 'skt', 'sktid', 'skv', 'sp', 'spr', 'sr', 'sv']);
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
      url.hostname !== 'release-assets.githubusercontent.com' ||
      !/^\/github-production-release-asset\/1480954989\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(url.pathname) ||
      keys.some(key => !allowed.has(key)) || keys.length !== new Set(keys).size ||
      url.searchParams.get('sp') !== 'r' || url.searchParams.get('sr') !== 'b' || url.searchParams.get('spr') !== 'https' ||
      !url.searchParams.get('sig') || !url.searchParams.get('jwt')) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Release asset redirect violates fixed-provider policy.');
  }
  return url;
}

export interface ReleaseRead { status: 200 | 304; bytes: Buffer; etag: string | null }
/** Fixed first-generation metadata transport. No inherited credentials or arbitrary hosts/routes. */
export async function releaseRead(path: string, maxBytes: number, etag?: string): Promise<ReleaseRead> {
  if (typeof path !== 'string' || path.length > 512 || path.trim() !== path || (!ASSET.test(path) && !ROUTES.test(path)) ||
      !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 2 * 1024 * 1024 ||
      (etag !== undefined && !validEtag(etag)) || (ASSET.test(path) && etag !== undefined)) {
    throw new WinbinError('INVALID_INPUT', 'Invalid fixed release request or limits.');
  }
  return readReleaseResponse(path, maxBytes, etag);
}

/** Publisher-only binary read. Selected IDs/bounds are owned by the trusted preflight source, never a tool caller. */
export async function publisherAssetRead(assetId: string, maxBytes: number, credential: string): Promise<Buffer> {
  if (typeof assetId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(assetId) ||
      !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 2 * 1024 * 1024 ||
      typeof credential !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(credential)) {
    throw new WinbinError('INVALID_INPUT', 'Invalid publisher asset read configuration.');
  }
  return (await readReleaseResponse(`${BASE}/releases/assets/${assetId}`, maxBytes, undefined, credential)).bytes;
}

async function readReleaseResponse(path: string, maxBytes: number, etag?: string, credential?: string): Promise<ReleaseRead> {
  const signal = AbortSignal.timeout(15000);
  const asset = ASSET.test(path);
  let url = new URL(`https://api.github.com${path}`);
  for (let hop = 0; hop <= 1; hop++) {
    if (signal.aborted) throw new WinbinError('NETWORK_FAILURE', 'Release request deadline exceeded.');
    let abort = () => {};
    let address;
    try {
      address = await Promise.race([lookup(url.hostname, { family: 4 }), new Promise<never>((_, reject) => {
        abort = () => reject(new Error('deadline')); signal.addEventListener('abort', abort, { once: true });
      })]);
    } catch { throw new WinbinError('NETWORK_FAILURE', 'Release DNS resolution failed.'); }
    finally { signal.removeEventListener('abort', abort); }
    if (!publicIPv4(address.address)) throw new WinbinError('NETWORK_FAILURE', 'Nonpublic release destination.');
    const headers: Record<string, string> = { Accept: asset ? 'application/octet-stream' : 'application/vnd.github+json',
      'Accept-Encoding': 'identity', 'User-Agent': 'winbin-mcp/0.0.0 metadata-release' };
    if (hop === 0) {
      headers['X-GitHub-Api-Version'] = '2026-03-10';
      if (credential !== undefined) headers.Authorization = `Bearer ${credential}`;
      if (etag !== undefined) headers['If-None-Match'] = etag;
    }
    const result = await new Promise<ReleaseRead | URL>((resolve, reject) => {
      const req = request(url, { headers, signal, family: 4, agent: false,
        lookup: (_host, _options, done) => done(null, address.address, 4),
      }, response => {
        const status = response.statusCode ?? 0;
        if (status === 302 && asset && hop === 0) {
          response.destroy();
          try { resolve(releaseAssetRedirect(response.headers.location ?? '')); } catch (error) { reject(error); }
          return;
        }
        if (status === 304 && hop === 0 && !asset && etag !== undefined) {
          response.destroy(); resolve({ status: 304, bytes: Buffer.alloc(0), etag }); return;
        }
        if (status !== 200) {
          response.destroy(); reject(new WinbinError(status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_UNAVAILABLE', 'Release request was not successful.')); return;
        }
        const length = response.headers['content-length'];
        const returnedEtag = hop === 0 ? response.headers.etag : undefined;
        if (returnedEtag !== undefined && !validEtag(returnedEtag)) {
          response.destroy(); reject(new WinbinError('INTEGRITY_FAILURE', 'Invalid release entity tag.')); return;
        }
        if ((length !== undefined && (!/^[0-9]+$/.test(length) || Number(length) > maxBytes)) ||
            (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity')) {
          response.destroy(); reject(new WinbinError('RESOURCE_LIMIT', 'Release response exceeds transfer policy.')); return;
        }
        const chunks: Buffer[] = []; let total = 0; let stopped = false;
        response.on('data', (chunk: Buffer) => {
          if (stopped) return;
          total += chunk.length;
          if (total > maxBytes) {
            stopped = true; reject(new WinbinError('RESOURCE_LIMIT', 'Release response exceeds its byte limit.')); response.destroy();
          } else chunks.push(chunk);
        });
        response.on('error', () => reject(new WinbinError('NETWORK_FAILURE', 'Release response interrupted.')));
        response.on('end', () => {
          if (stopped) return;
          if (length !== undefined && total !== Number(length)) {
            reject(new WinbinError('INTEGRITY_FAILURE', 'Release response length mismatch.')); return;
          }
          resolve({ status: 200, bytes: Buffer.concat(chunks, total), etag: returnedEtag ?? null });
        });
      });
      req.on('error', () => reject(new WinbinError('NETWORK_FAILURE', 'Release request failed.'))); req.end();
    });
    if (!(result instanceof URL)) return result;
    url = result;
  }
  throw new WinbinError('RESOURCE_LIMIT', 'Release redirect limit exceeded.');
}
