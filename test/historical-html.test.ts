import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { parseH0Html, combineH0Inventory, projectM3ReleaseHistory } from '../src/historical-html.js';
import { acceptHostedReleaseCheck, projectHostedReleaseCheck } from '../src/hosted-release-check.js';
import type { HostedReleaseClaim } from '../src/hosted-release-check.js';
import { reconcileHistoricalInventory } from '../src/historical-inventory.js';
import { h0Urls, h0FollowupUrls, h0HeldOutUrls, historicalCatalogDetailResearchUrls, historicalCatalogCandidateDetailUrls } from '../src/historical-source.js';

const id = '00000000-0000-0000-0000-000000000001';
function row(title = 'Synthetic x64 (KB5043080)') {
  const cells = ['', `<a id='${id}_link'>${title}</a>`, 'Synthetic product', 'Synthetic category', '12/2/2026', 'n/a',
    `<span id='${id}_originalSize'>123456789</span>`, 'Download'];
  return `<tr id='${id}_R0'>${cells.map((cell, i) => `<td id='${id}_C${i}_R0'>${cell}</td>`).join('')}</tr>`;
}
function catalog(body = row(), summary = '1 - 1 of 1 (page 1 of 1)', query = 'KB5043080') {
  return `<span id='ctl00_catalogBody_searchString'>&quot;${query}&quot;</span>` +
    `<span id='ctl00_catalogBody_searchDuration'>${summary}</span>` +
    `<table id='ctl00_catalogBody_updateMatches'><tr id='headerRow'>${'<th>Synthetic header</th>'.repeat(8)}</tr>${body}</table>`;
}
function parse(html: string, url = h0Urls[2]!) {
  const bytes = Buffer.from(html);
  return parseH0Html(bytes, { id: 'synthetic-evidence', url, sha256: createHash('sha256').update(bytes).digest('hex'),
    retrievedAt: '2026-12-04T00:00:00.000Z' }, 'synthetic-parser-v1');
}

test('observed Catalog layout preserves declared update identity with unknown files/revision', () => {
  const result = parse(catalog());
  assert.equal(result.inventory.evidence[0]!.extraction, 'parsed');
  assert.equal(result.inventory.evidence[0]!.pagination, 'terminal');
  const update = result.inventory.updates[0]!;
  assert.equal(update.updateId, id); assert.equal(update.revision, null);
  assert.equal(update.architecture, 'x64'); assert.equal(update.packageFiles, null);
  assert.equal(reconcileHistoricalInventory(result.inventory).coverage.historicalPackageDenominator, null);
});

test('held-out Catalog query binds its KB and unrecognized Windows 10 HTML stays context', () => {
  const result = parse(catalog(row('Synthetic Windows 11 23H2 x64 (KB5041585)'), undefined, 'KB5041585'), h0HeldOutUrls[0]!);
  assert.deepEqual(result.inventory.updates[0]!.kbs, ['KB5041585']);
  assert.equal(result.inventory.updates[0]!.architecture, 'x64');
  assert.equal(result.inventory.updates[0]!.packageFiles, null);
  assert.equal(parse(catalog(row(), undefined, 'KB5041585'), h0HeldOutUrls[0]!).inventory.evidence[0]!.extraction, 'unsupported');
  const win10 = parse('<html>Windows 10 release information</html>', h0HeldOutUrls[1]!);
  assert.equal(win10.diagnostics.state, 'windows10-release-layout-unverified');
  assert.deepEqual(win10.inventory.releases, []);
});

test('localized titles parse explicit architecture tokens without interpreting localized dates', () => {
  const result = parse(catalog(row('Synthetic arm64 日本語 &amp; title (KB5043080)')));
  assert.equal(result.inventory.updates[0]!.architecture, 'arm64');
  assert.ok(result.inventory.updates[0]!.title.includes('&'));
  assert.equal(result.inventory.releases.length, 0);
  assert.equal(parse(catalog(row('Synthetic x64 arm64 (KB5043080)'))).inventory.updates[0]!.architecture, null);
});

