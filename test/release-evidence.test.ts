import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { validateReleasePaths } from '../scripts/release-evidence.js';

test('release path policy admits runtime distribution and rejects workspace cargo', () => {
  assert.deepEqual(validateReleasePaths(['dist/src/cli.js', 'dist/scripts/release-evidence.js', 'LICENSES/Apache.txt', 'NOTICE', 'package.json']),
    ['LICENSES/Apache.txt', 'NOTICE', 'dist/scripts/release-evidence.js', 'dist/src/cli.js', 'package.json']);
  for (const path of ['.local/private.sqlite', 'AGENTS.md', '.github/workflows/ci.yml', 'docs/development/evidence/private.json', 'test/fixture.ts', 'src/private.ts', 'dist/src/cli.ts']) {
    assert.throws(() => validateReleasePaths([path]), /disallowed/);
  }
});

test('release evidence command produces an allowlisted, reconciled offline report', () => {
  const report = JSON.parse(execFileSync(process.execPath, ['dist/scripts/release-evidence.js'], { encoding: 'utf8' })) as {
    package: { fileCount: number; files: string[] };
    dependencies: { missingInstalled: string[]; versionMismatches: string[]; missingLicenses: string[]; directNoticeGaps: string[] };
    legalStatus: string;
  };
  assert.ok(report.package.fileCount > 0);
  assert.equal(report.dependencies.missingInstalled.length, 0);
  assert.equal(report.dependencies.versionMismatches.length, 0);
  assert.equal(report.dependencies.missingLicenses.length, 0);
  assert.equal(report.dependencies.directNoticeGaps.length, 0);
  assert.equal(report.legalStatus, 'not-cleared');
  assert.ok(report.package.files.every(path => !/^(?:\.local|docs|test|src|trust|\.github|AGENTS\.md)/.test(path)));
});
