import type { IncomingHttpHeaders } from 'node:http';
import { request } from 'node:https';
import { resolveProviderAddress, transportOptions } from './download.js';
import { WinbinError } from './errors.js';
import { matchesHistoricalAcquisitionProvider } from './historical-acquisition-policy.js';

export function requireExactMsuResponse(status: number, headers: IncomingHttpHeaders, bytes: number): void {
  if (status !== 200) throw new WinbinError('UPSTREAM_UNAVAILABLE', `Catalog file returned HTTP ${status}.`);
  if ((headers['content-encoding'] !== undefined && headers['content-encoding'] !== 'identity') ||
      headers['transfer-encoding'] !== undefined || headers['content-range'] !== undefined) {
    throw new WinbinError('UNSUPPORTED', 'Catalog file is encoded or partial.');
  }
  if (headers['content-length'] !== String(bytes)) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Catalog file length differs from the reviewed declaration.');
  }
}

/** Internal wire adapter for an exact operator-authorized, reserved acquisition. */
export async function* readExactCatalogMsu(locator: string, expectedBytes: number, timeoutMs: number): AsyncGenerator<Buffer> {
  if (!matchesHistoricalAcquisitionProvider(locator, 'msu') ||
      !Number.isSafeInteger(expectedBytes) || expectedBytes < 1 || expectedBytes > 2 * 1024 ** 3 ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30 * 60 * 1000) {
    throw new WinbinError('INVALID_INPUT', 'Invalid exact Catalog file transfer scope.');
  }
  const url = new URL(locator);
  const signal = AbortSignal.timeout(timeoutMs);
  const address = await resolveProviderAddress(url, signal);
  const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    const req = request(url, {
      ...transportOptions(signal, address),
      agent: false,
      method: 'GET',
      maxHeaderSize: 16 * 1024,
      rejectUnauthorized: true,
    }, incoming => {
      try {
        requireExactMsuResponse(incoming.statusCode ?? 0, incoming.headers, expectedBytes);
        resolve(incoming);
      } catch (error) {
        incoming.destroy();
        reject(error);
      }
    });
    req.on('error', () => reject(new WinbinError('NETWORK_FAILURE', 'Catalog file transfer failed.')));
    req.end();
  });
  try {
    for await (const chunk of response) yield chunk as Buffer;
    if (!response.complete) throw new WinbinError('NETWORK_FAILURE', 'Catalog file transfer was incomplete.');
  } catch {
    throw new WinbinError('NETWORK_FAILURE', 'Catalog file transfer was interrupted.');
  } finally {
    response.destroy();
  }
}