test('first-page evidence stays truncated and query terms never assign missing applicability', () => {
  const query = '2026-11 Windows 11 Version 25H2 x64';
  const result = parse(catalog(row('Synthetic unrelated driver'), '1 - 1 of 681 (page 1 of 28)', query), h0Urls[5]!);
  assert.equal(result.inventory.evidence[0]!.extraction, 'truncated');
  assert.equal(result.inventory.evidence[0]!.pagination, 'more');
  assert.deepEqual(result.inventory.updates[0]!.kbs, []);
  assert.equal(result.inventory.updates[0]!.architecture, null);
  assert.equal(result.diagnostics.declaredMatches, 681);
});

test('missing layout, wrong query, row identity/count drift and active tags yield unsupported, not empty success', () => {
  for (const html of ['<html>enable scripting</html>', catalog(row(), '1 - 2 of 2 (page 1 of 1)'),
    catalog(row(), '1 - 1 of 1 (page 1 of 1)', 'KB5048667'),
    catalog(row().replace(`${id}_C2_R0`, `${id}_C2_R1`)),
    catalog(row('Synthetic (KB5048667)')), catalog(row('<script>throw Error()</script> (KB5043080)')),
    catalog(row('Synthetic &unknown; (KB5043080)'))]) {
    const result = parse(html);
    assert.equal(result.inventory.evidence[0]!.extraction, 'unsupported');
    assert.deepEqual(result.inventory.updates, []);
    assert.ok(result.diagnostics.state.startsWith('unsupported-'));
  }
});

function history(branch: string, build: string, rows: string, tableId: string) {
  return `<details><summary><strong>Version ${branch} (OS build ${build})</strong></summary>` +
    `<table id='${tableId}'><tr><th>Header</th></tr>${rows}</table></details>`;
}
function release(date: string, build: string, kb: string) {
  return `<tr><td>Synthetic channel</td><td>Synthetic type</td><td>${date}</td><td>${build}</td><td><a>${kb}</a></td></tr>`;
}
test('release extraction keeps branch context and excludes other dates and hotpatch calendars', () => {
  const html = history('25H2', '26200', release('2026-11-10', '26200.9999', 'KB5999999') +
    release('2026-10-01', '26200.8888', 'KB5888888'), 'historyTable_2') +
    history('24H2', '26100', release('2024-12-10', '26100.2605', 'KB5048667'), 'historyTable_3') +
    history('25H2', '26200', release('2026-11-01', '26200.7777', 'KB5777777'), 'HotpatchCalendar_Version25H2_2026');
  const result = parse(html, h0Urls[0]!);
  assert.equal(result.inventory.evidence[0]!.extraction, 'parsed');
  assert.equal(result.inventory.releases.length, 2);
  assert.deepEqual(new Set(result.inventory.releases.map(row => row.kb)), new Set(['KB5999999', 'KB5048667']));
  assert.equal(result.inventory.evidence[0]!.pagination, 'unknown');
});

test('M3 release monitoring selects the bounded current window and keeps no-change identity independent of capture time', () => {
  const rows = Array.from({ length: 18 }, (_, index) =>
    release(`2026-12-${String(index + 1).padStart(2, '0')}`, `26100.${9000 + index}`, `KB60000${String(index).padStart(2, '0')}`));
  const outside = history('25H2', '26200', release('2026-12-20', '26200.1000', 'KB6999999'), 'historyTable_4');
  const report = (html: string, retrievedAt = '2026-12-20T00:00:00.000Z', url = h0Urls[0]!) => {
    const body = Buffer.from(html);
    return projectM3ReleaseHistory(body, { id: 'fixture', url, retrievedAt, sha256: createHash('sha256').update(body).digest('hex') }, 'fixture-parser');
  };
  const page = history('24H2', '26100', rows.join(''), 'historyTable_3');
  const first = report(history('24H2', '26100', rows.join('') + release('2024-10-01', '26100.1742', ''), 'historyTable_3') + outside);
  assert.equal(first.releases.length, 16);
  assert.equal(first.packageDenominator, null);
  assert.equal(first.source.extraction, 'truncated');
  assert.ok(first.releases.every(row => row.branch === '24H2'));
  assert.equal(first.releases.some(row => row.build === '26100.9001'), false);
  const later = report(history('24H2', '26100', [...rows].reverse().join(''), 'historyTable_13'), '2026-12-21T00:00:00.000Z');
  assert.notEqual(first.source.sha256, later.source.sha256);
  assert.notEqual(first.source.retrievedAt, later.source.retrievedAt);
  assert.equal(first.snapshotSha256, later.snapshotSha256);
  assert.notEqual(first.snapshotSha256, report(page.replace('26100.9017', '26100.9020')).snapshotSha256);
  assert.throws(() => report(outside), /did not yield/);
  assert.throws(() => report(page, undefined, h0Urls[1]), /fixed history source/);
  assert.throws(() => report(history('24H2', '26100', rows[0]! + rows[0]!, 'historyTable_3')), /did not yield/);
});

