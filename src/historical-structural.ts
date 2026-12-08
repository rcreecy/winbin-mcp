import { createHash } from 'node:crypto';
import { z } from 'zod';
import { WinbinError } from './errors.js';
import { validateHistoricalPackageDescriptor } from './historical-package.js';
import type { HistoricalPackageDescriptor, HistoricalPackageDescriptorValidationOptions, HistoricalStructuralResult } from './historical-package.js';

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const phase = z.object({ wallMs: z.number().min(0).max(1800000), cpuUserMicros: z.number().int().nonnegative().max(1800000000), cpuSystemMicros: z.number().int().nonnegative().max(1800000000) }).strict();
const section = z.object({ ordinal: z.number().int().nonnegative().max(95), name: z.string().max(8), virtualSize: z.number().int().nonnegative().max(0xffffffff), virtualAddress: z.number().int().nonnegative().max(0xffffffff), rawSize: z.number().int().nonnegative().max(32 * 1024 * 1024), rawOffset: z.number().int().nonnegative().max(32 * 1024 * 1024), characteristics: z.number().int().nonnegative().max(0xffffffff), rawSha256: sha }).strict();
const base = z.object({ sha256: sha, machine: z.number().int().nonnegative().max(65535), timestamp: z.number().int().nonnegative(), sizeOfImage: z.number().int().positive(), format: z.enum(['PE32', 'PE32+']) }).strict();
const peV1 = z.object({ schemaVersion: z.literal(1), profile: z.literal('pe-structure-v1'), base, sections: z.array(section).max(96), fieldGroups: z.object({ sections: z.literal('observed'), imports: z.literal('deferred'), exports: z.literal('deferred'), debug: z.literal('deferred'), version: z.literal('deferred'), loadConfiguration: z.literal('deferred'), signing: z.literal('deferred'), instrumentation: z.literal('deferred') }).strict() }).strict();
const groupStatus = z.enum(['observed', 'absent', 'unsupported']);
const importEntry = z.object({ library: z.string().min(1).max(128), name: z.string().min(1).max(256).nullable(), hint: z.number().int().nonnegative().max(65535).nullable(), ordinal: z.number().int().nonnegative().max(65535).nullable() }).strict();
const exportEntry = z.object({ name: z.string().min(1).max(256).nullable(), ordinal: z.number().int().nonnegative().max(0xffffffff), rva: z.number().int().nonnegative().max(0xffffffff), forwarder: z.string().min(1).max(256).nullable() }).strict();
const importGroup = z.object({ status: groupStatus, entries: z.array(importEntry).max(4096), outcome: z.string().min(1).max(64).nullable() }).strict();
const exportGroup = z.object({ status: groupStatus, entries: z.array(exportEntry).max(4096), outcome: z.string().min(1).max(64).nullable() }).strict();
const peV2 = z.object({ schemaVersion: z.literal(1), profile: z.literal('pe-structure-v2'), base, sections: z.array(section).max(96), imports: importGroup, delayImports: importGroup, exports: exportGroup,
  fieldGroups: z.object({ sections: z.literal('observed'), imports: groupStatus, delayImports: groupStatus, exports: groupStatus, debug: z.literal('deferred'), version: z.literal('deferred'), loadConfiguration: z.literal('deferred'), signing: z.literal('deferred'), instrumentation: z.literal('deferred') }).strict() }).strict();
