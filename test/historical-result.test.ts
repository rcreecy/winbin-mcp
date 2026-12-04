import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { admitHistoricalPackageResult } from '../src/historical-result.js';
import type { HistoricalPackageDescriptor } from '../src/historical-package.js';
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function fixture() {
  const descriptor: HistoricalPackageDescriptor = { schemaVersion: 1, packageId: null, updateId: null, revision: null,
    sourceUrl: 'https://catalog.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/11111111-1111-1111-1111-111111111111/public/synthetic.cab', sha256: 'a'.repeat(64), size: 1000 };
  const pe = { sha256: 'b'.repeat(64), machine: 34404, timestamp: 123, sizeOfImage: 4096, format: 'PE32+' };
  const configurationSha256 = hash({ profile: 'cab-selected-pe-v1', selectedFilename: 'synthetic.dll' });
  const phase = { wallMs: 1, cpuUserMicros: 1, cpuSystemMicros: 0 };
  const result = { schemaVersion: 1, profile: { id: 'cab-selected-pe-v1', version: 1, selectedFilename: 'synthetic.dll', configurationSha256 },
    extractionKey: hash({ profile: 'cab-selected-pe-v1', inputSha256: descriptor.sha256, configurationSha256 }),
    input: { descriptor, actualSha256: descriptor.sha256, size: 1000, checks: { rawSha256: 'verified', rawSize: 'verified' } },
    envelope: { format: 'CAB', bodyBytes: 990, unresolvedTrailerBytes: 10 }, inventory: { files: 2, folders: 1, declaredExpandedBytes: 1500, unselectedFiles: 1, classification: 'inventory-only' },
    selected: { filename: 'synthetic.dll', inventoryName: 'synthetic.dll', rawSha256: pe.sha256, rawBytes: 512, status: 'observed-pe', pe, classification: 'observed' },
    metrics: { validation: phase, inventory: phase, extraction: phase, pe: phase }, limitations: ['synthetic fixture'] };
  return { descriptor, result, baseline: { packageSha256: descriptor.sha256, packageBytes: 1000, cabinetBodyBytes: 990, unresolvedTrailerBytes: 10,
    fileCount: 2, folders: 1, declaredExpandedBytes: 1500, selected: { filename: 'synthetic.dll', rawBytes: 512, observed: { ...pe } } } };
}
test('historical result admits bounded metadata only after every legacy PE field agrees', () => {
  const { descriptor, result, baseline } = fixture(); assert.deepEqual(admitHistoricalPackageResult(result, descriptor, baseline), result);
  for (const field of ['machine', 'timestamp', 'sizeOfImage', 'format'] as const) {
    const changed = structuredClone(result); Object.assign(changed.selected.pe, { [field]: field === 'format' ? 'PE32' : 1 });
    assert.throws(() => admitHistoricalPackageResult(changed, descriptor, baseline), { code: 'INTEGRITY_FAILURE' });
  }
});
test('historical result rejects foreign input, unknown fields, excess values and inconsistent inventory', () => {
  const { descriptor, result, baseline } = fixture();
  for (const changed of [{ ...result, unexpected: true }, { ...result, extractionKey: '0'.repeat(64) },
    { ...result, input: { ...result.input, actualSha256: '0'.repeat(64) } },
    { ...result, inventory: { ...result.inventory, unselectedFiles: 0 } },
    { ...result, inventory: { ...result.inventory, files: 513, unselectedFiles: 512 } },
    { ...result, selected: { ...result.selected, rawBytes: 1024 ** 3 } },
    { ...result, selected: { ...result.selected, pe: null } },
    { ...result, metrics: { ...result.metrics, extraction: { wallMs: Infinity, cpuUserMicros: 0, cpuSystemMicros: 0 } } }]) {
    assert.throws(() => admitHistoricalPackageResult(changed, descriptor, baseline), { code: 'INTEGRITY_FAILURE' });
  }
});
