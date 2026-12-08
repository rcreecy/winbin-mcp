import { createHash } from 'node:crypto';
import { inspectCab, extractCabFile, extractCabFiles } from './cab.js';
import { providerUrl } from './download.js';
import { WinbinError } from './errors.js';
import { inspectPe } from './pe.js';
import { inspectPeChecksumIntelligence, inspectPeDebugIntelligence, inspectPeIntelligence, inspectPeLoadConfigurationIntelligence, inspectPeSignedEnvelopeIntelligence, inspectPeSimilarityIntelligence, inspectPeStructure, inspectPeVersionIntelligence } from './pe.js';
import type { PeChecksumIntelligenceObservation, PeDebugIntelligenceObservation, PeIntelligenceObservation, PeLoadConfigurationIntelligenceObservation, PeObservation, PeSignedEnvelopeIntelligenceObservation, PeSimilarityIntelligenceObservation, PeStructuralObservation, PeVersionIntelligenceObservation } from './pe.js';

const MAX_PACKAGE = 64 * 1024 * 1024;
const PROFILE = 'cab-selected-pe-v1';
const STRUCTURAL_PROFILE = 'cab-structural-v1';
const MAX_STRUCTURAL_BYTES = 32 * 1024 * 1024;
const ELIGIBLE_EXTENSIONS = new Set(['.dll', '.exe', '.sys', '.ocx', '.cpl', '.scr']);
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
export interface HistoricalPackageDescriptor {
  schemaVersion: 1;
  packageId: string | null;
  updateId: string | null;
  revision: string | null;
  sourceUrl: string;
  sha256: string;
  size: number;
}
export interface HistoricalPackageDescriptorValidationOptions { allowNestedContainer?: boolean }
export interface PhaseMetrics { wallMs: number; cpuUserMicros: number; cpuSystemMicros: number }
export interface HistoricalPackageResult {
  schemaVersion: 1;
  profile: { id: 'cab-selected-pe-v1'; version: 1; selectedFilename: string; configurationSha256: string };
  extractionKey: string;
  input: { descriptor: HistoricalPackageDescriptor; actualSha256: string; size: number; checks: { rawSha256: 'verified'; rawSize: 'verified' } };
  envelope: { format: 'CAB'; bodyBytes: number; unresolvedTrailerBytes: number };
  inventory: { files: number; folders: number; declaredExpandedBytes: number; unselectedFiles: number; classification: 'inventory-only' };
  selected: { filename: string; inventoryName: string; rawSha256: string; rawBytes: number;
    status: 'observed-pe' | 'unsupported-format'; pe: PeObservation | null; classification: 'observed' };
  metrics: { validation: PhaseMetrics; inventory: PhaseMetrics; extraction: PhaseMetrics; pe: PhaseMetrics };
  limitations: string[];
}
export type HistoricalMemberStatus = 'observed-pe' | 'unsupported-format' | 'malformed';
export interface HistoricalStructuralMember {
  filename: string;
  inventoryName: string;
  folder: number;
  declaredBytes: number;
  rawSha256: string;
  rawBytes: number;
  status: HistoricalMemberStatus;
  duplicateOf: string | null;
  pe: PeStructuralObservation | PeIntelligenceObservation | PeDebugIntelligenceObservation | PeVersionIntelligenceObservation | PeLoadConfigurationIntelligenceObservation | PeSignedEnvelopeIntelligenceObservation | PeSimilarityIntelligenceObservation | PeChecksumIntelligenceObservation | null;
  outcome: string | null;
}
export interface HistoricalStructuralResult {
  schemaVersion: 1;
  profile: { id: 'cab-structural-v1' | 'cab-structural-v2' | 'cab-structural-v3' | 'cab-structural-v4' | 'cab-structural-v5' | 'cab-structural-v6' | 'cab-structural-v7' | 'cab-structural-v8'; version: 1; configurationSha256: string };
  extractionKey: string;
  input: { descriptor: HistoricalPackageDescriptor; actualSha256: string; size: number; checks: { rawSha256: 'verified'; rawSize: 'verified' } };
  envelope: { format: 'CAB'; bodyBytes: number; unresolvedTrailerBytes: number };
  inventory: { files: number; folders: number; declaredExpandedBytes: number; eligibleMembers: number; unsupportedMembers: number; malformedMembers: number; uniqueContent: number; coverage: 'partial' };
  members: HistoricalStructuralMember[];
  metrics: { validation: PhaseMetrics; inventory: PhaseMetrics; extraction: PhaseMetrics; structure: PhaseMetrics };
  limitations: string[];
}
function invalid(): never { throw new WinbinError('INVALID_INPUT', 'Invalid bounded historical package descriptor or selected filename.'); }
function integrity(message: string): never { throw new WinbinError('INTEGRITY_FAILURE', message); }
/** Source locators are retained declarations, not an authorization to fetch or proof of upstream authenticity. */
export function validateHistoricalPackageDescriptor(value: unknown, options: HistoricalPackageDescriptorValidationOptions = {}): HistoricalPackageDescriptor {
  const keys = ['schemaVersion', 'packageId', 'updateId', 'revision', 'sourceUrl', 'sha256', 'size'];
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))) return invalid();
  const input = value as Record<string, unknown>;
  const { schemaVersion, packageId, updateId, revision, sourceUrl, sha256, size } = input;
  if (schemaVersion !== 1) throw new WinbinError('INCOMPATIBLE_SCHEMA', 'Unsupported historical package descriptor schema.');
  if ([packageId, updateId, revision].some(id => id !== null && (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(id))) ||
      typeof sourceUrl !== 'string' || sourceUrl.length > 2048 || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256) ||
      typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1) return invalid();
  if (updateId !== null && !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(updateId as string)) return invalid();
  if (size > MAX_PACKAGE) throw new WinbinError('RESOURCE_LIMIT', 'Historical package exceeds 64 MiB.');
  let url: URL;
  if (options.allowNestedContainer && /^https:\/\/catalog\.sf\.dl\.delivery\.mp\.microsoft\.com\/filestreamingservice\/files\/[a-f0-9-]+\/public\/[A-Za-z0-9_.-]+\.(?:msu|wim)$/i.test(sourceUrl)) url = new URL(sourceUrl);
  else url = providerUrl(sourceUrl);
  if (url.hostname !== 'catalog.sf.dl.delivery.mp.microsoft.com' || url.href !== sourceUrl) return invalid();
  return { schemaVersion: 1, packageId: packageId as string | null, updateId: updateId as string | null,
    revision: revision as string | null, sourceUrl, sha256, size };
}
function measured<T>(work: () => T): { value: T; metrics: PhaseMetrics } {
  const wall = performance.now(), cpu = process.cpuUsage();
  const value = work(), used = process.cpuUsage(cpu);
  return { value, metrics: { wallMs: performance.now() - wall, cpuUserMicros: used.user, cpuSystemMicros: used.system } };
}
/** Pure, bounded selected-member processing. No I/O, execution, reconstruction or whole-package PE coverage is provided. */
export function inspectHistoricalPackage(bytes: Buffer, descriptor: HistoricalPackageDescriptor, filename: string, options: HistoricalPackageDescriptorValidationOptions = {}): HistoricalPackageResult {
  const validation = measured(() => {
    if (!Buffer.isBuffer(bytes)) return invalid();
    if (bytes.length > MAX_PACKAGE) throw new WinbinError('RESOURCE_LIMIT', 'Historical package exceeds 64 MiB.');
    const checked = validateHistoricalPackageDescriptor(descriptor, options);
    if (typeof filename !== 'string' || !/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(filename)) return invalid();
    if (bytes.length !== checked.size) return integrity('Historical raw package size differs from its expected size.');
    const actualSha256 = hash(bytes);
    if (actualSha256 !== checked.sha256) return integrity('Historical raw package SHA-256 differs from its expected digest.');
    if (bytes.length < 36 || bytes.toString('ascii', 0, 4) !== 'MSCF') return integrity('Historical package has no bounded CAB header.');
    const bodyBytes = bytes.readUInt32LE(8);
    if (bodyBytes < 36 || bodyBytes > bytes.length) return integrity('Historical CAB declaration exceeds its raw package envelope.');
    return { checked, actualSha256, bodyBytes };
  });
  const { checked, actualSha256, bodyBytes } = validation.value;
  const body = bytes.subarray(0, bodyBytes), inventory = measured(() => inspectCab(body));
  const matches = inventory.value.files.filter(file => file.name.split(/[\\/]/).at(-1)!.toLowerCase() === filename.toLowerCase());
  if (!matches.length) throw new WinbinError('NO_MATCH', 'Selected historical member is absent from the validated inventory.');
  if (matches.length !== 1) throw new WinbinError('AMBIGUOUS', 'Selected historical basename identifies multiple inventory members.');
  const entry = matches[0]!, extraction = measured(() => { const bytes = extractCabFile(body, entry.name); return { bytes, rawSha256: hash(bytes) }; });
  const { bytes: selectedBytes, rawSha256 } = extraction.value;
  const pe = measured((): PeObservation | null => {
    if (selectedBytes.length < 2 || selectedBytes.toString('ascii', 0, 2) !== 'MZ') return null;
    try { return inspectPe(selectedBytes); }
    catch (error) { if (error instanceof WinbinError && error.code === 'UNSUPPORTED') return null; throw error; }
  });
  const selectedFilename = filename.toLowerCase(), configurationSha256 = hash(Buffer.from(JSON.stringify({ profile: PROFILE, selectedFilename })));
  return { schemaVersion: 1, profile: { id: PROFILE, version: 1, selectedFilename, configurationSha256 },
    // Candidate grouping only: durable reuse must additionally bind the actual implementation/dependency identity.
    extractionKey: hash(Buffer.from(JSON.stringify({ profile: PROFILE, inputSha256: actualSha256, configurationSha256 }))),
    input: { descriptor: checked, actualSha256, size: bytes.length, checks: { rawSha256: 'verified', rawSize: 'verified' } },
    envelope: { format: 'CAB', bodyBytes, unresolvedTrailerBytes: bytes.length - bodyBytes },
    inventory: { files: inventory.value.files.length, folders: inventory.value.folders, declaredExpandedBytes: inventory.value.expandedBytes,
      unselectedFiles: inventory.value.files.length - 1, classification: 'inventory-only' },
    selected: { filename: entry.name.split(/[\\/]/).at(-1)!, inventoryName: entry.name, rawSha256, rawBytes: selectedBytes.length,
      status: pe.value ? 'observed-pe' : 'unsupported-format', pe: pe.value, classification: 'observed' },
    metrics: { validation: validation.metrics, inventory: inventory.metrics, extraction: extraction.metrics, pe: pe.metrics },
    limitations: ['expected_digest_comparison_is_not_source_authentication', 'signatures_not_checked',
      ...(bytes.length > bodyBytes ? ['trailer_unparsed'] : []), 'unselected_members_not_parsed', 'manifest_semantics_deferred',
      'debug_version_signature_and_intelligence_domains_deferred', 'future_extractors_may_require_reacquisition',
      'extraction_key_requires_matching_implementation_identity_for_reuse', 'metrics_are_attempt_observations_not_content_identity'] };
}