test('checkpoint context is not silently promoted into parsed dependency edges', () => {
  const result = parse('<html>Synthetic checkpoint context</html>', h0Urls[1]!);
  assert.equal(result.inventory.evidence[0]!.extraction, 'unsupported');
  assert.equal(result.diagnostics.state, 'dependency-semantics-not-extracted');
  assert.equal(combineH0Inventory([result.inventory]).updates.length, 0);
});

test('body digest/provider binding and byte bounds fail before parsing', () => {
  const source = { id: 'source', url: h0Urls[2]!, sha256: 'a'.repeat(64), retrievedAt: '2026-12-04T00:00:00.000Z' };
  assert.throws(() => parseH0Html(Buffer.from('data'), source, 'parser'), /binding mismatch/);
  assert.throws(() => parseH0Html(Buffer.alloc(2 * 1024 * 1024 + 1), source, 'parser'), /byte limit/);
});

test('nested outer layout does not hide uniquely identified Catalog fields', () => {
  const result = parse(`<span class='synthetic-wrapper'>${catalog()}</span>`);
  assert.equal(result.inventory.evidence[0]!.extraction, 'parsed');
  assert.equal(result.inventory.updates.length, 1);
});

test('observed anonymous Download cell does not invent missing semantic cell identity', () => {
  const result = parse(catalog(row().replace(` id='${id}_C7_R0'`, '')));
  assert.equal(result.inventory.evidence[0]!.extraction, 'parsed');
  assert.equal(result.inventory.updates.length, 1);
});

test('inert regions and attribute strings cannot become declared result markup', () => {
  for (const html of [`<!--${catalog()}-->`, `<script>const synthetic = '${catalog()}';</script>`,
    `<style>${catalog()}</style>`, `<textarea>${catalog()}</textarea>`, `<template>${catalog()}</template>`,
    `<div data-synthetic="${catalog().replaceAll('"', '&quot;')}">Empty document</div>`,
    '<!--unterminated', '<script>unterminated']) {
    const result = parse(html);
    assert.equal(result.inventory.evidence[0]!.extraction, 'unsupported');
    assert.equal(result.inventory.updates.length, 0);
  }
});

test('invalid UTF-8 fails with a sanitized typed error', () => {
  const bytes = Buffer.from([0xff]);
  assert.throws(() => parseH0Html(bytes, { id: 'source', url: h0Urls[2]!,
    sha256: createHash('sha256').update(bytes).digest('hex'), retrievedAt: '2026-12-04T00:00:00.000Z' }, 'parser'),
  (error: unknown) => error instanceof Error && 'code' in error && error.code === 'UNSUPPORTED');
});

const detailId = '8cea1349-3ff8-4482-af64-9db80cb71ffb';
function detail() {
  return `<span id='ScopedViewHandler_UpdateID'>${detailId}</span>` +
    `<span id='ScopedViewHandler_titleText'>Synthetic x64 update (KB5043080)</span>` +
    `<div id='archDiv'><span id='ScopedViewHandler_labelArchitecture_Separator'>Architecture:</span>n/a</div>` +
    `<div id='productsDiv'><span id='ScopedViewHandler_labelSupportedProducts_Separator'>Products:</span>Windows 11</div>` +
    `<div id='kbDiv'><span id='ScopedViewHandler_labelKBArticle_Separator'>KB:</span>5043080</div>` +
    `<span id='ScopedViewHandler_date'>9/10/2024</span><span id='ScopedViewHandler_size'>999 MB</span>` +
    `<div id='supersedesInfo'>Synthetic relationship</div>`;
}

