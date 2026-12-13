// Developer-only H0 metadata capture. Deliberately separate from product providers.
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { historicalClient23h2LcuUpdateId, historicalServerLcuUpdateIds, historicalWindows10PreviewUpdateId } from './catalog-dialog-post.js';
import { publicIPv4 } from './download.js';
import { WinbinError } from './errors.js';

export const h0Urls = Object.freeze([
  'https://learn.microsoft.com/en-us/windows/release-health/windows11-release-information',
  'https://learn.microsoft.com/en-us/windows/deployment/update/catalog-checkpoint-cumulative-updates',
  'https://www.catalog.update.microsoft.com/Search.aspx?q=KB5043080',
  'https://www.catalog.update.microsoft.com/Search.aspx?q=KB5048667',
  'https://www.catalog.update.microsoft.com/Search.aspx?q=KB5045520',
  'https://www.catalog.update.microsoft.com/Search.aspx?q=2026-11%20Windows%2011%20Version%2025H2%20x64',
]);
export const h0Budget = Object.freeze({ maxRequests: 40, maxBytes: 10 * 1024 * 1024,
  maxResponseBytes: 2 * 1024 * 1024, maxMilliseconds: 15 * 60 * 1000, requestMilliseconds: 30_000 });
export const h0FollowupUrls = Object.freeze([
  'https://www.catalog.update.microsoft.com/Search.aspx?q=KB5132057',
  'https://www.catalog.update.microsoft.com/Search.aspx?q=KB5132061',
  'https://www.catalog.update.microsoft.com/ScopedViewInline.aspx?updateid=8cea1349-3ff8-4482-af64-9db80cb71ffb',
  'https://www.catalog.update.microsoft.com/ScopedViewInline.aspx?updateid=4e985229-0105-412d-b51f-375761b88d42',
]);
export const h0FollowupBudget = Object.freeze({ ...h0Budget, maxRequests: 4, maxBytes: 8 * 1024 * 1024 });
export const h0HeldOutUrls = Object.freeze([
  'https://www.catalog.update.microsoft.com/Search.aspx?q=KB5041585',
  'https://learn.microsoft.com/en-us/windows/release-health/release-information',
]);
export const h0HeldOutBudget = Object.freeze({ ...h0Budget, maxRequests: 2, maxBytes: 4 * 1024 * 1024, maxMilliseconds: 60_000 });
export const historicalWindows10SearchUrls = Object.freeze(['https://www.catalog.update.microsoft.com/Search.aspx?q=KB5041580']);
export const historicalWindows10SearchBudget = Object.freeze({ ...h0HeldOutBudget,
  maxRequests: 1, maxBytes: 2 * 1024 * 1024, maxMilliseconds: 30_000 });
export const historicalContractUrls = Object.freeze([
  'https://www.catalog.update.microsoft.com/Script/CommonTypes.js?7',
  'https://www.catalog.update.microsoft.com/DownloadDialog.aspx',
]);
export const historicalContractBudget = Object.freeze({ maxRequests: 2, maxResponseBytes: 512 * 1024,
  maxBytes: 1024 * 1024, maxMilliseconds: 120000, requestMilliseconds: 30000 });
export const historicalDialogUrls = Object.freeze([historicalContractUrls[1]!]);
export const historicalDialogBudget = Object.freeze({ maxRequests: 1, maxResponseBytes: 524288,
  maxBytes: 524288, maxMilliseconds: 60000, requestMilliseconds: 30000 });
export const historicalScriptUrls = Object.freeze([
  'https://www.catalog.update.microsoft.com/Script/DownloadDialog.js?7',
  'https://www.catalog.update.microsoft.com/Script/CommonTypes.js?7',
]);
export const historicalScriptBudget = Object.freeze({ maxRequests: 2, maxResponseBytes: 524288,
  maxBytes: 1048576, maxMilliseconds: 120000, requestMilliseconds: 30000 });
