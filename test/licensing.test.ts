import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { researchContext, software } from '../src/research.js';

const root = new URL('../../', import.meta.url);
function read(path: string): Buffer { return readFileSync(new URL(path, root)); }

test('canonical legal texts retain exact publisher bytes (no template substitutions)', () => {
  for (const [path, digest] of [
    ['LICENSE', 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30'],
    ['LICENSES/CC-BY-4.0.txt', '9ba9550ad48438d0836ddab3da480b3b69ffa0aac7b7878b5a0039e7ab429411'],
    ['LICENSES/ODC-By-1.0.txt', '11a6d83734845ad09d809667aa219857a5b985b28c258a2eebf5677668a6bd3b'],
  ]) {
    assert.equal(createHash('sha256').update(read(path!)).digest('hex'), digest, path);
  }
});

test('software manifest, citation and lock agree without claiming a released dataset', () => {
  const cff = JSON.parse(read('CITATION.cff').toString()) as Record<string, unknown>;
  const lock = JSON.parse(read('package-lock.json').toString()) as { packages: { '': { license: string; version: string } } };
  assert.equal(software.license, 'Apache-2.0');
  assert.equal(lock.packages[''].license, software.license);
  assert.equal(lock.packages[''].version, software.version);
  assert.equal(cff['cff-version'], '1.2.0');
  assert.equal(cff.license, software.license);
  assert.equal(cff['repository-code'], 'https://github.com/rcreecy/winbin-mcp');
  assert.deepEqual(cff.authors, [{ 'family-names': 'Creecy', 'given-names': 'Ryan' }]);
  // Until an actual release exists, the development placeholder is not a citation version.
  for (const field of ['version', 'date-released', 'doi', 'identifiers']) assert.equal(cff[field], undefined);
  const context = researchContext('local:test');
  assert.equal(context.catalog.snapshotId, 'local:test');
  assert.equal(context.catalog.license, null);
  assert.equal(context.catalog.release, null);
  assert.equal(context.catalog.publicationRights, 'unverified');
  assert.equal(context.catalog.targetDatabaseLicense, 'ODC-By-1.0');
  assert.equal(context.software.release, null);
  for (const file of ['NOTICE', 'CONTRIBUTING.md', 'THIRD-PARTY.md', 'docs/LICENSING.md',
    'docs/METADATA-LICENSING.md', 'docs/RESEARCH-ATTRIBUTION.md']) assert.ok(read(file).length > 0, file);
});