test('authorized detail page binds observed GUID and KB without fabricating files or architecture', () => {
  const result = parse(detail(), h0FollowupUrls[2]!);
  assert.equal(result.inventory.evidence[0]!.extraction, 'parsed');
  assert.equal(result.inventory.updates[0]!.updateId, detailId);
  assert.equal(result.inventory.updates[0]!.architecture, null);
  assert.equal(result.inventory.updates[0]!.revision, null);
  assert.equal(result.inventory.updates[0]!.packageFiles, null);
  assert.equal(result.detailFields!.titleArchitecture, 'x64');
  assert.equal(result.detailFields!.architectureRaw, 'n/a');
  assert.equal(result.detailFields!.supersedenceNotNormalized, true);
  assert.equal(result.inventory.releases.length, 0);
});

test('fresh server detail pages bind their fixed product and KB without promoting update size', () => {
  const serverId = 'fe12f49d-f2f0-4de3-a2ed-2946a5bbd7ef';
  const html = detail().replace(detailId, serverId).replace('Synthetic x64 update (KB5043080)', 'Synthetic server x64 update (KB5043080)')
    .replace('Windows 11', 'Microsoft Server Operating System-24H2');
  const result = parse(html, historicalCatalogDetailResearchUrls[0]!);
  assert.equal(result.inventory.evidence[0]!.extraction, 'parsed');
  assert.equal(result.inventory.updates[0]!.updateId, serverId);
  assert.deepEqual(result.inventory.updates[0]!.products, ['Microsoft Server Operating System-24H2']);
  assert.equal(result.inventory.updates[0]!.packageFiles, null);
  assert.equal(result.detailFields!.declaredUpdateSize, '999 MB');
});

test('candidate detail profile binds its previously evidenced server identity', () => {
  const candidateId = 'a21d8d4b-3c11-479b-922d-2f50fc9098bd';
  const html = detail().replace(detailId, candidateId).replace('Synthetic x64 update (KB5043080)', 'Synthetic server x64 update (KB5046339)')
    .replace('Windows 11', 'Windows 10 and later Dynamic Update').replace('>5043080</div>', '>5046339</div>')
    .replace('Products:', 'Supported products:').replace('KB:</span>', 'KB article numbers:</span>');
  const result = parse(html, historicalCatalogCandidateDetailUrls[0]!);
  assert.equal(result.inventory.evidence[0]!.extraction, 'parsed');
  assert.equal(result.inventory.updates[0]!.updateId, candidateId);
  assert.deepEqual(result.inventory.updates[0]!.products, ['Windows 10 and later Dynamic Update']);
  assert.equal(result.inventory.updates[0]!.packageFiles, null);
});

test('detail URL alone never establishes page identity or selected KB', () => {
  assert.throws(() => parse(detail().replace(detailId, id), h0FollowupUrls[2]!), /selected source identity/);
  assert.throws(() => parse(detail().replace('(KB5043080)', '(KB5048667)'), h0FollowupUrls[2]!), /selected source identity/);
  const result = parse(detail().replace('>5043080</div>', '>5048667</div>'), h0FollowupUrls[2]!);
  assert.equal(result.inventory.evidence[0]!.extraction, 'unsupported');
});

test('followup search reuses bounded terminal-page semantics', () => {
  const result = parse(catalog(row('Synthetic x64 (KB5132057)'), '1 - 1 of 1 (page 1 of 1)', 'KB5132057'), h0FollowupUrls[0]!);
  assert.equal(result.inventory.updates.length, 1);
  assert.equal(result.inventory.evidence[0]!.pagination, 'terminal');
});

test('detail diagnostic fields are bounded and reject unexpected prose', () => {
  for (const html of [detail().replace('9/10/2024', 'x'.repeat(1000)),
    detail().replace('999 MB', 'unexpected diagnostic prose'), detail().replace('9/10/2024', 'private/path')]) {
    const result = parse(html, h0FollowupUrls[2]!);
    assert.equal(result.inventory.evidence[0]!.extraction, 'unsupported');
    assert.equal(result.detailFields, null);
    assert.equal(result.inventory.updates.length, 0);
  }
});

test('cross-source KB links remain candidate sets after combining captured declarations', () => {
  const first = parse(history('25H2', '26200', release('2026-11-19', '26200.10075', 'KB5132057'), 'historyTable_2') +
    history('24H2', '26100', release('2024-12-10', '26100.2605', 'KB5048667'), 'historyTable_3'), h0Urls[0]!).inventory;
  const second = parse(catalog(row('Synthetic x64 (KB5132057)'), '1 - 1 of 1 (page 1 of 1)', 'KB5132057'), h0FollowupUrls[0]!).inventory;
  second.evidence[0]!.id = 'followup-evidence'; second.updates[0]!.evidenceId = 'followup-evidence';
  const result = reconcileHistoricalInventory(combineH0Inventory([first, second]));
  assert.equal(result.links.find(link => link.kb === 'KB5132057')!.updateIdentities.length, 1);
  assert.equal(result.coverage.historicalPackageDenominator, null);
});