export const historicalResearchUrls = Object.freeze([
  'https://learn.microsoft.com/en-us/windows/win32/wua_sdk/iupdate-properties',
  'https://learn.microsoft.com/en-us/windows/win32/wua_sdk/iupdatedownloadcontent-properties',
  'https://learn.microsoft.com/en-us/windows/win32/wua_sdk/iupdatedownloadcontent',
  'https://learn.microsoft.com/en-us/windows/desktop/api/Wuapi/nf-wuapi-iupdatedownloadcontent-get_downloadurl',
  'https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-uamg/1ff68683-b0a6-4c1a-9044-38ad18abf720',
  'https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-uamg/52da3a07-e6a5-45c4-8d81-2209a52ced6f',
  'https://learn.microsoft.com/en-us/windows/win32/wua_sdk/iupdatesearcher-properties',
  'https://learn.microsoft.com/en-us/windows/win32/wua_sdk/interfaces',
  'https://learn.microsoft.com/en-us/windows/deployment/update/psfxwhitepaper',
  'https://learn.microsoft.com/en-us/windows/deployment/update/how-windows-update-works',
]);
export const historicalResearchBudget = Object.freeze({ maxRequests: 12, maxResponseBytes: 2 * 1024 * 1024,
  maxBytes: 12 * 1024 * 1024, maxMilliseconds: 15 * 60 * 1000, requestMilliseconds: 30000 });
// First attempt reached entries 0, 1, then stopped before a durable failure report at entry 2.
// Tail excludes all three locations; it is not a retry or continuation of an uncertain URL.
export const historicalResearchTailUrls = Object.freeze(historicalResearchUrls.slice(3));
export const historicalResearchTailBudget = Object.freeze({ ...historicalResearchBudget, maxRequests: historicalResearchTailUrls.length });
// Separate two-GET WUA/Open Specifications follow-up. It intentionally excludes every URL
// already reached by the documentation campaign and does not reuse that campaign's budget.
export const historicalWuaResearchUrls = Object.freeze([
  'https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-uamg/1ff68683-b0a6-4c1a-9044-38ad18abf720',
  'https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-uamg/52da3a07-e6a5-45c4-8d81-2209a52ced6f',
]);
export const historicalWuaResearchBudget = Object.freeze({ maxRequests: 2, maxResponseBytes: 1024 * 1024,
  maxBytes: 2 * 1024 * 1024, maxMilliseconds: 90_000, requestMilliseconds: 30_000 });
// Fresh ordinary Catalog detail reads for three previously evidenced server identities.
// These locations were not reached by H0 or the earlier detail follow-up.
export const historicalCatalogDetailResearchUrls = Object.freeze([
  'https://www.catalog.update.microsoft.com/ScopedViewInline.aspx?updateid=fe12f49d-f2f0-4de3-a2ed-2946a5bbd7ef',
  'https://www.catalog.update.microsoft.com/ScopedViewInline.aspx?updateid=9bf07a61-2f6e-4e2e-98ee-28d811dfd0ef',
  'https://www.catalog.update.microsoft.com/ScopedViewInline.aspx?updateid=936e11a3-ab06-481f-83e2-a1a5cfdd5bab',
]);
/** Three-GET subset of the bounded campaign envelope; no replay of consumed detail locations. */
export const historicalCatalogDetailResearchBudget = Object.freeze({ maxRequests: 3, maxResponseBytes: 2 * 1024 * 1024,
  maxBytes: 6 * 1024 * 1024, maxMilliseconds: 5 * 60 * 1000, requestMilliseconds: 30_000 });
// New continuation profile for one previously evidenced supersedence candidate. It is
// disjoint from every consumed H0/detail location and records only one bounded GET.
export const historicalCatalogCandidateDetailUrls = Object.freeze([
  'https://www.catalog.update.microsoft.com/ScopedViewInline.aspx?updateid=a21d8d4b-3c11-479b-922d-2f50fc9098bd',
]);
export const historicalCatalogCandidateDetailBudget = Object.freeze({ maxRequests: 1, maxResponseBytes: 2 * 1024 * 1024,
  maxBytes: 2 * 1024 * 1024, maxMilliseconds: 30_000, requestMilliseconds: 30_000 });
