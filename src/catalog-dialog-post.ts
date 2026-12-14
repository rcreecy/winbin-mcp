import { createHash } from 'node:crypto';
import { WinbinError } from './errors.js';

const allowedOrigin = 'https://catalog.sf.dl.delivery.mp.microsoft.com';
const updateIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sha1Pattern = /^[A-Za-z0-9+/]{27}=$/;
const sha256Pattern = /^[A-Za-z0-9+/]{43}=$/;

function canonicalBase64(value: string, pattern: RegExp): boolean {
  return pattern.test(value) && Buffer.from(value, 'base64').toString('base64') === value;
}

export function isCanonicalCatalogSha256(value: string): boolean {
  return canonicalBase64(value, sha256Pattern);
}
export const historicalServerLcuUpdateIds = Object.freeze({
  checkpoint: 'fe12f49d-f2f0-4de3-a2ed-2946a5bbd7ef',
  successor: '9bf07a61-2f6e-4e2e-98ee-28d811dfd0ef',
});

export const historicalClient23h2LcuUpdateId = '303d0d14-506a-4edb-8462-71ef4eb747ca';
export const historicalWindows10PreviewUpdateId = '1ae3eee4-d212-455d-9371-e56f0e5c405b';

export interface CatalogDialogPostManifest {
  schemaVersion: 1;
  sourceSha256: string;
  updateId: string;
  files: { url: string; digest: string; sha256: string }[];
  classification: 'declared';
  payloadDownloaded: false;
  upstreamCodeEvaluated: false;
}

function fail(code: 'INVALID_INPUT' | 'INTEGRITY_FAILURE' | 'RESOURCE_LIMIT' | 'UNSUPPORTED', message: string): never {
  throw new WinbinError(code, message);
}

function literal(source: string, fieldPattern: string): string {
  const pattern = new RegExp(`\\b${fieldPattern}\\s*=\\s*'([^']*)'`, 'g');
  const match = pattern.exec(source);
  if (!match || pattern.exec(source) || match[1]!.length > 4096 ||
      [...match[1]!].some(char => char.charCodeAt(0) <= 32 || char === '\\')) {
    fail('UNSUPPORTED', 'Missing, repeated or unsafe declared field.');
  }
  return match[1]!;
}

function fileUrl(value: string, allowsMsu: boolean): string {
  let url: URL;
  try { url = new URL(value); } catch { return fail('UNSUPPORTED', 'Declared package URL is invalid.'); }
  const file = /^\/filestreamingservice\/files\/[0-9a-f-]{36}\/public\/[^/]{1,240}\.(cab|msu)$/i.exec(url.pathname);
  if (url.href !== value || url.origin !== allowedOrigin || url.username || url.password || /[?#]/.test(value) ||
      !file || (!allowsMsu && file[1]!.toLowerCase() === 'msu')) {
    fail('UNSUPPORTED', 'Declared package URL leaves the fixed Microsoft delivery shape.');
  }
  return value;
}

export function projectCatalogDialogPost(bytes: Buffer, expectedSha256: string, expectedUpdateId: string): CatalogDialogPostManifest {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > 2 * 1024 * 1024) fail('RESOURCE_LIMIT', 'Dialog POST response byte limit exceeded.');
  if (!/^[a-f0-9]{64}$/.test(expectedSha256) || !updateIdPattern.test(expectedUpdateId)) fail('INVALID_INPUT', 'Dialog POST identity is invalid.');
  const sourceSha256 = createHash('sha256').update(bytes).digest('hex');
  if (sourceSha256 !== expectedSha256) fail('INTEGRITY_FAILURE', 'Dialog POST response digest mismatch.');
  let html: string;
  try { html = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { fail('INTEGRITY_FAILURE', 'Dialog POST response is not valid UTF-8.'); }
  const updateId = literal(html, 'downloadInformation\\[0\\]\\.updateID');
  if (updateId.toLowerCase() !== expectedUpdateId.toLowerCase()) fail('INTEGRITY_FAILURE', 'Dialog POST update identity mismatch.');
  const allowsMsu = [historicalClient23h2LcuUpdateId, historicalWindows10PreviewUpdateId, ...Object.values(historicalServerLcuUpdateIds)].includes(updateId.toLowerCase());
  const files: CatalogDialogPostManifest['files'] = [];
  const indices = new Set<string>();
  for (const match of html.matchAll(/downloadInformation\[0\]\.files\[(0|[1-9][0-9]{0,2})\]\.url\s*=\s*'([^']*)'/g)) {
    if (files.length >= 16) fail('RESOURCE_LIMIT', 'Dialog POST file declaration limit exceeded.');
    const index = match[1]!;
    if (indices.has(index)) fail('UNSUPPORTED', 'Duplicate declared package index.');
    indices.add(index);
    const prefix = `downloadInformation\\[0\\]\\.files\\[${index}\\]`;
    const url = fileUrl(match[2]!, allowsMsu);
    const digest = literal(html, `${prefix}\\.digest`);
    const sha256 = literal(html, `${prefix}\\.sha256`);
    if (!canonicalBase64(digest, sha1Pattern) || !isCanonicalCatalogSha256(sha256)) {
      fail('UNSUPPORTED', 'Declared package digest encoding is unsupported.');
    }
    if (files.some(file => file.url === url)) fail('UNSUPPORTED', 'Duplicate declared package URL.');
    files.push({ url, digest, sha256 });
  }
  if (files.length === 0) fail('UNSUPPORTED', 'No declared package file was found.');
  return { schemaVersion: 1, sourceSha256, updateId, files, classification: 'declared', payloadDownloaded: false, upstreamCodeEvaluated: false };
}
