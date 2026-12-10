import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('operator guide stays aligned with the supported CLI/MCP contract', () => {
  const readme = readFileSync('README.md', 'utf8');
  const guide = readFileSync('docs/development/OPERATOR-GUIDE.md', 'utf8');
  for (const command of ['node dist/src/cli.js seed', 'node dist/src/cli.js get_index_status', 'node dist/src/cli.js get_index_coverage', 'node dist/src/cli.js search_artifacts', 'node dist/src/cli.js resolve_artifact', 'node dist/src/mcp.js']) {
    assert.ok(guide.includes(command), `guide is missing ${command}`);
  }
  for (const code of ['NO_MATCH', 'AMBIGUOUS', 'UNSUPPORTED', 'INCOMPLETE_IDENTITY']) assert.ok(guide.includes(code), `guide is missing ${code}`);
  assert.ok(guide.includes('denominator: null'));
  assert.ok(guide.includes('>=24.24.0 <25'));
  assert.match(readme, /Six CLI\/MCP tools are available/);
  assert.doesNotMatch(readme, /Five CLI\/MCP tools are available/);
});
