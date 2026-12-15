// Bounded, observed-layout H0 parser. Never evaluates scripts or follows links.
import { createHash } from 'node:crypto';
import { WinbinError } from './errors.js';
import type { HistoricalEvidence, HistoricalInventory, HistoricalRelease, HistoricalUpdate } from './historical-inventory.js';
import { parseHistoricalInventory } from './historical-inventory.js';
import { h0Urls, h0FollowupUrls, h0HeldOutUrls, historicalWindows10SearchUrls, historicalCatalogDetailResearchUrls, historicalCatalogCandidateDetailUrls } from './historical-source.js';

const guid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const selectedKbs = ['KB5043080', 'KB5048667', 'KB5045520'];
const maxMaintenanceReleaseRows = 16;
export function compareM3ReleaseRows(
  left: Pick<HistoricalRelease, 'releaseDate' | 'build' | 'kb'>,
  right: Pick<HistoricalRelease, 'releaseDate' | 'build' | 'kb'>,
): number {
  const leftDate = left.releaseDate ?? '', rightDate = right.releaseDate ?? '';
  if (leftDate !== rightDate) return leftDate > rightDate ? -1 : 1;
  const buildOrder = Number(right.build.split('.')[1]) - Number(left.build.split('.')[1]);
  return buildOrder || (left.kb < right.kb ? -1 : left.kb > right.kb ? 1 : 0);
}
type H0Source = { id: string; url: string; sha256: string; retrievedAt: string };
const detailExpectations = new Map<string, { kb: string; product: string }>([
  ['8cea1349-3ff8-4482-af64-9db80cb71ffb', { kb: 'KB5043080', product: 'Windows 11' }],
  ['4e985229-0105-412d-b51f-375761b88d42', { kb: 'KB5048667', product: 'Windows 11' }],
  ['fe12f49d-f2f0-4de3-a2ed-2946a5bbd7ef', { kb: 'KB5043080', product: 'Microsoft Server Operating System-24H2' }],
  ['9bf07a61-2f6e-4e2e-98ee-28d811dfd0ef', { kb: 'KB5048667', product: 'Microsoft Server Operating System-24H2' }],
  ['936e11a3-ab06-481f-83e2-a1a5cfdd5bab', { kb: 'KB5045520', product: 'Windows 10 and later Dynamic Update' }],
  ['a21d8d4b-3c11-479b-922d-2f50fc9098bd', { kb: 'KB5046339', product: 'Windows 10 and later Dynamic Update' }],
]);
function unsupported(): never { throw new WinbinError('UNSUPPORTED', 'H0 HTML layout or field semantics are unsupported.'); }
function attribute(attributes: string, name: string): string | null {
  const matches = [...attributes.matchAll(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])(.*?)\\1`, 'gi'))];
  if (matches.length > 1) return unsupported();
  return matches[0]?.[2] ?? null;
}
function text(html: string): string {
  if (/<\s*(script|style|iframe|table|h0-inert)\b/i.test(html)) return unsupported();
  const stripped = html.replace(/<[^>]*>/g, '');
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return stripped.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (_match, entity: string) => {
    if (!entity.startsWith('#')) return named[entity.toLowerCase()] ?? unsupported();
    const code = entity[1]?.toLowerCase() === 'x' ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    if (!Number.isSafeInteger(code) || code < 32 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return unsupported();
    return String.fromCodePoint(code);
  }).replace(/\s+/g, ' ').trim();
}
function elements(html: string, tag: 'table' | 'tr' | 'td' | 'th' | 'span' | 'a' | 'details' | 'h2' | 'strong') {
  const matches = [...html.matchAll(new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)<\\/${tag}\\s*>`, 'gi'))];
  if (matches.length > 2000) return unsupported();
  return matches.map(match => ({ attributes: match[1]!, html: match[2]!, index: match.index! }));
}
function oneById(html: string, tag: 'table' | 'td' | 'span' | 'a' | 'div', id: string): string {
  // Scan opening tags independently: matching outer closing spans can hide nested IDs.
  const matches = [...html.matchAll(new RegExp(`<${tag}\\b([^>]*)>`, 'gi'))]
    .filter(match => attribute(match[1]!, 'id') === id);
  if (matches.length !== 1) return unsupported();
  const match = matches[0]!;
  const start = match.index! + match[0].length;
  const end = new RegExp(`<\\/${tag}\\s*>`, 'gi'); end.lastIndex = start;
  const close = end.exec(html);
  if (!close) return unsupported();
  const contents = html.slice(start, close.index);
  if (new RegExp(`<${tag}\\b`, 'i').test(contents)) return unsupported();
  return contents;
}
function architecture(title: string): string | null {
  const tokens = new Set(title.toLowerCase().match(/\b(?:x64|arm64|x86)\b/g));
  return tokens.size === 1 ? [...tokens][0]! : null;
}

