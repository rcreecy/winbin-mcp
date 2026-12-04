import { WinbinError } from './errors.js';
import { githubControlRequest } from './hosted-store.js';
import { stagingGitRoute } from './staging-git-store.js';
import { assertGitControlRefBody } from './git-control-store.js';
import type { StagingGitRequest } from './staging-git-store.js';

let activeRequests = 0;
/** Operator configuration only. Default GET-only access; selecting control-write is not authorization to invoke it live. */
export function createStagingGitRequest(access: 'read-only' | 'control-write' = 'read-only', credential = process.env.GH_TOKEN): StagingGitRequest {
  if (access !== 'read-only' && access !== 'control-write') throw new WinbinError('INVALID_INPUT', 'Unsupported staging control access.');
  if (typeof credential !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(credential)) throw new WinbinError('UNSUPPORTED', 'A bounded existing operator credential is required.');
  const capturedCredential = credential;
  return async (method, path, body) => {
    if (typeof path !== 'string' || !stagingGitRoute(method, path)) throw new WinbinError('INVALID_INPUT', 'Unsupported staging control route.');
    if (access === 'read-only' && method !== 'GET') throw new WinbinError('UNSUPPORTED', 'This staging control transport is read-only.');
    if (method === 'GET' && body !== undefined) throw new WinbinError('INVALID_INPUT', 'Staging control reads cannot carry a body.');
    let capturedBody: unknown;
    if (body !== undefined) {
      let encoded: string | undefined;
      try { encoded = JSON.stringify(body); } catch { throw new WinbinError('INVALID_INPUT', 'Invalid staging control request body.'); }
      if (typeof encoded !== 'string') throw new WinbinError('INVALID_INPUT', 'Invalid staging control request body.');
      if (Buffer.byteLength(encoded) > 32768) throw new WinbinError('RESOURCE_LIMIT', 'Staging control request exceeds 32 KiB.');
      capturedBody = JSON.parse(encoded) as unknown;
    }
    assertGitControlRefBody('staging', method, path, capturedBody);
    if (activeRequests >= 4) throw new WinbinError('RESOURCE_LIMIT', 'Staging control request concurrency exceeds four.');
    activeRequests++;
    try { return await githubControlRequest(method, path, capturedBody, capturedCredential); }
    catch (error) { throw new WinbinError(error instanceof WinbinError ? error.code : 'NETWORK_FAILURE', 'Staging control transport failed safely.'); }
    finally { activeRequests--; }
  };
}
