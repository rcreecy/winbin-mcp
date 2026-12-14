import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { packedArtifactReleaseFiles, packedArtifactReleasePaths, readCiPackedInstall } from '../scripts/ci-packed-install.js';

test('CI proof requires every job to belong to the exact run attempt', () => {
  const source = readFileSync(new URL('../../scripts/collect-ci-proof.ts', import.meta.url), 'utf8');
  assert.match(source, /assert\.equal\(job\.run_attempt, metadata\.run_attempt, 'Job belongs to a different CI run attempt\.'\)/u);
  assert.doesNotMatch(source, /job\.run_attempt\s*<=\s*metadata\.run_attempt/u);
});

const job = 'check (windows-latest)';
const archiveSha256 = 'a'.repeat(64);
const packed = {
  schemaVersion: 1, filename: 'winbin-mcp-0.0.0.tgz', archiveSha256, unpackedSize: 16983488, fileCount: 1719,
  allowlist: 'passed', noticeManifest: 'present', legalStatus: 'not-cleared', requiredPaths: packedArtifactReleasePaths,
};
const installedReleaseFilesSha256 = Object.fromEntries(packedArtifactReleaseFiles.map(path => [path, 'b'.repeat(64)]));
const installed = { archiveSha256, installedReleaseFilesSha256, installedCitationParity: true };
const diagnostic = (value: unknown, step = 'Run npm run check', name = job) =>
  `${name}\t${step}\t2026-12-14T07:02:03.0012345Z ℹ ${JSON.stringify(value)}`;
const log = (...values: unknown[]) => values.map(value => diagnostic(value)).join('\r\n');

test('CI proof binds packed and installed evidence from the exact job check step', () => {
  const logs = [diagnostic(packed), diagnostic({ ...installed, archiveSha256: 'c'.repeat(64) }, 'Post Run actions/checkout'),
    diagnostic(installed, 'Run npm run check', 'check (ubuntu-latest)'), diagnostic(installed)].join('\r\n');
  assert.deepEqual(readCiPackedInstall(logs, job), { ...packed, ...installed });
  assert.equal(readCiPackedInstall(diagnostic(packed), job), undefined);
  assert.equal(readCiPackedInstall('', job), undefined);
});

test('CI proof refuses incomplete, ambiguous or substituted packed install evidence', () => {
  assert.throws(() => readCiPackedInstall(log(installed), job), /does not match/);
  assert.throws(() => readCiPackedInstall(log(packed, { ...installed, archiveSha256: 'c'.repeat(64) }), job), /does not match/);
  assert.throws(() => readCiPackedInstall(log(packed, packed, installed), job), /Duplicate packed artifact/);
  assert.throws(() => readCiPackedInstall(log(packed, installed, installed), job), /Duplicate offline install/);
  assert.throws(() => readCiPackedInstall(log({ ...packed, legalStatus: 'cleared' }, installed), job), /Invalid packed install diagnostic fields/);
  assert.throws(() => readCiPackedInstall(log(packed, { ...installed, installedReleaseFilesSha256: { ...installedReleaseFilesSha256, 'private.json': archiveSha256 } }), job),
    /Invalid packed install diagnostic fields/);
  assert.throws(() => readCiPackedInstall(log(packed, { ...installed, installedCitationParity: false }), job), /Invalid packed install diagnostic fields/);
});