const codeView = z.object({ format: z.literal('RSDS'), guid: z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/), age: z.number().int().nonnegative().max(0xffffffff), pathSha256: sha, pathBytes: z.number().int().nonnegative().max(4096) }).strict();
const debugEntry = z.object({ type: z.number().int().nonnegative().max(0xffffffff), timestamp: z.number().int().nonnegative().max(0xffffffff), majorVersion: z.number().int().nonnegative().max(0xffff), minorVersion: z.number().int().nonnegative().max(0xffff), sizeOfData: z.number().int().nonnegative().max(64 * 1024), dataSha256: sha, codeView: codeView.nullable() }).strict();
const debugGroup = z.object({ status: groupStatus, entries: z.array(debugEntry).max(128), outcome: z.string().min(1).max(64).nullable() }).strict();
const versionNumber = z.object({ major: z.number().int().nonnegative().max(0xffff), minor: z.number().int().nonnegative().max(0xffff), build: z.number().int().nonnegative().max(0xffff), revision: z.number().int().nonnegative().max(0xffff) }).strict();
const versionEntry = z.object({ resourceId: z.number().int().nonnegative().max(15), dataSha256: sha, dataBytes: z.number().int().positive().max(64 * 1024), fileVersion: versionNumber, productVersion: versionNumber,
  fileFlagsMask: z.number().int().nonnegative().max(0xffffffff), fileFlags: z.number().int().nonnegative().max(0xffffffff), fileOs: z.number().int().nonnegative().max(0xffffffff), fileType: z.number().int().nonnegative().max(0xffffffff), fileSubtype: z.number().int().nonnegative().max(0xffffffff) }).strict();
const versionGroup = z.object({ status: groupStatus, entries: z.array(versionEntry).max(16), outcome: z.string().min(1).max(64).nullable() }).strict();
const peV3 = z.object({ schemaVersion: z.literal(1), profile: z.literal('pe-structure-v3'), base, sections: z.array(section).max(96), imports: importGroup, delayImports: importGroup, exports: exportGroup, debug: debugGroup,
  fieldGroups: z.object({ sections: z.literal('observed'), imports: groupStatus, delayImports: groupStatus, exports: groupStatus, debug: groupStatus, version: z.literal('deferred'), loadConfiguration: z.literal('deferred'), signing: z.literal('deferred'), instrumentation: z.literal('deferred') }).strict() }).strict();
const peV4 = z.object({ schemaVersion: z.literal(1), profile: z.literal('pe-structure-v4'), base, sections: z.array(section).max(96), imports: importGroup, delayImports: importGroup, exports: exportGroup, debug: debugGroup, version: versionGroup,
  fieldGroups: z.object({ sections: z.literal('observed'), imports: groupStatus, delayImports: groupStatus, exports: groupStatus, debug: groupStatus, version: groupStatus, loadConfiguration: z.literal('deferred'), signing: z.literal('deferred'), instrumentation: z.literal('deferred') }).strict() }).strict();
const loadConfigurationEntry = z.object({ size: z.number().int().positive().max(64 * 1024), majorVersion: z.number().int().nonnegative().max(0xffff), minorVersion: z.number().int().nonnegative().max(0xffff), guardFlags: z.number().int().nonnegative().max(0xffffffff).nullable() }).strict();
const loadConfigurationStatus = z.enum(['observed', 'absent', 'unsupported', 'resource-limited']);
const loadConfigurationGroup = z.object({ status: loadConfigurationStatus, entries: z.array(loadConfigurationEntry).max(1), outcome: z.string().min(1).max(64).nullable() }).strict();
const peV5 = z.object({ schemaVersion: z.literal(1), profile: z.literal('pe-structure-v5'), base, sections: z.array(section).max(96), imports: importGroup, delayImports: importGroup, exports: exportGroup, debug: debugGroup, version: versionGroup, loadConfiguration: loadConfigurationGroup,
  fieldGroups: z.object({ sections: z.literal('observed'), imports: groupStatus, delayImports: groupStatus, exports: groupStatus, debug: groupStatus, version: groupStatus, loadConfiguration: loadConfigurationStatus, signing: z.literal('deferred'), instrumentation: z.literal('deferred') }).strict() }).strict();