export const historicalCatalogDialogPostUrl = 'https://www.catalog.update.microsoft.com/DownloadDialog.aspx';
export const historicalCatalogDialogPostUpdateId = 'a21d8d4b-3c11-479b-922d-2f50fc9098bd';
export const historicalCatalogServerBaselineUpdateId = '936e11a3-ab06-481f-83e2-a1a5cfdd5bab';
function catalogDialogBody(updateId: string): string {
  return `updateIDs=${encodeURIComponent(JSON.stringify([{ size: 0, updateID: updateId, uidInfo: updateId }]))}`;
}
export const historicalCatalogDialogPostBody = catalogDialogBody(historicalCatalogDialogPostUpdateId);
export const historicalCatalogServerBaselinePostBody = catalogDialogBody(historicalCatalogServerBaselineUpdateId);
export const historicalCatalogDialogPostBudget = Object.freeze({ maxRequests: 1, maxResponseBytes: 2 * 1024 * 1024,
  maxBytes: 2 * 1024 * 1024, maxMilliseconds: 30_000, requestMilliseconds: 30_000 });

function catalogPostProfile(updateId: string) {
  const body = catalogDialogBody(updateId);
  return Object.freeze({ updateId, body,
    create: () => createCapture([historicalCatalogDialogPostUrl], historicalCatalogDialogPostBudget, [], true, true, body) });
}

// Each profile declares files for one exact retained Server Catalog identity.
export const historicalCatalogServerCheckpointPost = catalogPostProfile(historicalServerLcuUpdateIds.checkpoint);
export const historicalCatalogServerSuccessorPost = catalogPostProfile(historicalServerLcuUpdateIds.successor);
export const historicalCatalogArm64SetupDuPost = catalogPostProfile('dd8a6bc2-a4b4-477e-8b8f-4a7f0c547fd1');
export const historicalCatalogClient23h2LcuPost = catalogPostProfile(historicalClient23h2LcuUpdateId);
export const historicalCatalogWindows10PreviewPost = catalogPostProfile(historicalWindows10PreviewUpdateId);
export const historicalCatalogWindows10SsuPost = catalogPostProfile('f4fce270-a397-467f-b121-aa24991da4e5');

/** Fixed six-GET subset of the approved H0 ceiling. No retries, redirects or credentials. */
export function createH0Capture() { return createCapture(h0Urls, h0Budget); }
/** Separately authorized, fixed four-GET metadata profile. No URL inputs or discovery. */
export function createH0FollowupCapture() { return createCapture(h0FollowupUrls, h0FollowupBudget); }

