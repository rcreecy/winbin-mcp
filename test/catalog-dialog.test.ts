import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { projectCatalogDialog } from '../src/catalog-dialog.js';
import { WinbinError } from '../src/errors.js';

// Authored layout fixture, not Microsoft source or a package/file record.
const fixture = `<html><script>
var downloadInformation;
function render() {
let a = files[fileIndex].fileName, b = files[fileIndex].url;
let c = files[fileIndex].digest, d = files[fileIndex].sha256;
let labels = 'SHA1: SHA256:';
}
</script><form id="basketForm" method="post"><input type="hidden" name="updateIDs" value="PRIVATE-HIDDEN" /></form>
<form id="dialogForm" method="post" action="./DownloadDialog.aspx">
<input type="hidden" name="__VIEWSTATE" value="PRIVATE-VIEWSTATE" />
<script src="/ScriptResource.axd?secret=PRIVATE-QUERY&amp;t=private" type="text/javascript"></script>
<script src="Script/CommonTypes.js?7"></script></form></html>`;
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
function project(html = fixture) { const bytes = Buffer.from(html); return projectCatalogDialog(bytes, hash(bytes)); }
const code = (expected: string) => (error: unknown) => error instanceof WinbinError && error.code === expected;

test('static projection is deterministic and preserves only declared bounded metadata', () => {
  const result = project();
  assert.deepEqual(result, project());
  assert.deepEqual(result.forms, [
    { id: 'basketForm', method: 'post', action: null, hiddenFieldNames: ['updateIDs'] },
    { id: 'dialogForm', method: 'post', action: 'https://www.catalog.update.microsoft.com/DownloadDialog.aspx', hiddenFieldNames: ['__VIEWSTATE'] },
  ]);
  assert.deepEqual(result.externalScripts, [{ pathname: '/ScriptResource.axd', queryPresent: true }, { pathname: '/Script/CommonTypes.js', queryPresent: true }]);
  assert.equal(result.rendering.classification, 'declared');
  assert.equal(result.literalIndexedAssignmentCount, 0);
  assert.equal(result.fileRecords, 'not-extracted');
  assert.equal(result.constructorContract, 'unresolved'); assert.equal(result.postBodyContract, 'unresolved');
  assert.equal(result.upstreamCodeEvaluated, false);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|secret=|value|labels/);
});
test('only numeric direct indexed assignment text is counted, never evaluated or extracted', () => {
  const result = project(fixture.replace('var downloadInformation;', `var downloadInformation;
downloadInformation[0] = dangerous(); downloadInformation[12]=other;
downloadInformation[dynamic] = third; downloadInformation[1] == other;
let text="downloadInformation[99] = secret"; /* downloadInformation[88] = hidden; */`));
  assert.equal(result.literalIndexedAssignmentCount, 2);
  assert.doesNotMatch(JSON.stringify(result), /dangerous|dynamic|third|secret/);
});
test('input bounds, receipt digest and strict UTF-8 fail closed', () => {
  assert.throws(() => projectCatalogDialog(Buffer.alloc(524289), '0'.repeat(64)), code('RESOURCE_LIMIT'));
  assert.throws(() => projectCatalogDialog(Buffer.from(fixture), '0'.repeat(64)), code('INTEGRITY_FAILURE'));
  assert.throws(() => projectCatalogDialog(Buffer.from(fixture), 'SHA256'), code('INVALID_INPUT'));
  const bad = Buffer.from([0xc0, 0xaf]);
  assert.throws(() => projectCatalogDialog(bad, hash(bad)), code('INTEGRITY_FAILURE'));
});
test('unknown or malformed form/rendering layouts are unsupported', () => {
  for (const html of ['<html></html>', fixture.replace('files[fileIndex].sha256', 'other'),
    fixture.replace('</form>', ''), fixture.replace('id="dialogForm"', 'id="basketForm"'),
    fixture.replace('method="post"', 'method="delete"'), fixture.replace('name="updateIDs"', 'name="bad name"'),
    fixture.replace('id="basketForm"', 'id="basketForm" id="other"'), fixture.replace('</script>', ''),
    fixture.replace('<form id="basketForm"', '<form id="nested"><form id="basketForm"')]) {
    assert.throws(() => project(html), code('UNSUPPORTED'));
  }
});
test('comments and string-only declarations do not establish rendering layout', () => {
  assert.throws(() => project(fixture.replace('files[fileIndex].sha256', '"files[fileIndex].sha256"')), code('UNSUPPORTED'));
  assert.throws(() => project(fixture.replace('files[fileIndex].sha256', '/* files[fileIndex].sha256 */ other')), code('UNSUPPORTED'));
});
test('irrelevant disabled controls are accepted without exposing their content', () => {
  const result = project(fixture.replace('</form>', '<input type="button" disabled value="PRIVATE-BUTTON" /></form>'));
  assert.equal(result.forms[0]!.hiddenFieldNames.length, 1);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE-BUTTON/);
});
test('references stay at fixed origin and sensitive action queries are refused', () => {
  for (const ref of ['https://evil.example/script.js', '//evil.example/script.js', 'javascript:alert(1)',
    'https://user:secret@www.catalog.update.microsoft.com/a', '/a#fragment', '/a\\b', '/a&#63;x']) {
    assert.throws(() => project(fixture.replace('Script/CommonTypes.js?7', ref)), code('UNSUPPORTED'));
  }
  assert.throws(() => project(fixture.replace('./DownloadDialog.aspx', './DownloadDialog.aspx?secret=private')), code('UNSUPPORTED'));
});
test('script and field inventories are bounded and duplicate declarations rejected', () => {
  assert.throws(() => project(fixture.replace('</html>', '<script src="Script/CommonTypes.js?8"></script></html>')), code('UNSUPPORTED'));
  assert.throws(() => project(fixture.replace('</html>', Array.from({ length: 17 }, (_, i) => `<script src="s${i}.js"></script>`).join('') + '</html>')), code('UNSUPPORTED'));
  assert.throws(() => project(fixture.replace('name="updateIDs" value="PRIVATE-HIDDEN"', 'name="updateIDs" value="PRIVATE-HIDDEN" /><input type="hidden" name="updateIDs"')), code('UNSUPPORTED'));
  assert.throws(() => project(fixture.replace('</html>', Array.from({ length: 8 }, (_, i) => `<form id="f${i}"></form>`).join('') + '</html>')), code('RESOURCE_LIMIT'));
});