const certificateEntry = z.object({ ordinal: z.number().int().nonnegative().max(15), offset: z.number().int().nonnegative().max(32 * 1024 * 1024), length: z.number().int().min(8).max(1024 * 1024), revision: z.number().int().nonnegative().max(0xffff), certificateType: z.number().int().nonnegative().max(0xffff), rawSha256: sha, payloadSha256: sha, payloadBytes: z.number().int().nonnegative().max(1024 * 1024) }).strict();
const certificateGroup = z.object({ status: loadConfigurationStatus, entries: z.array(certificateEntry).max(16), outcome: z.string().min(1).max(64).nullable() }).strict();
const peV6 = z.object({ schemaVersion: z.literal(1), profile: z.literal('pe-structure-v6'), base, sections: z.array(section).max(96), imports: importGroup, delayImports: importGroup, exports: exportGroup, debug: debugGroup, version: versionGroup, loadConfiguration: loadConfigurationGroup, signing: certificateGroup,
  fieldGroups: z.object({ sections: z.literal('observed'), imports: groupStatus, delayImports: groupStatus, exports: groupStatus, debug: groupStatus, version: groupStatus, loadConfiguration: loadConfigurationStatus, signing: loadConfigurationStatus, instrumentation: z.literal('deferred') }).strict() }).strict();
const similarityEntry = z.object({ algorithm: z.literal('sha256-executable-block-sketch-v1'), input: z.literal('executable-section-raw-bytes'), blockBytes: z.literal(4096), maxHashes: z.literal(64), sectionCount: z.number().int().positive().max(96), blockCount: z.number().int().positive().max(8192), hashes: z.array(sha).max(64) }).strict();
const similarityGroup = z.object({ status: z.enum(['observed', 'absent', 'resource-limited']), entries: z.array(similarityEntry).max(1), outcome: z.string().min(1).max(64).nullable() }).strict();
const peV7 = z.object({ schemaVersion: z.literal(1), profile: z.literal('pe-structure-v7'), base, sections: z.array(section).max(96), imports: importGroup, delayImports: importGroup, exports: exportGroup, debug: debugGroup, version: versionGroup, loadConfiguration: loadConfigurationGroup, signing: certificateGroup, similarity: similarityGroup,
  fieldGroups: z.object({ sections: z.literal('observed'), imports: groupStatus, delayImports: groupStatus, exports: groupStatus, debug: groupStatus, version: groupStatus, loadConfiguration: loadConfigurationStatus, signing: loadConfigurationStatus, similarity: z.enum(['observed', 'absent', 'resource-limited']), instrumentation: z.literal('deferred') }).strict() }).strict();
const checksum = z.object({ algorithm: z.literal('pe-checksum-v1'), checksumOffset: z.number().int().nonnegative().max(32 * 1024 * 1024), declared: z.number().int().nonnegative().max(0xffffffff), computed: z.number().int().nonnegative().max(0xffffffff), status: z.enum(['match', 'mismatch', 'not-provided']) }).strict();
const peV8 = z.object({ schemaVersion: z.literal(1), profile: z.literal('pe-structure-v8'), base, sections: z.array(section).max(96), imports: importGroup, delayImports: importGroup, exports: exportGroup, debug: debugGroup, version: versionGroup, loadConfiguration: loadConfigurationGroup, signing: certificateGroup, similarity: similarityGroup, checksum,
  fieldGroups: z.object({ sections: z.literal('observed'), imports: groupStatus, delayImports: groupStatus, exports: groupStatus, debug: groupStatus, version: groupStatus, loadConfiguration: loadConfigurationStatus, signing: loadConfigurationStatus, similarity: z.enum(['observed', 'absent', 'resource-limited']), checksum: z.literal('observed'), instrumentation: z.literal('deferred') }).strict() }).strict();