export function createH0HeldOutCapture() { return createCapture(h0HeldOutUrls, h0HeldOutBudget, [], true); }
export function createHistoricalWindows10SearchCapture() {
  return createCapture(historicalWindows10SearchUrls, historicalWindows10SearchBudget, [], true);
}
/** Separate two-GET contract preparation. Captured JavaScript is inert bytes, never evaluated or constructed. */
export function createHistoricalContractCapture() { return createCapture(historicalContractUrls, historicalContractBudget, [historicalContractUrls[0]!], true); }
/** Separately proposed single-GET dialog profile; no prior authorization or failed-attempt budget is reused. */
export function createHistoricalDialogCapture() { return createCapture(historicalDialogUrls, historicalDialogBudget, [], true); }
/** Separate proposal, including an explicit new attempt of CommonTypes; no upstream code is evaluated. */
export function createHistoricalScriptCapture() { return createCapture(historicalScriptUrls, historicalScriptBudget, historicalScriptUrls, true); }
/** Fixed Microsoft documentation campaign. Bodies are inert evidence; no Catalog script or payload URL is included. */
export function createHistoricalResearchCapture() { return createCapture(historicalResearchUrls, historicalResearchBudget, [], true, true); }
/** Fixed tail after the pre-acceptance report-writer defect; excludes all previously attempted locations. */
export function createHistoricalResearchTailCapture() { return createCapture(historicalResearchTailUrls, historicalResearchTailBudget, [], true, true); }
/** Fixed two-GET WUA/Open Specifications follow-up; prior campaign locations are excluded. */
export function createHistoricalWuaResearchCapture() { return createCapture(historicalWuaResearchUrls, historicalWuaResearchBudget, [], true, true); }
/** Fresh fixed Catalog detail reads; no query discovery, replay or POST contract. */
export function createHistoricalCatalogDetailResearchCapture() {
  return createCapture(historicalCatalogDetailResearchUrls, historicalCatalogDetailResearchBudget, [], true, true);
}
/** One fresh detail read for a previously evidenced candidate; no file locator or payload request. */
export function createHistoricalCatalogCandidateDetailCapture() {
  return createCapture(historicalCatalogCandidateDetailUrls, historicalCatalogCandidateDetailBudget, [], true, true);
}
/** One credential-free form POST for the previously evidenced candidate; response remains inert private HTML. */
export function createHistoricalCatalogDialogPostCapture() {
  return createCapture([historicalCatalogDialogPostUrl], historicalCatalogDialogPostBudget, [], true, true, historicalCatalogDialogPostBody);
}
/** Separate Server predecessor declaration. No locator dereference or package acquisition. */
export function createHistoricalCatalogServerBaselineCapture() {
  return createCapture([historicalCatalogDialogPostUrl], historicalCatalogDialogPostBudget, [], true, true, historicalCatalogServerBaselinePostBody);
}
/** One fixed metadata GET for a caller that has already reserved a hosted release check. */
export function createM3ReleaseHistoryCapture(remainingMilliseconds: number) {
  if (!Number.isSafeInteger(remainingMilliseconds) || remainingMilliseconds < 1) {
    throw new WinbinError('RESOURCE_LIMIT', 'Release history request has no remaining claim time.');
  }
  const deadline = Math.min(30_000, remainingMilliseconds);
  const url = h0Urls[0]!;
  const capture = createCapture([url], { maxRequests: 1, maxBytes: 2 * 1024 * 1024,
    maxResponseBytes: 2 * 1024 * 1024, maxMilliseconds: deadline, requestMilliseconds: deadline }, [], true);
  return () => capture.get(url);
}

