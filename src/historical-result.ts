import { createHash } from 'node:crypto';
import { z } from 'zod';
import { WinbinError } from './errors.js';
import { validateHistoricalPackageDescriptor } from './historical-package.js';
import type { HistoricalPackageDescriptor, HistoricalPackageResult } from './historical-package.js';

const count = z.number().int().nonnegative();
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const text = z.string().min(1).max(1024);
const pe = z.object({ sha256: sha, machine: count.max(65535), timestamp: count.max(0xffffffff), sizeOfImage: count.positive().max(0xffffffff), format: z.enum(['PE32', 'PE32+']) }).strict();
const metrics = z.object({ wallMs: z.number().min(0).max(1800000), cpuUserMicros: count.max(1800000000), cpuSystemMicros: count.max(1800000000) }).strict();
const resultSchema = z.object({
  schemaVersion: z.literal(1), profile: z.object({ id: z.literal('cab-selected-pe-v1'), version: z.literal(1), selectedFilename: text, configurationSha256: sha }).strict(),
  extractionKey: sha,
  input: z.object({ descriptor: z.unknown(), actualSha256: sha, size: count.positive().max(64 * 1024 * 1024), checks: z.object({ rawSha256: z.literal('verified'), rawSize: z.literal('verified') }).strict() }).strict(),
  envelope: z.object({ format: z.literal('CAB'), bodyBytes: count.min(36).max(64 * 1024 * 1024), unresolvedTrailerBytes: count.max(64 * 1024 * 1024) }).strict(),
  inventory: z.object({ files: count.min(1).max(512), folders: count.min(1).max(64), declaredExpandedBytes: count.max(64 * 1024 * 1024), unselectedFiles: count.max(511), classification: z.literal('inventory-only') }).strict(),
  selected: z.object({ filename: text, inventoryName: text, rawSha256: sha, rawBytes: count.positive().max(32 * 1024 * 1024), status: z.enum(['observed-pe', 'unsupported-format']), pe: pe.nullable(), classification: z.literal('observed') }).strict(),
  metrics: z.object({ validation: metrics, inventory: metrics, extraction: metrics, pe: metrics }).strict(), limitations: z.array(text).max(32),
}).strict();
const baselineSchema = z.object({ packageSha256: sha, packageBytes: count, cabinetBodyBytes: count, unresolvedTrailerBytes: count,
  fileCount: count, folders: count, declaredExpandedBytes: count, selected: z.object({ filename: text, rawBytes: count, observed: pe }) });
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function integrity(): never { throw new WinbinError('INTEGRITY_FAILURE', 'Historical worker result differs from its bounded input/profile or legacy reference.'); }
/** Admission, not source authentication. B0 requires a separate legacy parser reference for every PE field. */
export function admitHistoricalPackageResult(input: unknown, descriptor: HistoricalPackageDescriptor, baseline: unknown): HistoricalPackageResult {
  try {
    const result = resultSchema.parse(input), expected = validateHistoricalPackageDescriptor(descriptor), actual = validateHistoricalPackageDescriptor(result.input.descriptor);
    const reference = baselineSchema.parse(baseline);
    const configurationSha256 = hash({ profile: 'cab-selected-pe-v1', selectedFilename: result.profile.selectedFilename });
    if (JSON.stringify(expected) !== JSON.stringify(actual) || result.input.actualSha256 !== expected.sha256 || result.input.size !== expected.size ||
        result.envelope.bodyBytes + result.envelope.unresolvedTrailerBytes !== expected.size || result.inventory.unselectedFiles !== result.inventory.files - 1 ||
        result.profile.configurationSha256 !== configurationSha256 || result.extractionKey !== hash({ profile: 'cab-selected-pe-v1', inputSha256: expected.sha256, configurationSha256 }) ||
        reference.packageSha256 !== expected.sha256 || result.selected.status !== 'observed-pe' || !result.selected.pe ||
        reference.packageBytes !== expected.size || reference.cabinetBodyBytes !== result.envelope.bodyBytes || reference.unresolvedTrailerBytes !== result.envelope.unresolvedTrailerBytes ||
        reference.fileCount !== result.inventory.files || reference.folders !== result.inventory.folders || reference.declaredExpandedBytes !== result.inventory.declaredExpandedBytes ||
        !/^[A-Za-z0-9_.-]+(?:[\\/][A-Za-z0-9_.-]+)*$/.test(result.selected.inventoryName) || result.selected.inventoryName.split(/[\\/]/).some(part => part === '..' || part === '.') ||
        result.selected.rawSha256 !== result.selected.pe.sha256 || result.selected.filename !== reference.selected.filename ||
        result.profile.selectedFilename !== reference.selected.filename.toLowerCase() || result.selected.rawBytes !== reference.selected.rawBytes ||
        JSON.stringify(result.selected.pe) !== JSON.stringify(reference.selected.observed)) return integrity();
    return { ...result, input: { ...result.input, descriptor: actual } };
  } catch { return integrity(); }
}
