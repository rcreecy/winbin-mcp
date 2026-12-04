// Developer-only H0 metadata capture. Deliberately separate from product providers.
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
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

/** Fixed six-GET subset of the approved H0 ceiling. No retries, redirects or credentials. */
export function createH0Capture() {
  const started = performance.now();
  const attempted = new Set<string>();
  let requests = 0;
  let receivedBytes = 0;
  let stopped = false;
  let busy = false;
  const summary = () => ({ requests, receivedBytes, stopped, elapsedMs: Math.ceil(performance.now() - started) });
  async function get(value: string): Promise<{ bytes: Buffer; contentType: string; retrievedAt: string }> {
    if (!h0Urls.includes(value)) throw new WinbinError('INVALID_INPUT', 'Location is outside the frozen metadata plan.');
    if (stopped || attempted.has(value) || requests >= h0Budget.maxRequests || receivedBytes >= h0Budget.maxBytes ||
        performance.now() - started >= h0Budget.maxMilliseconds) {
      throw new WinbinError('RESOURCE_LIMIT', 'Metadata capture stopped or request budget exhausted.');
    }
    // Serial admission. The set prevents replay of a failed or uncertain request.
    if (busy) throw new WinbinError('RESOURCE_LIMIT', 'Metadata capture is busy.');
    busy = true;
    attempted.add(value);
    const timeout = Math.min(h0Budget.requestMilliseconds, h0Budget.maxMilliseconds - (performance.now() - started));
    const signal = AbortSignal.timeout(Math.max(1, Math.floor(timeout)));
    let removeAbort = () => {};
    try {
      const url = new URL(value);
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
        const req = request(url, { method: 'GET', signal, family: 4, agent: false,
          headers: { 'User-Agent': 'winbin-mcp/0.0.0 bounded-metadata-research',
            Accept: 'text/html', 'Accept-Encoding': 'identity' },
          lookup: (_hostname, _options, done) => done(null, address.address, 4),
        }, response => {
          const fail = (code: 'RESOURCE_LIMIT' | 'UNSUPPORTED' | 'UPSTREAM_UNAVAILABLE' | 'RATE_LIMITED' | 'INTEGRITY_FAILURE', message: string) => {
            reject(new WinbinError(code, message)); response.destroy();
          };
          const status = response.statusCode ?? 0;
          if (status !== 200) {
            fail(status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_UNAVAILABLE', `Metadata returned HTTP ${status}; no redirect or retry.`); return;
          }
          const contentType = response.headers['content-type'] ?? '';
          if (!/^text\/html(?:;|$)/i.test(contentType) ||
              (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity')) {
            fail('UNSUPPORTED', 'Metadata content type or encoding is unsupported.'); return;
          }
          const length = response.headers['content-length'];
          const maximum = Math.min(h0Budget.maxResponseBytes, h0Budget.maxBytes - receivedBytes);
          if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > maximum)) {
            fail('RESOURCE_LIMIT', 'Metadata declared response exceeds byte budget.'); return;
          }
          let total = 0;
          let failed = false;
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => {
            receivedBytes += chunk.length;
            total += chunk.length;
            if (total > maximum || receivedBytes > h0Budget.maxBytes) {
              failed = true; fail('RESOURCE_LIMIT', 'Metadata streamed response exceeds byte budget.');
            } else if (!failed) chunks.push(chunk);
          });
          response.on('error', () => reject(new WinbinError('NETWORK_FAILURE', 'Metadata response interrupted.')));
          response.on('end', () => {
            if (failed) return;
            if (length !== undefined && total !== Number(length)) {
              fail('INTEGRITY_FAILURE', 'Metadata response length mismatch.'); return;
            }
            resolve({ bytes: Buffer.concat(chunks, total), contentType, retrievedAt: new Date().toISOString() });
          });
        });
        req.on('error', () => reject(new WinbinError('NETWORK_FAILURE', 'Metadata request failed safely.')));
        req.end();
      });
      return result;
    } catch (error) {
      stopped = true;
      throw error instanceof WinbinError ? error : new WinbinError('NETWORK_FAILURE', 'Metadata capture failed safely.');
    } finally { busy = false; }
  }
  return { get, summary };
}
