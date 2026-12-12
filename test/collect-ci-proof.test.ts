import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('CI proof requires every job to belong to the exact run attempt', () => {
  const source = readFileSync(new URL('../../scripts/collect-ci-proof.ts', import.meta.url), 'utf8');
  assert.match(source, /assert\.equal\(job\.run_attempt, metadata\.run_attempt, 'Job belongs to a different CI run attempt\.'\)/u);
  assert.doesNotMatch(source, /job\.run_attempt\s*<=\s*metadata\.run_attempt/u);
});