type CaptureBudget = Readonly<{ maxRequests: number; maxBytes: number; maxResponseBytes: number; maxMilliseconds: number; requestMilliseconds: number }>;
function createCapture(urls: readonly string[], budget: CaptureBudget, scriptUrls: readonly string[] = [], statusEvidence = false, research = false, postBody?: string) {
  const started = performance.now();
  const attempted = new Set<string>();
  let requests = 0;
  let receivedBytes = 0;
  let stopped = false;
  let busy = false;
  const summary = () => ({ requests, receivedBytes, stopped, elapsedMs: Math.ceil(performance.now() - started) });
  async function requestCapture(value: string, method: 'GET' | 'POST', body?: string): Promise<{ bytes: Buffer; contentType: string; retrievedAt: string }> {
    if (!urls.includes(value)) throw new WinbinError('INVALID_INPUT', 'Location is outside the frozen metadata plan.');
    if (method !== (postBody === undefined ? 'GET' : 'POST') || body !== postBody) {
      throw new WinbinError('INVALID_INPUT', 'Method or body is outside the frozen metadata plan.');
    }
    if (stopped || attempted.has(value) || requests >= budget.maxRequests || receivedBytes >= budget.maxBytes ||
        performance.now() - started >= budget.maxMilliseconds) {
      throw new WinbinError('RESOURCE_LIMIT', 'Metadata capture stopped or request budget exhausted.');
    }
    // Serial admission. The set prevents replay of a failed or uncertain request.
    if (busy) throw new WinbinError('RESOURCE_LIMIT', 'Metadata capture is busy.');
    busy = true;
    attempted.add(value);
    const timeout = Math.min(budget.requestMilliseconds, budget.maxMilliseconds - (performance.now() - started));
    const signal = AbortSignal.timeout(Math.max(1, Math.floor(timeout)));
    let removeAbort = () => {};
    try {
      const url = new URL(value);
      const script = scriptUrls.includes(value);
      const address = await Promise.race([
        lookup(url.hostname, { family: 4 }),
        new Promise<never>((_, reject) => {
          const onAbort = () => reject(new WinbinError('NETWORK_FAILURE', 'Metadata DNS deadline exceeded.'));
          signal.addEventListener('abort', onAbort, { once: true });
          removeAbort = () => signal.removeEventListener('abort', onAbort);
        }),
      ]).finally(() => removeAbort());
      if (!publicIPv4(address.address)) throw new WinbinError('NETWORK_FAILURE', 'Metadata destination is not public IPv4.');
      // Count actual request starts, including errors/redirects; there is no automatic retry.
      requests++;
      const result = await new Promise<{ bytes: Buffer; contentType: string; retrievedAt: string }>((resolve, reject) => {
        let observedStatus: number | undefined;
        const details = () => statusEvidence && observedStatus !== undefined ? { httpStatus: observedStatus } : undefined;
        const requestBody = body === undefined ? undefined : Buffer.from(body, 'utf8');
        const req = request(url, { method, signal, family: 4, agent: false,
          headers: { 'User-Agent': 'winbin-mcp/0.0.0 bounded-metadata-research',
            Accept: script ? 'application/javascript, text/javascript, text/plain' : 'text/html', 'Accept-Encoding': 'identity',
            ...(requestBody ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': requestBody.length } : {}) },
          lookup: (_hostname, _options, done) => done(null, address.address, 4),
        }, response => {
          const status = response.statusCode ?? 0;
          if (Number.isInteger(status) && status >= 100 && status <= 599) observedStatus = status;
          const fail = (code: 'RESOURCE_LIMIT' | 'UNSUPPORTED' | 'UPSTREAM_UNAVAILABLE' | 'RATE_LIMITED' | 'INTEGRITY_FAILURE', message: string) => {
            reject(new WinbinError(code, message, details())); response.destroy();
          };
          if (status !== 200) {
            fail(status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_UNAVAILABLE', `Metadata returned HTTP ${status}; no redirect or retry.`); return;
          }
          const contentType = response.headers['content-type'] ?? '';
          const accepted = script ? /^(?:application\/javascript|text\/javascript|text\/plain)(?:;|$)/i : research ? /^(?:text\/html|application\/xhtml\+xml|application\/json|text\/plain)(?:;|$)/i : /^text\/html(?:;|$)/i;
          if (!accepted.test(contentType) ||
              (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity')) {
            fail('UNSUPPORTED', 'Metadata content type or encoding is unsupported.'); return;
          }
          const length = response.headers['content-length'];
          const maximum = Math.min(budget.maxResponseBytes, budget.maxBytes - receivedBytes);
          if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > maximum)) {
            fail('RESOURCE_LIMIT', 'Metadata declared response exceeds byte budget.'); return;
          }
          let total = 0;
          let failed = false;
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => {
            receivedBytes += chunk.length;
            total += chunk.length;
            if (total > maximum || receivedBytes > budget.maxBytes) {
              failed = true; fail('RESOURCE_LIMIT', 'Metadata streamed response exceeds byte budget.');
            } else if (!failed) chunks.push(chunk);
          });
          response.on('error', () => reject(new WinbinError('NETWORK_FAILURE', 'Metadata response interrupted.', details())));
          response.on('end', () => {
            if (failed) return;
            if (length !== undefined && total !== Number(length)) {
              fail('INTEGRITY_FAILURE', 'Metadata response length mismatch.'); return;
            }
            resolve({ bytes: Buffer.concat(chunks, total), contentType, retrievedAt: new Date().toISOString() });
          });
        });
        req.on('error', () => reject(new WinbinError('NETWORK_FAILURE', 'Metadata request failed safely.', details())));
         req.end(requestBody);
      });
      return result;
    } catch (error) {
      stopped = true;
      throw error instanceof WinbinError ? error : new WinbinError('NETWORK_FAILURE', 'Metadata capture failed safely.');
    } finally { busy = false; }
  }
  return { get: (value: string) => requestCapture(value, 'GET'), post: (value: string, body: string) => requestCapture(value, 'POST', body), summary };
}
