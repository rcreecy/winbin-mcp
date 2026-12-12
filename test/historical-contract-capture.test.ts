import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
test('historical primary-contract entry point refuses absent, old-profile or widened opt-in without requests', () => {
  const script = fileURLToPath(new URL('../scripts/historical-contract-capture.js', import.meta.url));
  for (const args of [[], ['--live-followup'], ['--live-contract', '--extra'], ['--live-dialog', '--extra'],
    ['--live-script-contract', '--extra'], ['--live-wua-research', '--extra'], ['--live-catalog-detail-research', '--extra'],
    ['--live-catalog-candidate-detail', '--extra'], ['--live-catalog-server-baseline', '--extra'],
    ['--live-catalog-server-checkpoint-lcu', '--live-catalog-server-successor-lcu'],
    ['--live-catalog-server-successor-lcu', '--extra'],
    ['--live-catalog-arm64-setup-du', '--extra'], ['--live-catalog-client-23h2-lcu', '--extra'], ['https://foreign.invalid/']]) {
    const output = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 10000, maxBuffer: 16384, windowsHide: true });
    assert.equal(output.status, 2); assert.equal(output.stdout, ''); assert.match(output.stderr, /separate authorization required/);
  }
});
