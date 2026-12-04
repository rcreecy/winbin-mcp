import { WinbinError } from './errors.js';
import { githubControlRequest } from './hosted-store.js';
import { publicationGitRoute } from './publication-git-store.js';
import { assertGitControlRefBody } from './git-control-store.js';
import type { PublicationGitRequest } from './publication-git-store.js';

let activeRequests = 0;

/** Developer/operator configuration only; never exposed as CLI/MCP arguments or publication permission.
 * Defaults to GET only. Selecting control-write permits only the fixed Git control routes, not release APIs.
 * Credentials are captured privately; the existing M3 network transport supplies DNS/TLS/stream limits. */
export function createPublicationGitRequest(access: 'read-only' | 'control-write' = 'read-only',
  credential = process.env.GH_TOKEN): PublicationGitRequest {
  if (access !== 'read-only' && access !== 'control-write') throw new WinbinError('INVALID_INPUT', 'Unsupported publication control access.');
  if (typeof credential !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(credential)) {
    throw new WinbinError('UNSUPPORTED', 'A bounded existing developer credential is required for publication control access.');
  }
  const capturedCredential = credential;
  return async (method, path, body) => {
    if (typeof path !== 'string' || !publicationGitRoute(method, path)) throw new WinbinError('INVALID_INPUT', 'Unsupported publication control route.');
    if (access === 'read-only' && method !== 'GET') throw new WinbinError('UNSUPPORTED', 'This publication control transport is read-only.');
    if (method === 'GET' && body !== undefined) throw new WinbinError('INVALID_INPUT', 'Publication control reads cannot carry a body.');
    let capturedBody: unknown;
    if (body !== undefined) {
      let encoded: string | undefined;
      try { encoded = JSON.stringify(body); } catch { throw new WinbinError('INVALID_INPUT', 'Invalid publication control request body.'); }
      if (typeof encoded !== 'string') throw new WinbinError('INVALID_INPUT', 'Invalid publication control request body.');
      if (Buffer.byteLength(encoded) > 32768) throw new WinbinError('RESOURCE_LIMIT', 'Publication control request exceeds 32 KiB.');
      capturedBody = JSON.parse(encoded) as unknown;
    }
    assertGitControlRefBody('publication', method, path, capturedBody);
    if (activeRequests >= 4) throw new WinbinError('RESOURCE_LIMIT', 'Publication control request concurrency exceeds four.');
    activeRequests++;
    try { return await githubControlRequest(method, path, capturedBody, capturedCredential); }
    catch (error) {
      throw new WinbinError(error instanceof WinbinError ? error.code : 'NETWORK_FAILURE', 'Publication control transport failed safely.');
    } finally { activeRequests--; }
  };
}
