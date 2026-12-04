import { createHash } from 'node:crypto';
import { WinbinError } from './errors.js';

const origin = 'https://www.catalog.update.microsoft.com/DownloadDialog.aspx';
export interface CatalogDialogProjection {
  schemaVersion: 1; sourceSha256: string; page: typeof origin;
  forms: { id: string; method: 'get' | 'post'; action: string | null; hiddenFieldNames: string[] }[];
  externalScripts: { pathname: string; queryPresent: boolean }[];
  rendering: { fields: ['fileName', 'url', 'digest', 'sha256']; digestLabel: 'SHA1'; sha256Label: 'SHA256'; classification: 'declared' };
  literalIndexedAssignmentCount: number;
  fileRecords: 'not-extracted'; constructorContract: 'unresolved'; postBodyContract: 'unresolved'; upstreamCodeEvaluated: false;
}
function fail(message: string): never { throw new WinbinError('UNSUPPORTED', message); }
function attrs(text: string): Map<string, string> {
  const result = new Map<string, string>();
  const pattern = /\s+([A-Za-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/gy;
  let offset = 0;
  while (offset < text.length) {
    if (/^\s*\/?\s*$/.test(text.slice(offset))) break;
    pattern.lastIndex = offset;
    const match = pattern.exec(text);
    if (!match) fail('Unsupported dialog attribute syntax.');
    const key = match[1]!.toLowerCase();
    if (match[2] === undefined && match[3] === undefined && key !== 'disabled') fail('Unsupported dialog boolean attribute.');
    if (result.has(key)) fail('Ambiguous dialog attributes.');
    result.set(key, match[2] ?? match[3] ?? ''); offset = pattern.lastIndex;
  }
  return result;
}
function identifier(value: string | undefined): string {
  if (!value || !/^[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail('Unsupported dialog field identifier.');
  return value;
}
function reference(value: string): string {
  if (!value || value.length > 2048 || [...value].some(char => char.charCodeAt(0) <= 32 || char === '\\')) fail('Unsupported dialog reference.');
  // Only this HTML entity is needed by the observed static script references.
  const decoded = value.replaceAll('&amp;', '&');
  if (decoded.includes('&') && /&(?:#|[A-Za-z]+;)/.test(decoded)) fail('Unsupported dialog reference encoding.');
  let url: URL;
  try { url = new URL(decoded, origin); } catch { return fail('Unsupported dialog reference.'); }
  if (url.origin !== new URL(origin).origin || url.username || url.password || url.hash) fail('Dialog reference leaves the fixed origin.');
  return url.href;
}
/** Static observed-layout projection only; never execute source or infer a POST/file inventory. */
export function projectCatalogDialog(bytes: Buffer, expectedSha256: string): CatalogDialogProjection {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > 524288) throw new WinbinError('RESOURCE_LIMIT', 'Dialog byte limit exceeded.');
  if (!/^[a-f0-9]{64}$/.test(expectedSha256)) throw new WinbinError('INVALID_INPUT', 'Expected dialog digest is invalid.');
  const sourceSha256 = createHash('sha256').update(bytes).digest('hex');
  if (sourceSha256 !== expectedSha256) throw new WinbinError('INTEGRITY_FAILURE', 'Dialog digest mismatch.');
  let html: string;
  try { html = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new WinbinError('INTEGRITY_FAILURE', 'Dialog is not valid UTF-8.'); }
  if (html.includes('\0')) fail('Unsupported dialog text.');
  html = html.replace(/<!--[\s\S]*?-->/g, '');
  const externalScripts: CatalogDialogProjection['externalScripts'] = []; const inline: string[] = [];
  let scriptCount = 0;
  const withoutScripts = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (_all: string, attributes: string, body: string) => {
    if (++scriptCount > 32) throw new WinbinError('RESOURCE_LIMIT', 'Dialog script limit exceeded.');
    const a = attrs(attributes);
    if (a.has('src')) {
      if (externalScripts.length >= 16 || body.trim()) fail('Unsupported external dialog script.');
      const url = new URL(reference(a.get('src')!));
      if (externalScripts.some(item => item.pathname === url.pathname)) fail('Duplicate dialog script reference.');
      externalScripts.push({ pathname: url.pathname, queryPresent: url.search.length > 0 });
    } else inline.push(body);
    return '';
  });
  if (/<\/?script\b/i.test(withoutScripts)) fail('Malformed dialog script layout.');
  const forms: CatalogDialogProjection['forms'] = []; const formIds = new Set<string>();
  const remainder = withoutScripts.replace(/<form\b([^>]*)>([\s\S]*?)<\/form\s*>/gi, (_all: string, attributes: string, body: string) => {
    if (forms.length >= 8) throw new WinbinError('RESOURCE_LIMIT', 'Dialog form limit exceeded.');
    if (/<\/?form\b/i.test(body)) fail('Nested dialog forms are unsupported.');
    const a = attrs(attributes); const id = identifier(a.get('id'));
    if (formIds.has(id)) fail('Duplicate dialog form.'); formIds.add(id);
    const method = (a.get('method') ?? 'get').toLowerCase();
    if (method !== 'get' && method !== 'post') fail('Unsupported dialog form method.');
    const hiddenFieldNames: string[] = [];
    for (const match of body.matchAll(/<input\b([^>]*)>/gi)) {
      const input = attrs(match[1]!);
      if (input.get('type')?.toLowerCase() !== 'hidden') continue;
      const name = identifier(input.get('name'));
      if (hiddenFieldNames.length >= 64) throw new WinbinError('RESOURCE_LIMIT', 'Dialog field limit exceeded.');
      if (hiddenFieldNames.includes(name)) fail('Duplicate dialog hidden field.');
      hiddenFieldNames.push(name);
    }
    const action = a.has('action') ? reference(a.get('action')!) : null;
    if (action && new URL(action).search) fail('Unsupported dialog action query.');
    forms.push({ id, method, action, hiddenFieldNames }); return '';
  });
  if (/<\/?form\b/i.test(remainder) || forms.length === 0) fail('Unsupported dialog form layout.');
  const source = inline.join('\n');
  // A conservative textual mask, not a JavaScript parser; templates are wholly opaque.
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/g, ' ');
  if (!/\bvar\s+downloadInformation\s*;/.test(code)
    || !['fileName', 'url', 'digest', 'sha256'].every(field => new RegExp('\\bfiles\\[fileIndex\\]\\.' + field + '\\b').test(code))
    || !/SHA1\s*:/.test(source) || !/SHA256\s*:/.test(source)) fail('Unsupported dialog rendering declarations.');
  // Count only direct numeric-index LHS assignments; dynamic expressions are not interpreted.
  const literalIndexedAssignmentCount = [...code.matchAll(/\bdownloadInformation\s*\[\s*(?:0|[1-9][0-9]{0,5})\s*\]\s*=(?!=)/g)].length;
  if (literalIndexedAssignmentCount > 512) throw new WinbinError('RESOURCE_LIMIT', 'Dialog assignment limit exceeded.');
  return { schemaVersion: 1, sourceSha256, page: origin, forms, externalScripts,
    rendering: { fields: ['fileName', 'url', 'digest', 'sha256'], digestLabel: 'SHA1', sha256Label: 'SHA256', classification: 'declared' },
    literalIndexedAssignmentCount, fileRecords: 'not-extracted', constructorContract: 'unresolved', postBodyContract: 'unresolved', upstreamCodeEvaluated: false };
}
