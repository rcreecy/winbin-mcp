// Developer provenance bundle retrieval only; deliberately separate from Microsoft payload providers.
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { publicIPv4 } from './download.js';
import { WinbinError } from './errors.js';

export function attestationBundleUrl(value: string): URL {
  if (typeof value !== 'string' || value.length > 4096) throw new WinbinError('INVALID_INPUT', 'Invalid attestation bundle location.');
  let url: URL;
  try { url = new URL(value); } catch { throw new WinbinError('INVALID_INPUT', 'Invalid attestation bundle location.'); }
  const keys = [...url.searchParams.keys()];
  const allowed = new Set(['se', 'sig', 'ske', 'skoid', 'sks', 'skt', 'sktid', 'skv', 'sp', 'spr', 'sr', 'st', 'sv']);
  if (url.protocol !== 'https:' || url.hostname !== 'tmaproduction.blob.core.windows.net' ||
      url.port || url.username || url.password || url.hash ||
      !/^\/attestations\/1480954989\/20[0-9]{2}\/(?:0[1-9]|1[0-2])\/(?:0[1-9]|[12][0-9]|3[01])\/[1-9][0-9]{0,19}\.json\.sn$/.test(url.pathname) ||
      keys.some(key => !allowed.has(key)) || new Set(keys).size !== keys.length ||
      url.searchParams.get('sp') !== 'r' || url.searchParams.get('sr') !== 'b' || url.searchParams.get('spr') !== 'https' ||
      !url.searchParams.get('sig')) throw new WinbinError('INVALID_INPUT', 'Unsupported attestation bundle location.');
  return url;
}

/** GitHub's versioned CLI uses raw Snappy blocks for .json.sn attestation storage. */
export function decodeSnappyBundle(bytes: Buffer, maxBytes = 1024 * 1024): Buffer {
  if (!Buffer.isBuffer(bytes) || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 1024 * 1024) {
    throw new WinbinError('INVALID_INPUT', 'Invalid attestation decoder input.');
  }
  if (bytes.length > 1024 * 1024) throw new WinbinError('RESOURCE_LIMIT', 'Compressed attestation exceeds 1 MiB.');
  const malformed = (): never => { throw new WinbinError('INTEGRITY_FAILURE', 'Malformed bounded Snappy attestation.'); };
  let input = 0; let size = 0; let shift = 0;
  for (;;) {
    if (input >= bytes.length || input >= 5) return malformed();
    const next = bytes[input++]!;
    size += (next & 0x7f) * 2 ** shift;
    if (!(next & 0x80)) break;
    shift += 7;
  }
  if (size < 1 || size > 0xffffffff) return malformed();
  if (size > maxBytes || size > bytes.length * 128) throw new WinbinError('RESOURCE_LIMIT', 'Expanded attestation exceeds its byte or ratio limit.');
  const output = Buffer.alloc(size); let written = 0;
  const integer = (width: number): number => {
    if (input + width > bytes.length) return malformed();
    const value = bytes.readUIntLE(input, width); input += width; return value;
  };
  while (written < size) {
    if (input >= bytes.length) return malformed();
    const tag = bytes[input++]!; const type = tag & 3;
    if (type === 0) {
      const lengthCode = tag >>> 2;
      const length = lengthCode < 60 ? lengthCode + 1 : integer(lengthCode - 59) + 1;
      if (input + length > bytes.length || written + length > size) return malformed();
      bytes.copy(output, written, input, input + length); input += length; written += length;
    } else {
      const length = type === 1 ? 4 + ((tag >>> 2) & 7) : 1 + (tag >>> 2);
      const offset = type === 1 ? ((tag & 0xe0) << 3) + integer(1) : integer(type === 2 ? 2 : 4);
      if (offset === 0 || offset > written || written + length > size) return malformed();
      // Bytewise overlap is required by Snappy's LZ77 copy semantics; at most the bounded output size.
      for (let index = 0; index < length; index++) output[written + index] = output[written + index - offset]!;
      written += length;
    }
  }
  if (input !== bytes.length) return malformed();
  return output;
}

export async function downloadAttestationBundle(value: string, maxBytes = 1024 * 1024, timeoutMs = 8000): Promise<Buffer> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 1024 * 1024 ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 8000) {
    throw new WinbinError('INVALID_INPUT', 'Invalid attestation transfer bounds.');
  }
  const url = attestationBundleUrl(value);
  const signal = AbortSignal.timeout(timeoutMs);
  let abort = () => {};
  let address;
  try {
    address = await Promise.race([lookup(url.hostname, { family: 4 }), new Promise<never>((_, reject) => {
      abort = () => reject(new Error('deadline')); signal.addEventListener('abort', abort, { once: true });
    })]);
  } catch { throw new WinbinError('NETWORK_FAILURE', 'Attestation DNS resolution failed.'); }
  finally { signal.removeEventListener('abort', abort); }
  if (!publicIPv4(address.address)) throw new WinbinError('NETWORK_FAILURE', 'Nonpublic attestation address.');
  return new Promise<Buffer>((resolve, reject) => {
    const req = request(url, { signal, family: 4,
      headers: { 'User-Agent': 'winbin-mcp/0.0.0 developer-provenance', 'Accept-Encoding': 'identity' },
      lookup: (_host, _options, done) => done(null, address.address, 4),
    }, response => {
      let stopped = false;
      const stop = (code: 'UPSTREAM_UNAVAILABLE' | 'RESOURCE_LIMIT' | 'UNSUPPORTED', message: string) => {
        stopped = true; reject(new WinbinError(code, message)); response.destroy();
      };
      // Signed URLs are never logged, redirected or sent with GitHub credentials.
      if (response.statusCode !== 200) return stop('UPSTREAM_UNAVAILABLE', 'Attestation storage returned a non-success response.');
      if (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity') {
        return stop('UNSUPPORTED', 'Encoded attestation transfer is unsupported.');
      }
      const declared = response.headers['content-length'];
      if (declared !== undefined && (!/^[0-9]+$/.test(declared) || Number(declared) > maxBytes)) {
        return stop('RESOURCE_LIMIT', 'Attestation bundle exceeds its byte limit.');
      }
      const chunks: Buffer[] = []; let total = 0;
      response.on('data', (chunk: Buffer) => {
        if (stopped) return;
        total += chunk.length;
        if (total > maxBytes) stop('RESOURCE_LIMIT', 'Attestation bundle exceeds its byte limit.');
        else chunks.push(chunk);
      });
      response.on('error', () => reject(new WinbinError('NETWORK_FAILURE', 'Attestation transfer interrupted.')));
      response.on('end', () => { if (!stopped) resolve(Buffer.concat(chunks, total)); });
    });
    req.on('error', () => reject(new WinbinError('NETWORK_FAILURE', 'Attestation transfer failed.')));
    req.end();
  });
}