test('Windows 10 held-out Catalog search records matching rows without assuming applicability', () => {
  const url = 'https://www.catalog.update.microsoft.com/Search.aspx?q=KB5041580';
  const html = catalog(row('Synthetic Windows 10 22H2 x64 (KB5041580)'), '1 - 1 of 1 (page 1 of 1)', 'KB5041580');
  const result = parse(html, url);
  assert.equal(result.inventory.evidence[0]!.pagination, 'terminal');
  assert.equal(result.inventory.updates.length, 1);
  assert.equal(result.inventory.updates[0]!.packageFiles, null);
  assert.equal(result.inventory.releases.length, 0);
  assert.equal(parse(html.replace('(KB5041580)', '(KB5041585)'), url).inventory.evidence[0]!.extraction, 'unsupported');
});

test('Windows 10 Catalog explicitly declares no results for the exact query', () => {
  const url = 'https://www.catalog.update.microsoft.com/Search.aspx?q=KB5041580';
  const marker = '<span id="ctl00_catalogBody_noResultText">We did not find any results for </span>';
  const html = '<table id="ctl00_catalogBody_ResultsHeaderTable"><tr><td>' + marker +
    '<span id="ctl00_catalogBody_searchString">&quot;KB5041580&quot;</span></td></tr></table>' +
    '<div id="tableContainer"> </div>';
  const result = parse(html, url);
  assert.equal(result.diagnostics.state, 'declared-query-no-results');
  assert.equal(result.diagnostics.declaredMatches, 0);
  assert.equal(result.inventory.evidence[0]!.extraction, 'parsed');
  assert.equal(result.inventory.evidence[0]!.pagination, 'terminal');
  assert.deepEqual(result.inventory.updates, []);
  assert.equal(reconcileHistoricalInventory(result.inventory).coverage.historicalPackageDenominator, null);
  for (const ambiguous of [html.replace('KB5041580', 'KB5041585'), html.replace(marker, marker + marker),
    html.replace('> </div>', '>Unexpected content</div>'),
    html + '<table id = "ctl00_catalogBody_updateMatches"></table>']) {
    assert.equal(parse(ambiguous, url).inventory.evidence[0]!.extraction, 'unsupported');
  }
});

test('held-out Windows 10 history selects one dated 22H2 release assertion', () => {
  const heading = '<h2 id="windows-10-release-history">Windows 10 release history</h2>';
  const version = '<strong>Version 22H2 (OS build 19045)</strong>';
  const header = '<tr><th>Servicing option</th><th>Update type</th><th>Availability date</th><th>Build</th><th>KB article</th></tr>';
  const row = '<tr><td>General Availability Channel</td><td>2024-08 B</td><td>2024-08-13</td><td>19045.4780</td><td><a href="https://support.microsoft.com/help/5041580">KB5041580</a></td></tr>';
  const later = row.replace('2024-08 B', '2024-08 D').replace('2024-08-13', '2024-08-27');
  const table = `<table id="historyTable_0"><tbody>${header}${later}${row}</tbody></table>`;
  const html = `${heading}${version}${table}`;
  const result = parse(html, h0HeldOutUrls[1]!);
  assert.equal(result.diagnostics.state, 'selected-windows10-22h2-release-row');
  assert.equal(result.inventory.evidence[0]!.pagination, 'unknown');
  assert.equal(result.inventory.updates.length, 0);
  assert.deepEqual(result.inventory.releases.map(({ product, branch, build, releaseDate, kb }) =>
    ({ product, branch, build, releaseDate, kb })), [
    { product: 'Windows 10', branch: '22H2', build: '19045.4780', releaseDate: '2024-08-13', kb: 'KB5041580' },
  ]);
  for (const ambiguous of [html.replace(row, row + row), html.replace('OS build 19045', 'OS build 19044'),
    html.replace('Availability date', 'Date'), html.replace(row, row.replace('/help/5041580', '/help/5041581')),
    html.replace(row, row.replace('19045.4780', '19044.4780')), `${heading}${version}<h2>Another section</h2>${table}`]) {
    const rejected = parse(ambiguous, h0HeldOutUrls[1]!);
    assert.equal(rejected.inventory.evidence[0]!.extraction, 'unsupported');
    assert.equal(rejected.inventory.releases.length, 0);
  }
});

