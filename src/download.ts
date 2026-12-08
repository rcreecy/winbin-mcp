import { request } from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { WinbinError } from './errors.js';

const rules: Readonly<Record<string, RegExp>> = {
  'catalog.sf.dl.delivery.mp.microsoft.com': /^\/filestreamingservice\/files\/[a-f0-9-]+\/public\/[a-zA-Z0-9_.-]+\.cab$/,
  'msdl.microsoft.com': /^\/download\/symbols\/[a-zA-Z0-9_.-]+\/[A-Fa-f0-9]+\/[a-zA-Z0-9_.-]+$/,
};
const observedSymbolRedirectHosts = new Set([
  'vsblobprodscussu5shard26.blob.core.windows.net',
  'vsblobprodscussu5shard83.blob.core.windows.net',
]);

export function providerUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new WinbinError('INVALID_INPUT', 'Invalid provider URL'); }
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.search || url.hash ||
      !rules[url.hostname]?.test(url.pathname)) {
    throw new WinbinError('INVALID_INPUT', 'Unsupported provider location');
  }
  return url;
}

// Fail closed: use only public IPv4 addresses; no fallback to unvalidated DNS.
export function publicIPv4(address: string): boolean {
  if (isIP(address) !== 4) return false;
  const [a = 0, b = 0, c = 0] = address.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 0 || b === 168 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113));
}

/** Only the observed Microsoft symbol shard is enabled, and only as an msdl redirect. */
export function redirectUrl(value: string, previous: URL): URL {
  let next: URL;
  try { next = new URL(value, previous); }
  catch { throw new WinbinError('INVALID_INPUT', 'Malformed provider redirect'); }
  if (previous.hostname === 'msdl.microsoft.com' &&
      observedSymbolRedirectHosts.has(next.hostname) &&
      next.protocol === 'https:' && !next.port && !next.username && !next.password && !next.hash &&
      /^\/b-[a-f0-9]{32}\/[A-F0-9]{66}\.blob$/.test(next.pathname) && next.href.length <= 4096) {
    const allowed = new Set(['sv', 'sr', 'sig', 'skoid', 'sktid', 'skt', 'ske', 'sks', 'skv', 'se', 'sp', 'rscl']);
    const keys = [...next.searchParams.keys()];
    if (keys.every(key => allowed.has(key)) && new Set(keys).size === keys.length &&
        next.searchParams.get('sp') === 'r' && next.searchParams.has('sig')) return next;
    throw new WinbinError('INVALID_INPUT', 'Unsupported symbol redirect parameters');
  }
  return providerUrl(next.href);
}

export async function download(value: string, maxBytes: number, timeoutMs = 30_000): Promise<Buffer> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 32 * 1024 * 1024 ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
    throw new WinbinError('INVALID_INPUT', 'Invalid transfer limits');
  }
  const signal = AbortSignal.timeout(timeoutMs);
  let url = providerUrl(value);
  for (let redirects = 0; redirects <= 3; redirects++) {
    if (signal.aborted) throw new WinbinError('NETWORK_FAILURE', 'Transfer deadline exceeded');
    let abort: () => void = () => {};
    let address;
    try {
      address = await Promise.race([
        lookup(url.hostname, { family: 4 }),
        new Promise<never>((_, reject) => {
          abort = () => reject(new WinbinError('NETWORK_FAILURE', 'DNS deadline exceeded'));
          signal.addEventListener('abort', abort, { once: true });
        }),
      ]);
    } catch { throw new WinbinError('NETWORK_FAILURE', 'Provider DNS resolution failed'); }
    finally { signal.removeEventListener('abort', abort); }
    if (!publicIPv4(address.address)) throw new WinbinError('NETWORK_FAILURE', 'Nonpublic provider address');
    const result = await new Promise<Buffer | URL>((resolve, reject) => {
      const req = request(url, {
        signal,
        family: 4,
        headers: { 'User-Agent': 'winbin-mcp/0.0.0 bounded-research', 'Accept-Encoding': 'identity' },
        lookup: (_host, _options, done) => done(null, address.address, 4),
      }, response => {
        const status = response.statusCode ?? 0;
        if ([301, 302, 303, 307, 308].includes(status)) {
          response.destroy();
          try { resolve(redirectUrl(response.headers.location ?? '', url)); }
          catch (error) { reject(error); }
          return;
        }
        if (status !== 200) {
          response.destroy();
          reject(new WinbinError(status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_UNAVAILABLE', `Provider returned HTTP ${status}`));
          return;
        }
        if (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity') {
          response.destroy();
          reject(new WinbinError('UNSUPPORTED', 'Encoded transfer unsupported'));
          return;
        }
        const declared = response.headers['content-length'];
        if (declared && (!/^\d+$/.test(declared) || Number(declared) > maxBytes)) {
          response.destroy();
          reject(new WinbinError('RESOURCE_LIMIT', 'Response exceeds byte limit'));
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        response.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxBytes) {
            reject(new WinbinError('RESOURCE_LIMIT', 'Response exceeds byte limit'));
            response.destroy();
          } else { chunks.push(chunk); }
        });
        response.on('end', () => resolve(Buffer.concat(chunks, total)));
        response.on('error', () => reject(new WinbinError('NETWORK_FAILURE', 'Transfer interrupted')));
      });
      req.on('error', () => reject(new WinbinError('NETWORK_FAILURE', 'Provider transfer failed')));
      req.end();
    });
    if (Buffer.isBuffer(result)) return result;
    url = result;
  }
  throw new WinbinError('RESOURCE_LIMIT', 'Redirect limit exceeded');
}