const pe = z.union([peV1, peV2, peV3, peV4, peV5, peV6, peV7, peV8]);
const member = z.object({ filename: z.string().min(1).max(128), inventoryName: z.string().min(1).max(240), folder: z.number().int().nonnegative().max(63), declaredBytes: z.number().int().positive().max(32 * 1024 * 1024), rawSha256: sha, rawBytes: z.number().int().positive().max(32 * 1024 * 1024), status: z.enum(['observed-pe', 'unsupported-format', 'malformed']), duplicateOf: z.string().min(1).max(240).nullable(), pe: pe.nullable(), outcome: z.string().max(64).nullable() }).strict();
const result = z.object({ schemaVersion: z.literal(1), profile: z.object({ id: z.enum(['cab-structural-v1', 'cab-structural-v2', 'cab-structural-v3', 'cab-structural-v4', 'cab-structural-v5', 'cab-structural-v6', 'cab-structural-v7', 'cab-structural-v8']), version: z.literal(1), configurationSha256: sha }).strict(), extractionKey: sha,
  input: z.object({ descriptor: z.unknown(), actualSha256: sha, size: z.number().int().positive().max(64 * 1024 * 1024), checks: z.object({ rawSha256: z.literal('verified'), rawSize: z.literal('verified') }).strict() }).strict(),
  envelope: z.object({ format: z.literal('CAB'), bodyBytes: z.number().int().min(36).max(64 * 1024 * 1024), unresolvedTrailerBytes: z.number().int().nonnegative().max(64 * 1024 * 1024) }).strict(),
  inventory: z.object({ files: z.number().int().positive().max(512), folders: z.number().int().positive().max(64), declaredExpandedBytes: z.number().int().nonnegative().max(64 * 1024 * 1024), eligibleMembers: z.number().int().nonnegative().max(64), unsupportedMembers: z.number().int().nonnegative().max(64), malformedMembers: z.number().int().nonnegative().max(64), uniqueContent: z.number().int().nonnegative().max(64), coverage: z.literal('partial') }).strict(),
  members: z.array(member).max(64), metrics: z.object({ validation: phase, inventory: phase, extraction: phase, structure: phase }).strict(), limitations: z.array(z.string().min(1).max(160)).max(32) }).strict();
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function fail(): never { throw new WinbinError('INTEGRITY_FAILURE', 'Historical structural result differs from its bounded input/profile.'); }