/** Enumerate eligible package members and capture only bounded PE section structure. Existing v1 remains unchanged. */
export function inspectHistoricalPackageMembers(bytes: Buffer, descriptor: HistoricalPackageDescriptor, intelligence: boolean | 'debug' | 'version' | 'load-configuration' | 'signed-envelope' | 'similarity' | 'checksum' = false, options: HistoricalPackageDescriptorValidationOptions = {}): HistoricalStructuralResult {
  const validation = measured(() => {
    if (!Buffer.isBuffer(bytes)) return invalid();
    if (bytes.length > MAX_PACKAGE) throw new WinbinError('RESOURCE_LIMIT', 'Historical package exceeds 64 MiB.');
    const checked = validateHistoricalPackageDescriptor(descriptor, options);
    if (bytes.length !== checked.size) return integrity('Historical raw package size differs from its expected size.');
    const actualSha256 = hash(bytes);
    if (actualSha256 !== checked.sha256) return integrity('Historical raw package SHA-256 differs from its expected digest.');
    if (bytes.length < 36 || bytes.toString('ascii', 0, 4) !== 'MSCF') return integrity('Historical package has no bounded CAB header.');
    const bodyBytes = bytes.readUInt32LE(8);
    if (bodyBytes < 36 || bodyBytes > bytes.length) return integrity('Historical CAB declaration exceeds its raw package envelope.');
    return { checked, actualSha256, bodyBytes };
  });
  const { checked, actualSha256, bodyBytes } = validation.value;
  const body = bytes.subarray(0, bodyBytes), inventory = measured(() => inspectCab(body));
  const eligible = inventory.value.files.filter(file => ELIGIBLE_EXTENSIONS.has(file.name.slice(file.name.lastIndexOf('.')).toLowerCase()));
  const selectedBytes = eligible.reduce((total, file) => total + file.size, 0);
  if (selectedBytes > MAX_STRUCTURAL_BYTES) throw new WinbinError('RESOURCE_LIMIT', 'Eligible historical members exceed 32 MiB structural budget.');
  const extraction = eligible.length === 0 ? measured(() => new Map<string, Buffer>()) : measured(() => extractCabFiles(body, eligible.map(file => file.name)));
  const seen = new Map<string, string>();
  const structureStarted = performance.now(), structureCpu = process.cpuUsage();
  const members: HistoricalStructuralMember[] = eligible.map(file => {
    const member = extraction.value.get(file.name)!;
    const rawSha256 = hash(member), duplicateOf = seen.get(rawSha256) ?? null;
    if (!duplicateOf) seen.set(rawSha256, file.name);
    if (member.length < 2 || member.toString('ascii', 0, 2) !== 'MZ') return { filename: file.name.split(/[\\/]/).at(-1)!, inventoryName: file.name,
      folder: file.folder, declaredBytes: file.size, rawSha256, rawBytes: member.length, status: 'unsupported-format', duplicateOf, pe: null, outcome: 'not-a-PE-image' };
    try {
      return { filename: file.name.split(/[\\/]/).at(-1)!, inventoryName: file.name, folder: file.folder, declaredBytes: file.size,
        rawSha256, rawBytes: member.length, status: 'observed-pe', duplicateOf,
        pe: intelligence === 'checksum' ? inspectPeChecksumIntelligence(member) : intelligence === 'similarity' ? inspectPeSimilarityIntelligence(member) : intelligence === 'signed-envelope' ? inspectPeSignedEnvelopeIntelligence(member) : intelligence === 'load-configuration' ? inspectPeLoadConfigurationIntelligence(member) : intelligence === 'version' ? inspectPeVersionIntelligence(member) : intelligence === 'debug' ? inspectPeDebugIntelligence(member) : intelligence ? inspectPeIntelligence(member) : inspectPeStructure(member), outcome: null };
    } catch (error) {
      if (error instanceof WinbinError && error.code === 'UNSUPPORTED') return { filename: file.name.split(/[\\/]/).at(-1)!, inventoryName: file.name,
        folder: file.folder, declaredBytes: file.size, rawSha256, rawBytes: member.length, status: 'unsupported-format', duplicateOf, pe: null, outcome: error.code };
      if (error instanceof WinbinError && ['INTEGRITY_FAILURE', 'RESOURCE_LIMIT'].includes(error.code)) return { filename: file.name.split(/[\\/]/).at(-1)!,
        inventoryName: file.name, folder: file.folder, declaredBytes: file.size, rawSha256, rawBytes: member.length, status: 'malformed', duplicateOf,
        pe: null, outcome: error.code };
      throw error;
    }
  });
  const structureUsage = process.cpuUsage(structureCpu);
  const profile = intelligence === 'checksum' ? 'cab-structural-v8' as const : intelligence === 'similarity' ? 'cab-structural-v7' as const : intelligence === 'signed-envelope' ? 'cab-structural-v6' as const : intelligence === 'load-configuration' ? 'cab-structural-v5' as const : intelligence === 'version' ? 'cab-structural-v4' as const : intelligence === 'debug' ? 'cab-structural-v3' as const : intelligence ? 'cab-structural-v2' as const : STRUCTURAL_PROFILE;
  const configurationSha256 = hash(Buffer.from(JSON.stringify({ profile, eligibleExtensions: [...ELIGIBLE_EXTENSIONS].sort(), maxBytes: MAX_STRUCTURAL_BYTES })));
  return { schemaVersion: 1, profile: { id: profile, version: 1, configurationSha256 },
    extractionKey: hash(Buffer.from(JSON.stringify({ profile, inputSha256: actualSha256, configurationSha256 }))),
    input: { descriptor: checked, actualSha256, size: bytes.length, checks: { rawSha256: 'verified', rawSize: 'verified' } },
    envelope: { format: 'CAB', bodyBytes, unresolvedTrailerBytes: bytes.length - bodyBytes },
    inventory: { files: inventory.value.files.length, folders: inventory.value.folders, declaredExpandedBytes: inventory.value.expandedBytes,
      eligibleMembers: members.length, unsupportedMembers: members.filter(member => member.status === 'unsupported-format').length,
      malformedMembers: members.filter(member => member.status === 'malformed').length, uniqueContent: new Set(members.map(member => member.rawSha256)).size, coverage: 'partial' },
    members, metrics: { validation: validation.metrics, inventory: inventory.metrics, extraction: extraction.metrics,
      structure: { wallMs: performance.now() - structureStarted, cpuUserMicros: structureUsage.user, cpuSystemMicros: structureUsage.system } },
    limitations: ['eligible_extension_filter_is_not_a_complete_file_semantics_classifier', ...(intelligence === 'checksum' ? ['sections_static_import_export_debug_version_load_configuration_certificate_executable_block_sketch_and_checksum_profile', 'checksum_is_weak_consistency_not_authenticity', 'instrumentation_deferred'] : intelligence === 'similarity' ? ['sections_static_import_export_debug_version_load_configuration_certificate_and_executable_block_sketch_profile', 'instrumentation_and_similarity_scoring_deferred'] : intelligence === 'load-configuration' ? ['sections_static_import_export_debug_version_and_bounded_load_configuration_profile', 'signing_and_instrumentation_deferred'] : intelligence === 'version' ? ['sections_static_import_export_debug_and_version_profile', 'load_configuration_signing_instrumentation_deferred'] : intelligence === 'debug' ? ['sections_static_import_export_and_debug_profile', 'version_load_configuration_deferred'] : intelligence ? ['sections_and_static_import_export_profile', 'debug_version_load_configuration_deferred'] : ['sections_only_profile', 'imports_exports_debug_version_load_configuration_deferred']),
      'signing_and_authenticity_not_checked', ...(bytes.length > bodyBytes ? ['trailer_unparsed'] : []), 'content_duplicates_retain_distinct_membership',
      'metrics_are_attempt_observations_not_content_identity'] };
}
