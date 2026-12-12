import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import test from 'node:test';
import { requireReleaseText, validateReleasePaths } from '../scripts/release-evidence.js';

test('release path policy admits runtime distribution and rejects workspace cargo', () => {
  assert.deepEqual(validateReleasePaths(['dist/src/cli.js', 'dist/scripts/release-evidence.js', 'LICENSES/Apache.txt', 'NOTICE', 'package.json']),
    ['LICENSES/Apache.txt', 'NOTICE', 'dist/scripts/release-evidence.js', 'dist/src/cli.js', 'package.json']);
  for (const path of ['.local/private.sqlite', 'AGENTS.md', '.github/workflows/ci.yml', 'docs/development/evidence/private.json', 'test/fixture.ts', 'src/private.ts', 'dist/src/cli.ts', 'node_modules/zod/index.js']) {
    assert.throws(() => validateReleasePaths([path]), /disallowed/);
  }
  assert.deepEqual(validateReleasePaths(['node_modules/@modelcontextprotocol/server/package.json', 'node_modules/@modelcontextprotocol/core/index.js', 'node_modules/zod/index.js'],
    ['@modelcontextprotocol/core', '@modelcontextprotocol/server', 'zod']), [
    'node_modules/@modelcontextprotocol/core/index.js', 'node_modules/@modelcontextprotocol/server/package.json', 'node_modules/zod/index.js']);
  for (const path of ['node_modules/undeclared/index.js', 'node_modules/zod/../private.txt', 'node_modules/zod/vendor/update.cab', 'node_modules/zod/vendor/code.pdb', 'LICENSES/update.msu']) {
    assert.throws(() => validateReleasePaths([path], ['@modelcontextprotocol/core', '@modelcontextprotocol/server', 'zod']), /disallowed/);
  }
});

test('release evidence command produces an allowlisted, reconciled offline report', () => {
  const builtPeMtime = statSync('dist/src/pe.js').mtimeMs;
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
  assert.equal(statSync('dist/src/pe.js').mtimeMs, builtPeMtime, 'release evidence must not rebuild dist during pack dry-run');
});


test('release text check rejects binary bytes under an allowed path', () => {
  assert.doesNotThrow(() => requireReleaseText('dist/src/cli.js', Buffer.from('export {};\n')));
  assert.throws(() => requireReleaseText('dist/src/cli.js', Buffer.from([0x4d, 0x5a, 0, 0x80])), /non-text bytes/);
});