export function admitHistoricalStructuralResult(input: unknown, descriptor: HistoricalPackageDescriptor, options: HistoricalPackageDescriptorValidationOptions = {}): HistoricalStructuralResult {
  try {
    const value = result.parse(input), expected = validateHistoricalPackageDescriptor(descriptor, options), actual = validateHistoricalPackageDescriptor(value.input.descriptor, options);
    if (JSON.stringify(expected) !== JSON.stringify(actual) || value.input.actualSha256 !== expected.sha256 || value.input.size !== expected.size ||
      value.envelope.bodyBytes + value.envelope.unresolvedTrailerBytes !== expected.size || value.inventory.eligibleMembers !== value.members.length ||
      value.inventory.unsupportedMembers !== value.members.filter(member => member.status === 'unsupported-format').length ||
      value.inventory.malformedMembers !== value.members.filter(member => member.status === 'malformed').length || value.inventory.uniqueContent !== new Set(value.members.map(member => member.rawSha256)).size ||
      value.extractionKey !== digest({ profile: value.profile.id, inputSha256: expected.sha256, configurationSha256: value.profile.configurationSha256 })) return fail();
    const seenNames = new Map<string, { index: number; rawSha256: string }>();
    for (const [index, item] of value.members.entries()) {
      if (item.declaredBytes !== item.rawBytes || seenNames.has(item.inventoryName)) return fail();
      if (item.status === 'observed-pe' && !item.pe) return fail();
      if (item.status !== 'observed-pe' && item.pe) return fail();
      if (item.status === 'observed-pe' && item.outcome !== null) return fail();
      if (item.status !== 'observed-pe' && !item.outcome) return fail();
      if (item.duplicateOf !== null) {
        const prior = seenNames.get(item.duplicateOf);
        if (!prior || prior.index >= index || prior.rawSha256 !== item.rawSha256) return fail();
      }
      if (item.pe) {
        if ((value.profile.id === 'cab-structural-v1' && item.pe.profile !== 'pe-structure-v1') ||
            (value.profile.id === 'cab-structural-v2' && item.pe.profile !== 'pe-structure-v2') ||
            (value.profile.id === 'cab-structural-v3' && item.pe.profile !== 'pe-structure-v3') ||
            (value.profile.id === 'cab-structural-v4' && item.pe.profile !== 'pe-structure-v4') ||
            (value.profile.id === 'cab-structural-v5' && item.pe.profile !== 'pe-structure-v5') ||
            (value.profile.id === 'cab-structural-v6' && item.pe.profile !== 'pe-structure-v6') ||
            (value.profile.id === 'cab-structural-v7' && item.pe.profile !== 'pe-structure-v7') ||
            (value.profile.id === 'cab-structural-v8' && item.pe.profile !== 'pe-structure-v8')) return fail();
        if (item.pe.base.sha256 !== item.rawSha256) return fail();
        const ranges = item.pe.sections.filter(section => section.rawSize > 0).map(section => ({ start: section.rawOffset, end: section.rawOffset + section.rawSize }))
          .sort((left, right) => left.start - right.start);
        for (const section of item.pe.sections) if (section.rawOffset > item.rawBytes || section.rawSize > item.rawBytes - section.rawOffset) return fail();
        for (let sectionIndex = 1; sectionIndex < ranges.length; sectionIndex++) if (ranges[sectionIndex]!.start < ranges[sectionIndex - 1]!.end) return fail();
        if (item.pe.profile === 'pe-structure-v2' || item.pe.profile === 'pe-structure-v3' || item.pe.profile === 'pe-structure-v4' || item.pe.profile === 'pe-structure-v5' || item.pe.profile === 'pe-structure-v6' || item.pe.profile === 'pe-structure-v7' || item.pe.profile === 'pe-structure-v8') {
          if (item.pe.fieldGroups.imports !== item.pe.imports.status || item.pe.fieldGroups.delayImports !== item.pe.delayImports.status || item.pe.fieldGroups.exports !== item.pe.exports.status) return fail();
          for (const group of [item.pe.imports, item.pe.delayImports, item.pe.exports]) {
            if (group.status === 'absent' && (group.entries.length !== 0 || group.outcome !== null)) return fail();
            if (group.status === 'unsupported' && (group.entries.length !== 0 || !group.outcome)) return fail();
            if (group.status === 'observed' && group.outcome !== null) return fail();
          }
          for (const declaration of [...item.pe.imports.entries, ...item.pe.delayImports.entries]) {
            if ((declaration.name === null) === (declaration.ordinal === null)) return fail();
          }
          for (const declaration of item.pe.exports.entries) if (declaration.ordinal > 0xffffffff || declaration.rva > 0xffffffff) return fail();
        }
        if (item.pe.profile === 'pe-structure-v3' || item.pe.profile === 'pe-structure-v4' || item.pe.profile === 'pe-structure-v5' || item.pe.profile === 'pe-structure-v7' || item.pe.profile === 'pe-structure-v8') {
          if (item.pe.fieldGroups.debug !== item.pe.debug.status) return fail();
          if (item.pe.debug.status === 'absent' && (item.pe.debug.entries.length !== 0 || item.pe.debug.outcome !== null)) return fail();
          if (item.pe.debug.status === 'unsupported' && (item.pe.debug.entries.length !== 0 || !item.pe.debug.outcome)) return fail();
          if (item.pe.debug.status === 'observed' && item.pe.debug.outcome !== null) return fail();
          for (const entry of item.pe.debug.entries) if (entry.codeView && (entry.codeView.pathBytes > 4096 || entry.codeView.age > 0xffffffff)) return fail();
        }
        if (item.pe.profile === 'pe-structure-v4' || item.pe.profile === 'pe-structure-v5' || item.pe.profile === 'pe-structure-v7' || item.pe.profile === 'pe-structure-v8') {
          if (item.pe.fieldGroups.version !== item.pe.version.status) return fail();
          if (item.pe.version.status === 'absent' && (item.pe.version.entries.length !== 0 || item.pe.version.outcome !== null)) return fail();
          if (item.pe.version.status === 'unsupported' && (item.pe.version.entries.length !== 0 || !item.pe.version.outcome)) return fail();
          if (item.pe.version.status === 'observed' && item.pe.version.outcome !== null) return fail();
          for (let index = 0; index < item.pe.version.entries.length; index++) {
            const entry = item.pe.version.entries[index]!;
            if (entry.resourceId !== index || entry.dataBytes > 64 * 1024) return fail();
          }
        }
        if (item.pe.profile === 'pe-structure-v5' || item.pe.profile === 'pe-structure-v7' || item.pe.profile === 'pe-structure-v8') {
          if (item.pe.fieldGroups.loadConfiguration !== item.pe.loadConfiguration.status) return fail();
          if (item.pe.loadConfiguration.status === 'absent' && (item.pe.loadConfiguration.entries.length !== 0 || item.pe.loadConfiguration.outcome !== null)) return fail();
          if (item.pe.loadConfiguration.status === 'observed' && (item.pe.loadConfiguration.entries.length !== 1 || item.pe.loadConfiguration.outcome !== null)) return fail();
          if ((item.pe.loadConfiguration.status === 'unsupported' || item.pe.loadConfiguration.status === 'resource-limited') && (item.pe.loadConfiguration.entries.length !== 0 || !item.pe.loadConfiguration.outcome)) return fail();
        }
        if (item.pe.profile === 'pe-structure-v6' || item.pe.profile === 'pe-structure-v7' || item.pe.profile === 'pe-structure-v8') {
          if (item.pe.fieldGroups.signing !== item.pe.signing.status) return fail();
          if (item.pe.signing.status === 'absent' && (item.pe.signing.entries.length !== 0 || item.pe.signing.outcome !== null)) return fail();
          if (item.pe.signing.status === 'observed' && (item.pe.signing.entries.length === 0 || item.pe.signing.outcome !== null)) return fail();
          if ((item.pe.signing.status === 'unsupported' || item.pe.signing.status === 'resource-limited') && (item.pe.signing.entries.length !== 0 || !item.pe.signing.outcome)) return fail();
          for (let certificateIndex = 0; certificateIndex < item.pe.signing.entries.length; certificateIndex++) {
            const certificate = item.pe.signing.entries[certificateIndex]!;
            if (certificate.ordinal !== certificateIndex || certificate.payloadBytes !== certificate.length - 8 || certificate.offset % 8 !== 0) return fail();
            const alignedLength = Math.ceil(certificate.length / 8) * 8;
            if (certificate.offset > item.rawBytes || alignedLength > item.rawBytes - certificate.offset) return fail();
            const previous = item.pe.signing.entries[certificateIndex - 1];
            if (previous && certificate.offset !== previous.offset + Math.ceil(previous.length / 8) * 8) return fail();
            const first = item.pe.signing.entries[0]!;
            if (certificate.offset + alignedLength - first.offset > 1024 * 1024) return fail();
          }
        }
        if (item.pe.profile === 'pe-structure-v7' || item.pe.profile === 'pe-structure-v8') {
          if (item.pe.fieldGroups.similarity !== item.pe.similarity.status) return fail();
          if (item.pe.similarity.status === 'absent' && (item.pe.similarity.entries.length !== 0 || item.pe.similarity.outcome !== null)) return fail();
          if (item.pe.similarity.status === 'resource-limited' && (item.pe.similarity.entries.length !== 0 || !item.pe.similarity.outcome)) return fail();
          if (item.pe.similarity.status === 'observed' && (item.pe.similarity.entries.length !== 1 || item.pe.similarity.outcome !== null)) return fail();
          const fingerprint = item.pe.similarity.entries[0];
          if (fingerprint && (fingerprint.hashes.length === 0 || fingerprint.hashes.length > 64 || fingerprint.hashes.some((value, index, values) => index > 0 && value <= values[index - 1]!))) return fail();
        }
        if (item.pe.profile === 'pe-structure-v8') {
          if (item.pe.fieldGroups.checksum !== 'observed' || item.pe.checksum.checksumOffset + 4 > item.rawBytes) return fail();
          if ((item.pe.checksum.declared === 0 && item.pe.checksum.status !== 'not-provided') ||
              (item.pe.checksum.declared !== 0 && item.pe.checksum.status === 'not-provided') ||
              (item.pe.checksum.status === 'match' && item.pe.checksum.declared !== item.pe.checksum.computed) ||
              (item.pe.checksum.status === 'mismatch' && item.pe.checksum.declared === item.pe.checksum.computed)) return fail();
        }
      }
      seenNames.set(item.inventoryName, { index, rawSha256: item.rawSha256 });
    }
    return { ...value, input: { ...value.input, descriptor: actual } } as HistoricalStructuralResult;
  } catch { return fail(); }
}