function visibleMarkup(html: string): string {
  const output: string[] = [];
  const raw = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript']);
  let position = 0;
  let tokens = 0;
  while (position < html.length) {
    if (++tokens > 30_000) return unsupported();
    const start = html.indexOf('<', position);
    if (start === -1) { output.push(html.slice(position)); break; }
    output.push(html.slice(position, start));
    if (html.startsWith('<!--', start)) {
      const end = html.indexOf('-->', start + 4);
      if (end === -1) return unsupported();
      position = end + 3; continue;
    }
    const tag = /<(?:[^"'<>]|"[^"]*"|'[^']*')*>/y; tag.lastIndex = start;
    const token = tag.exec(html);
    if (!token) return unsupported();
    position = tag.lastIndex;
    if (/^<!doctype\b/i.test(token[0])) continue;
    const name = /^<\s*(\/?)\s*([a-z][a-z0-9-]*)\b/i.exec(token[0]);
    if (!name || name[2]!.toLowerCase() === 'template') return unsupported();
    if (raw.has(name[2]!.toLowerCase())) {
      if (name[1]) return unsupported();
      const closing = new RegExp(`<\\/${name[2]}\\s*>`, 'gi'); closing.lastIndex = position;
      if (!closing.exec(html)) return unsupported();
      position = closing.lastIndex; output.push('<h0-inert/>'); continue;
    }
    // Preserve structural tags, but never treat markup-looking attribute strings as tags.
    output.push(token[0].replace(/"[^"]*"|'[^']*'/g, value => value.replaceAll('<', '&lt;').replaceAll('>', '&gt;')));
  }
  return output.join('');
}

function heldOutWindows10Release(html: string, evidenceId: string): HistoricalRelease | null {
  const headings = elements(html, 'h2');
  const selected = headings.filter(heading => attribute(heading.attributes, 'id') === 'windows-10-release-history');
  if (selected.length === 0) return null;
  if (selected.length !== 1 || text(selected[0]!.html) !== 'Windows 10 release history') return unsupported();
  const heading = selected[0]!;
  const next = headings.find(candidate => candidate.index > heading.index);
  const section = html.slice(heading.index, next?.index);
  const firstTable = elements(section, 'table')[0];
  if (!firstTable || attribute(firstTable.attributes, 'id') !== 'historyTable_0') return unsupported();
  const version = elements(section.slice(0, firstTable.index), 'strong');
  if (version.length !== 1 || text(version[0]!.html) !== 'Version 22H2 (OS build 19045)') return unsupported();
  const [header, ...rows] = elements(oneById(section, 'table', 'historyTable_0'), 'tr');
  const names = header ? elements(header.html, 'th').map(cell => text(cell.html)) : [];
  const expected = ['Servicing option', 'Update type', 'Availability date', 'Build', 'KB article'];
  if (names.length !== expected.length || expected.some((name, index) => name !== names[index])) return unsupported();
  const releaseDate = '2024-08-13';
  const selectedRows = rows.map(row => elements(row.html, 'td')).filter(cells => {
    if (cells.length !== expected.length) return unsupported();
    return text(cells[0]!.html) === 'General Availability Channel' &&
      text(cells[1]!.html) === '2024-08 B' && text(cells[2]!.html) === releaseDate;
  });
  if (selectedRows.length !== 1) return unsupported();
  const cells = selectedRows[0]!;
  const build = text(cells[3]!.html), kb = text(cells[4]!.html);
  const link = elements(cells[4]!.html, 'a');
  if (!/^19045\.\d+$/.test(build) || !/^KB\d{4,10}$/.test(kb) || link.length !== 1 ||
      attribute(link[0]!.attributes, 'href') !== `https://support.microsoft.com/help/${kb.slice(2)}`) return unsupported();
  return { evidenceId, recordId: `release:22H2:${build}:${kb}`, product: 'Windows 10', branch: '22H2', build, kb, releaseDate };
}

export function parseH0Html(bytes: Buffer, source: H0Source, parserRevision: string,
  profile: 'historical-pilot' | 'm3-windows11-24h2' = 'historical-pilot') {
  const maintenance = profile === 'm3-windows11-24h2';
  if (maintenance && source.url !== h0Urls[0]) throw new WinbinError('INVALID_INPUT', 'Release monitoring requires its fixed history source.');
  if (!Buffer.isBuffer(bytes) || bytes.length > 2 * 1024 * 1024) throw new WinbinError('RESOURCE_LIMIT', 'H0 HTML byte limit exceeded.');
  if (![...h0Urls, ...h0FollowupUrls, ...h0HeldOutUrls, ...historicalWindows10SearchUrls, ...historicalCatalogDetailResearchUrls, ...historicalCatalogCandidateDetailUrls].includes(source.url) || createHash('sha256').update(bytes).digest('hex') !== source.sha256) {
    throw new WinbinError('INTEGRITY_FAILURE', 'H0 HTML source binding mismatch.');
  }
  let html: string;
  try { html = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new WinbinError('UNSUPPORTED', 'H0 HTML encoding is unsupported.'); }
  const evidence: HistoricalEvidence = { ...source, bytes: bytes.length, parserRevision,
    extraction: 'unsupported', pagination: 'unknown' };
  let releases: HistoricalRelease[] = [];
  let updates: HistoricalUpdate[] = [];
  let detailFields: { updateId: string; architectureRaw: string; titleArchitecture: string | null;
    lastModifiedRaw: string; declaredUpdateSize: string; supersedenceNotNormalized: boolean } | null = null;
  let stage = 'layout';
  let diagnostics: { state: string; returnedRows: number; declaredMatches: number | null; page: number | null;
    pages: number | null; driverRows: number; requestedKbPresent: boolean | null } = {
    state: 'unsupported-layout', returnedRows: 0, declaredMatches: null, page: null, pages: null, driverRows: 0, requestedKbPresent: null,
  };
  try {
    html = visibleMarkup(html);
    if (new URL(source.url).pathname === '/ScopedViewInline.aspx') {
      stage = 'detail-identity';
      const expectedId = new URL(source.url).searchParams.get('updateid')!;
      const updateId = text(oneById(html, 'span', 'ScopedViewHandler_UpdateID')).toLowerCase();
      const title = text(oneById(html, 'span', 'ScopedViewHandler_titleText'));
      const expected = detailExpectations.get(expectedId);
      if (!expected || updateId !== expectedId || !new RegExp(`^${guid}$`).test(updateId) || !title.includes(`(${expected.kb})`)) {
        throw new WinbinError('INTEGRITY_FAILURE', 'Detail page does not match the selected source identity.');
      }
      stage = 'detail-fields';
      const field = (id: string, labelId: string, alternateLabels: readonly string[] = []) => {
        const contents = oneById(html, 'div', id);
        const label = text(oneById(contents, 'span', labelId));
        const full = text(contents);
        const matched = [label, ...alternateLabels].find(candidate => candidate.length > 0 && full.startsWith(candidate));
        if (!matched) return unsupported();
        return full.slice(matched.length).trim();
      };
      const architectureRaw = field('archDiv', 'ScopedViewHandler_labelArchitecture_Separator');
      const product = field('productsDiv', 'ScopedViewHandler_labelSupportedProducts_Separator', ['Supported products:']);
      const kbRaw = field('kbDiv', 'ScopedViewHandler_labelKBArticle_Separator', ['KB article numbers:']);
      if (product !== expected.product || !/^\d{4,10}$/.test(kbRaw) || `KB${kbRaw}` !== expected.kb) return unsupported();
      const declaredArchitecture = /^n\/a$/i.test(architectureRaw) ? null : architectureRaw.toLowerCase();
      if (declaredArchitecture !== null && !['x64', 'arm64', 'x86'].includes(declaredArchitecture)) return unsupported();
      const lastModifiedRaw = text(oneById(html, 'span', 'ScopedViewHandler_date'));
      const declaredUpdateSize = text(oneById(html, 'span', 'ScopedViewHandler_size'));
      if (lastModifiedRaw.length > 64 || declaredUpdateSize.length > 64 ||
          !/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(lastModifiedRaw) || !/^\d+(?:\.\d+)? (?:B|KB|MB|GB|TB)$/.test(declaredUpdateSize)) return unsupported();
      updates = [{ evidenceId: source.id, recordId: `catalog-detail:${updateId}`, updateId, revision: null,
        kbs: [expected.kb], title, products: [product], architecture: declaredArchitecture, packageFiles: null }];
      detailFields = { updateId, architectureRaw, titleArchitecture: architecture(title),
        lastModifiedRaw, declaredUpdateSize,
        supersedenceNotNormalized: /\bid=["']supersed(?:es|edby)Info["']/.test(html) };
      evidence.extraction = 'parsed';
      diagnostics.state = 'observed-detail-update-fields'; diagnostics.returnedRows = 1;
    } else if (source.url === historicalWindows10SearchUrls[0] && /\bid\s*=\s*["']ctl00_catalogBody_noResultText["']/i.test(html)) {
      stage = 'catalog-no-results';
      const header = oneById(html, 'table', 'ctl00_catalogBody_ResultsHeaderTable');
      if (text(oneById(header, 'span', 'ctl00_catalogBody_noResultText')) !== 'We did not find any results for' ||
          text(oneById(html, 'span', 'ctl00_catalogBody_noResultText')) !== 'We did not find any results for' ||
          text(oneById(header, 'span', 'ctl00_catalogBody_searchString')) !== '"KB5041580"' ||
          text(oneById(html, 'span', 'ctl00_catalogBody_searchString')) !== '"KB5041580"' ||
          oneById(html, 'div', 'tableContainer').trim() !== '' ||
          /\bid\s*=\s*["']ctl00_catalogBody_(?:searchDuration|updateMatches)["']/i.test(html)) return unsupported();
      evidence.extraction = 'parsed';
      evidence.pagination = 'terminal';
      diagnostics = { state: 'declared-query-no-results', returnedRows: 0, declaredMatches: 0,
        page: null, pages: null, driverRows: 0, requestedKbPresent: false };
    } else if (source.url.startsWith('https://www.catalog.update.microsoft.com/')) {
      stage = 'catalog-summary';
      const summary = text(oneById(html, 'span', 'ctl00_catalogBody_searchDuration'));
      const match = /^(\d+) - (\d+) of (\d+) \(page (\d+) of (\d+)\)$/.exec(summary);
      if (!match) return unsupported();
      const [start, end, total, page, pages] = match.slice(1).map(Number) as [number, number, number, number, number];
      if (page !== 1 || pages < 1 || pages > 100_000 || start !== 1 || end < start || end > total ||
          end > 1000 || !Number.isSafeInteger(total) || (pages === 1 && end !== total)) return unsupported();
      const query = new URL(source.url).searchParams.get('q')!;
      stage = 'catalog-query';
      if (text(oneById(html, 'span', 'ctl00_catalogBody_searchString')) !== `"${query}"`) return unsupported();
      const table = oneById(html, 'table', 'ctl00_catalogBody_updateMatches');
      stage = 'catalog-rows';
      const allRows = elements(table, 'tr');
      if (attribute(allRows[0]?.attributes ?? '', 'id') !== 'headerRow' ||
          (allRows[0]!.html.match(/<th\b/gi)?.length ?? 0) !== 8) return unsupported();
      const rows = allRows.slice(1);
      if (rows.length !== end - start + 1) return unsupported();
      const ids = new Set<string>();
      let driverRows = 0;
      updates = rows.map((row, ordinal) => {
        stage = 'catalog-fields';
        const rowId = attribute(row.attributes, 'id')!;
        const idMatch = new RegExp(`^(${guid})_R(\\d+)$`).exec(rowId);
        if (!idMatch || Number(idMatch[2]) !== ordinal || ids.has(idMatch[1]!)) return unsupported();
        const id = idMatch[1]!; ids.add(id);
        const cells = elements(row.html, 'td');
        if (cells.length !== 8) return unsupported();
        for (const [i, cell] of cells.entries()) {
          const cellId = attribute(cell.attributes, 'id');
          if ((i < 7 || cellId !== null) && cellId !== `${id}_C${i}_R${ordinal}`) return unsupported();
        }
        const title = text(oneById(cells[1]!.html, 'a', `${id}_link`));
        const product = text(cells[2]!.html);
        if (/\bdriver/i.test(text(cells[3]!.html)) || /\bdriver/i.test(product)) driverRows++;
        const kbs = [...new Set(title.match(/\bKB\d{4,10}\b/g) ?? [])];
        // originalSize is a Catalog UPDATE-row declaration, NOT a package-file size.
        return { evidenceId: source.id, recordId: `catalog:${id}`, updateId: id, revision: null,
          kbs, title, products: [product], architecture: architecture(title), packageFiles: null };
      });
      const requestedKbPresent = /^KB\d+$/.test(query) ? updates.every(update => update.kbs.includes(query)) : null;
      if (requestedKbPresent === false) return unsupported();
      evidence.extraction = pages > 1 ? 'truncated' : 'parsed';
      evidence.pagination = pages > 1 ? 'more' : 'terminal';
      diagnostics = { state: pages > 1 ? 'first-page-only' : 'declared-query-page-complete', returnedRows: updates.length,
        declaredMatches: total, page, pages, driverRows, requestedKbPresent };
    } else if (source.url === h0Urls[0]) {
      const branches = new Set<string>();
      for (const detail of elements(html, 'details')) {
        const summary = /<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/i.exec(detail.html);
        const branch = summary && /^Version (25H2|24H2) \(OS build (\d+)\)$/.exec(text(summary[1]!));
        if (!branch) continue;
        if (maintenance && branch[1] !== '24H2') continue;
        const tables = elements(detail.html, 'table').filter(table => /^historyTable_\d+$/.test(attribute(table.attributes, 'id') ?? ''));
        if (tables.length === 0) continue; // Hotpatch calendars have different semantics.
        if (tables.length !== 1 || branches.has(branch[1]!)) return unsupported();
        if (maintenance && branch[2] !== '26100') return unsupported();
        branches.add(branch[1]!);
        for (const [i, row] of elements(tables[0]!.html, 'tr').entries()) {
          if (i === 0) continue;
          const cells = elements(row.html, 'td').map(cell => text(cell.html));
          if (cells.length !== 5) return unsupported();
          const [, , date, build, kb] = cells;
          if (!maintenance && (branch[1] === '25H2' ? !date!.startsWith('2026-11-') : !selectedKbs.includes(kb!))) continue;
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date!) || !new RegExp(`^${branch[2]}\\.\\d+$`).test(build!)) return unsupported();
          if (maintenance && kb === '') continue; // A row without a KB supplies no KB-linked declaration.
          if (!/^KB\d{4,10}$/.test(kb!)) return unsupported();
          releases.push({ evidenceId: source.id, recordId: `release:${branch[1]}:${build}:${kb}`,
            product: 'Windows 11', branch: branch[1]!, build: build!, kb: kb!, releaseDate: date! });
          if (releases.length > 1000) return unsupported();
        }
      }
      if (branches.size !== (maintenance ? 1 : 2) || releases.length === 0) return unsupported();
      evidence.extraction = 'parsed';
      if (maintenance) {
        const seen = new Set<string>();
        for (const row of releases) {
          const identity = `${row.build}:${row.kb}`;
          if (seen.has(identity)) return unsupported();
          seen.add(identity);
        }
        // The stable content window deliberately excludes capture time and HTML layout.
        releases.sort(compareM3ReleaseRows);
        if (releases.length > maxMaintenanceReleaseRows) {
          evidence.extraction = 'truncated';
          evidence.pagination = 'more';
          releases = releases.slice(0, maxMaintenanceReleaseRows);
        }
      }
      diagnostics.state = maintenance ? 'windows11-24h2-release-window' : 'selected-standard-history-rows';
      diagnostics.returnedRows = releases.length;
    } else if (source.url === h0HeldOutUrls[1]) {
      const release = heldOutWindows10Release(html, source.id);
      if (release) {
        releases = [release];
        evidence.extraction = 'parsed';
        diagnostics = { ...diagnostics, state: 'selected-windows10-22h2-release-row', returnedRows: 1 };
      } else {
        diagnostics.state = 'windows10-release-layout-unverified';
      }
    } else {
      // The fixed checkpoint article is context evidence; no schema for dependency edges is claimed.
      diagnostics.state = 'dependency-semantics-not-extracted';
    }
    stage = 'schema';
    const inventory = parseHistoricalInventory({ schemaVersion: 1, evidence: [evidence], releases, updates });
    return { inventory, diagnostics, detailFields };
  } catch (error) {
    if (!(error instanceof WinbinError) || !['UNSUPPORTED', 'INVALID_INPUT'].includes(error.code)) throw error;
    releases = []; updates = [];
    return { inventory: parseHistoricalInventory({ schemaVersion: 1, evidence: [{ ...evidence, extraction: 'unsupported', pagination: 'unknown' }], releases, updates }),
      diagnostics: { state: `unsupported-${stage}`, returnedRows: 0, declaredMatches: null, page: null, pages: null, driverRows: 0, requestedKbPresent: null }, detailFields: null };
  }
}

/** Project the fixed M3 metadata-only source. This does not perform a request or admit an artifact. */
export function projectM3ReleaseHistory(bytes: Buffer, source: H0Source, parserRevision: string) {
  const parsed = parseH0Html(bytes, source, parserRevision, 'm3-windows11-24h2');
  if (parsed.diagnostics.state !== 'windows11-24h2-release-window') {
    throw new WinbinError('UNSUPPORTED', 'The Windows 11 24H2 release history did not yield its expected metadata window.');
  }
  const releases = parsed.inventory.releases.map(({ product, branch, build, kb, releaseDate }) =>
    ({ product, branch, build, kb, releaseDate })).sort(compareM3ReleaseRows);
  const scope = 'windows11-24h2-release-history-window-v1' as const;
  return {
    scope, releases, maximumRows: maxMaintenanceReleaseRows, packageDenominator: null,
    source: parsed.inventory.evidence[0]!,
    snapshotSha256: createHash('sha256').update(JSON.stringify({ scope, releases })).digest('hex'),
  };
}

export function combineH0Inventory(parts: HistoricalInventory[]) {
  return parseHistoricalInventory({ schemaVersion: 1, evidence: parts.flatMap(part => part.evidence),
    releases: parts.flatMap(part => part.releases), updates: parts.flatMap(part => part.updates) });
}