test('hosted release checks bind the current claim and advance freshness without changing an unchanged snapshot', () => {
  const rows = [
    release('2026-11-30', '26100.11000', 'KB5000004'),
    release('2026-12-01', '26100.9000', 'KB5000003'),
    release('2026-12-01', '26100.10000', 'KB5000005'),
    release('2026-12-01', '26100.10000', 'KB5000001'),
  ];
  const page = history('24H2', '26100', rows.join(''), 'historyTable_1');
  const claim: HostedReleaseClaim = { owner: { runId: '10001', attempt: 1 }, sourceRevision: 'a'.repeat(40),
    policySha256: 'b'.repeat(64), predecessorSha256: 'c'.repeat(64),
    startedAt: '2026-12-03T00:00:00.000Z', expiresAt: '2026-12-03T00:05:00.000Z' };
  const capture = '2026-12-03T00:00:01.000Z';
  const receipt = projectHostedReleaseCheck(claim, Buffer.from(page), capture);
  assert.deepEqual(receipt.releases.map(row => row.kb), ['KB5000001', 'KB5000005', 'KB5000003', 'KB5000004']);
  const initial = acceptHostedReleaseCheck(claim, claim.policySha256, JSON.stringify(receipt), null, capture);
  const next = { ...claim, owner: { runId: '10002', attempt: 1 }, predecessorSha256: 'd'.repeat(64),
    startedAt: '2026-12-04T00:00:00.000Z', expiresAt: '2026-12-04T00:05:00.000Z' };
  const later = '2026-12-04T00:00:02.000Z';
  const replay = projectHostedReleaseCheck(next,
    Buffer.from(history('24H2', '26100', [...rows].reverse().join(''), 'historyTable_1')), later);
  const unchanged = acceptHostedReleaseCheck(next, claim.policySha256, JSON.stringify(replay), initial, later);
  assert.equal(unchanged.receipt.retrievedAt, later);
  assert.notEqual(unchanged.receipt.sourceSha256, initial.receipt.sourceSha256);
  assert.equal(unchanged.receipt.snapshotSha256, initial.receipt.snapshotSha256);
  assert.equal(unchanged.lastChangedAt, capture);
  const changed = projectHostedReleaseCheck(next, Buffer.from(page.replace('KB5000001', 'KB5000002')), later);
  assert.equal(acceptHostedReleaseCheck(next, claim.policySha256, JSON.stringify(changed), initial, later).lastChangedAt, later);
  assert.throws(() => acceptHostedReleaseCheck(next, null, JSON.stringify(replay), initial, later), /no longer current/);
  assert.throws(() => acceptHostedReleaseCheck(next, next.policySha256, JSON.stringify(replay), initial, next.expiresAt), /no longer current/);
  assert.throws(() => acceptHostedReleaseCheck(next, next.policySha256, JSON.stringify(receipt), initial, later), /current claim/);
  assert.throws(() => acceptHostedReleaseCheck({ ...next, predecessorSha256: 'e'.repeat(64) }, next.policySha256,
    JSON.stringify(replay), initial, later), /current claim/);
  assert.throws(() => acceptHostedReleaseCheck(next, next.policySha256, JSON.stringify(replay), unchanged, later), /current claim/);
  const reversed = [...replay.releases].reverse();
  const reversedDigest = createHash('sha256').update(JSON.stringify({ scope: replay.scope, releases: reversed })).digest('hex');
  assert.throws(() => acceptHostedReleaseCheck(next, next.policySha256,
    JSON.stringify({ ...replay, releases: reversed, snapshotSha256: reversedDigest }), initial, later), /canonical order/);
  assert.throws(() => acceptHostedReleaseCheck(next, next.policySha256,
    JSON.stringify({ ...replay, releases: [{ ...replay.releases[0], kb: 'KB5000003' }] }), initial, later), /does not match/);
  assert.throws(() => acceptHostedReleaseCheck(next, next.policySha256,
    JSON.stringify({ ...replay, url: 'https://example.org' }), initial, later), /fields are invalid/);
});
