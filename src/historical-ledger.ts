import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { historicalCatalogAssociation, historicalCatalogAssociationId } from './historical-catalog-association.js';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { WinbinError } from './errors.js';
import { assertHistoricalDrivePath } from './retained-evidence-file.js';
import { z } from 'zod';
import { historicalAssemblyManifestResult } from './historical-assembly-manifest.js';
import { admitHistoricalStructuralResult } from './historical-structural.js';
import { validateHistoricalPackageManifest } from './historical-manifest.js';
import type { HistoricalContainerProvenance, HistoricalPackageManifestV2 } from './historical-manifest.js';
import type { HistoricalContainerClosure, HistoricalContainerClosureMember, HistoricalContainerMemberDisposition } from './historical-container.js';
import type { HistoricalPackageDescriptor, HistoricalStructuralResult } from './historical-package.js';

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const attemptBudget = z.number().int().min(0).max(2 * 1024 ** 3);
const containerName = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}\.cab$/i;
function validateContainer(value: HistoricalContainerProvenance | null): void {
  if (!value) return;
  sha.parse(value.outerSha256); sha.parse(value.outerEvidenceSha256); sha.parse(value.memberSha256);
  if (!Number.isSafeInteger(value.outerSize) || value.outerSize < 1 || value.outerSize > 2 * 1024 * 1024 * 1024 ||
      !Number.isSafeInteger(value.memberBytes) || value.memberBytes < 1 || !containerName.test(value.memberName)) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Nested container provenance is outside its bounds.');
  }
  let url: URL;
  try { url = new URL(value.outerSourceUrl); } catch { throw new WinbinError('INTEGRITY_FAILURE', 'Nested container source URL is invalid.'); }
  if (url.protocol !== 'https:' || url.hostname !== 'catalog.sf.dl.delivery.mp.microsoft.com' || url.port || url.username || url.password || url.search || url.hash ||
      !/^\/filestreamingservice\/files\/[a-f0-9-]+\/public\/[A-Za-z0-9_.-]+\.(?:msu|wim)$/i.test(url.pathname) || url.href !== value.outerSourceUrl) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Nested container source URL is not an approved Microsoft locator.');
  }
}
const text = z.string().min(1).max(512);
const observation = z.object({
  packageSha256: sha, packageSize: z.number().int().positive().max(64 * 1024 * 1024),
  upstreamPackageId: text.nullable(), updateId: z.string().uuid().nullable(), upstreamRevision: text.nullable(),
  sourceUrl: z.url().max(2048), sourceEvidenceSha256: sha,
  product: text, branch: text, architecture: text, build: text.nullable(), kb: text.nullable(),
  filename: text, artifactSha256: sha, artifactSize: z.number().int().positive().max(32 * 1024 * 1024),
  machine: z.number().int().min(0).max(65535), timestamp: z.number().int().min(0).max(0xffffffff),
  sizeOfImage: z.number().int().positive().max(0xffffffff), format: z.enum(['PE32', 'PE32+']),
  extractorSha256: sha, configurationSha256: sha,
}).strict();
export type HistoricalObservation = z.infer<typeof observation>;
export interface HistoricalStructuralContext {
  packageSha256: string; packageSize: number; upstreamPackageId: string | null; updateId: string | null; upstreamRevision: string | null;
  sourceUrl: string; sourceEvidenceSha256: string; product: string; branch: string; architecture: string; build: string | null; kb: string | null;
  container?: HistoricalContainerProvenance | null;
  extractorSha256: string; configurationSha256: string;
}
export interface HistoricalComparisonQuery {
  filename: string; product: string; architecture: string; branch: string | null; limit?: number;
}
export interface HistoricalComparisonObservation {
  observationId: string; packageId: string; packageSha256: string; packageSize: number;
  upstreamPackageId: string | null; updateId: string | null; upstreamRevision: string | null;
  sourceUrl: string; sourceEvidenceSha256: string; artifactSha256: string; artifactSize: number;
  product: string; branch: string; architecture: string; build: string | null; kb: string | null;
}
export interface HistoricalComparisonPair {
  left: HistoricalComparisonObservation; right: HistoricalComparisonObservation;
  content: 'same' | 'different'; relationship: 'unresolved';
}
export interface HistoricalComparisonDebugIdentity {
  observationId: string; guid: string; age: number; evidenceSha256: string;
}
export const maxComparisonDebugIdentities = 64;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const uuid = z.string().uuid();
const comparisonQuery = z.object({ filename: text, product: text, architecture: text, branch: text.nullable(), limit: z.number().int().min(1).max(16).optional() }).strict();
export const historicalLedgerMaxBytes = 16 * 1024 * 1024;
const packageKey = (value: HistoricalObservation) => hash([value.packageSha256, value.upstreamPackageId, value.updateId, value.upstreamRevision, value.sourceUrl, value.sourceEvidenceSha256]);
const observationKey = (value: HistoricalObservation) => hash([packageKey(value), value.artifactSha256, value.filename, value.product, value.branch, value.architecture, value.build, value.kb]);
type StructuralPackageIdentity = Pick<HistoricalStructuralContext, 'packageSha256' | 'upstreamPackageId' | 'updateId' |
  'upstreamRevision' | 'sourceUrl' | 'sourceEvidenceSha256'>;
export function historicalStructuralPackageId(value: StructuralPackageIdentity, container: HistoricalContainerProvenance | null): string {
  return hash([value.packageSha256, value.upstreamPackageId, value.updateId, value.upstreamRevision, value.sourceUrl, value.sourceEvidenceSha256, container]);
}
export function retainedServicingStackReason(kb: string): string {
  return `Source declaration for ${kb} corroborated by the exact retained servicing-stack container member.`;
}

/** Private local construction database, never a consumer shard. One transactional writer, bounded B0 profile.
 * Caller holds an exclusive managed-root lock and validates all ancestor paths before opening. */
export interface HistoricalLedgerOptions { readOnly?: boolean; recoverJournalOnly?: boolean }
export interface HistoricalContainerClosureProfile {
  adapterId: string;
  profileVersion: string;
  parserResult: string;
  reuseState: 'fresh' | 'reused' | 'replayed';
  reacquisitionRequired: boolean;
}
export function validateHistoricalContainerProfileIdentity(
  profile: Pick<HistoricalContainerClosureProfile, 'adapterId' | 'profileVersion' | 'parserResult'>,
): void {
  for (const value of [profile.adapterId, profile.profileVersion, profile.parserResult]) {
    if (!text.safeParse(value).success) throw new WinbinError('INVALID_INPUT', 'Historical container profile identity is outside its bounds.');
  }
}
export interface HistoricalContainerMemberRow extends HistoricalContainerClosureMember {
  packageId: string;
  closureId: string;
  adapterId: string;
  profileVersion: string;
  parserResult: string;
  reuseState: 'fresh' | 'reused' | 'replayed';
  reacquisitionRequired: boolean;
}
export interface HistoricalContainerClosureRow {
  closureId: string;
  packageId: string;
  outerSha256: string;
  outerSize: number;
  outerEvidenceSha256: string;
  memberCount: number;
  extractedMembers: number;
  deferredMembers: number;
  unsupportedMembers: number;
  rejectedMembers: number;
  extractedBytes: number;
  declaredBytes: number;
  completeness: 'complete' | 'incomplete';
  adapterId: string;
  profileVersion: string;
  parserResult: string;
  reuseState: 'fresh' | 'reused' | 'replayed';
}
export type HistoricalDependencyEdgeType = 'metadata' | 'reconstruction' | 'installation';
export type HistoricalDependencyStatus = 'declared' | 'corroborated' | 'blocked' | 'unresolved';
export interface HistoricalDependencyEdge {
  type: HistoricalDependencyEdgeType;
  status: HistoricalDependencyStatus;
  targetPackageSha256: string | null;
  targetSourceEvidenceSha256: string | null;
  architecture: string | null;
  build: string | null;
  language: string | null;
  branch: string | null;
  reason: string;
  evidenceSha256: string;
}
export interface HistoricalDependencyRow extends HistoricalDependencyEdge {
  id: string;
  fromPackageId: string;
  toPackageId: string | null;
}
type HistoricalDependencyMatch = Pick<HistoricalDependencyRow,
  'fromPackageId' | 'toPackageId' | 'type' | 'status' | 'targetPackageSha256' |
  'targetSourceEvidenceSha256' | 'architecture' | 'build' | 'language' | 'branch' | 'reason'>;

export interface HistoricalSearchRow {
  observationId: string; packageSha256: string; packageSize: number; upstreamPackageId: string | null; updateId: string | null;
  upstreamRevision: string | null; sourceUrl: string; sourceEvidenceSha256: string; artifactSha256: string; artifactSize: number;
  filename: string; product: string; branch: string; architecture: string; build: string | null; kb: string | null;
  machine: number; timestamp: number; sizeOfImage: number; format: 'PE32' | 'PE32+';
}
const reconstructionEndpoint = z.object({
  closureId: sha,
  outerSha256: sha,
  version: z.string().regex(/^(?:\d{1,6}\.){3}\d{1,6}$/),
  bytes: z.number().int().positive().max(8 * 1024 * 1024),
  digest: sha,
  expectedDigest: sha,
  manifestReceiptSha256: sha,
}).strict();
export const historicalReconstructionPairSchema = z.object({
  profile: z.literal('pa31-reverse-forward-v1'),
  component: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/),
  filename: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}\.dll$/i),
  architecture: z.literal('amd64'),
  language: z.string().regex(/^[A-Za-z0-9-]{1,35}$/),
  publicKeyToken: z.string().regex(/^[a-f0-9]{16}$/),
  baseline: reconstructionEndpoint,
  descendant: reconstructionEndpoint,
  reconstructionReceiptSha256: sha,
  configurationSha256: sha,
  implementationSha256: sha,
}).strict().superRefine(({ baseline, descendant, reconstructionReceiptSha256 }, context) => {
  if (baseline.digest !== baseline.expectedDigest || descendant.digest !== descendant.expectedDigest ||
      baseline.closureId === descendant.closureId || baseline.outerSha256 === descendant.outerSha256 ||
      baseline.version === descendant.version || baseline.manifestReceiptSha256 === descendant.manifestReceiptSha256 ||
      [baseline.manifestReceiptSha256, descendant.manifestReceiptSha256].includes(reconstructionReceiptSha256)) {
    context.addIssue({ code: 'custom', message: 'Reconstruction requires distinct component versions and matching independent digests.' });
  }
});
export type HistoricalReconstructionPair = z.infer<typeof historicalReconstructionPairSchema>;

export function historicalReconstructionPairId({ profile, component, filename, architecture, language, publicKeyToken,
  baseline, descendant }: HistoricalReconstructionPair): string {
  return hash([profile, component, filename, architecture, language, publicKeyToken,
    baseline.closureId, baseline.version, descendant.closureId, descendant.version]);
}

export class HistoricalLedger {
  private readonly db: DatabaseSync;
  constructor(path: string, options: HistoricalLedgerOptions = {}) {
    if (Object.keys(options).some(key => !['readOnly', 'recoverJournalOnly'].includes(key)) ||
        (options.readOnly !== undefined && typeof options.readOnly !== 'boolean') ||
        (options.recoverJournalOnly !== undefined && typeof options.recoverJournalOnly !== 'boolean') ||
        (options.readOnly && options.recoverJournalOnly)) throw new WinbinError('INVALID_INPUT', 'Invalid historical ledger options.');
    const readOnly = options.readOnly ?? false;
    const recoverJournalOnly = options.recoverJournalOnly ?? false;
    assertHistoricalDrivePath(path);
    const file = lstatSync(path, { throwIfNoEntry: false });
    if (file) {
      if (!file.isFile() || file.isSymbolicLink() || file.nlink !== 1 || file.size > historicalLedgerMaxBytes) throw new WinbinError('INTEGRITY_FAILURE', 'Unsafe historical construction database.');
      const descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const opened = fstatSync(descriptor);
        if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== file.dev || opened.ino !== file.ino || opened.size > historicalLedgerMaxBytes) {
          throw new WinbinError('INTEGRITY_FAILURE', 'Unsafe historical construction database.');
        }
        // SQLite header offsets 18 and 19 are both 1 for rollback modes and 2 for WAL.
        const header = Buffer.alloc(20);
        if (readSync(descriptor, header, 0, header.length, 0) !== header.length ||
            header.toString('latin1', 0, 16) !== 'SQLite format 3\0' || header[18] !== 1 || header[19] !== 1) {
          throw new WinbinError('INCOMPATIBLE_SCHEMA', 'Historical construction database requires a SQLite rollback-journal header.');
        }
      } finally { closeSync(descriptor); }
    }
    // No extensions, trusted schema, network share or untrusted published SQLite is admitted here.
    if (readOnly && !file) throw new WinbinError('INCOMPATIBLE_SCHEMA', 'Read-only historical ledger is absent.');
    if (recoverJournalOnly && !file) throw new WinbinError('INCOMPATIBLE_SCHEMA', 'Historical ledger for journal recovery is absent.');
    this.db = new DatabaseSync(path, { allowExtension: false, readOnly });
    try {
      const connection = 'PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=0;';
      this.db.exec(connection + (readOnly ? ' PRAGMA query_only=ON;' : recoverJournalOnly ? ' PRAGMA synchronous=FULL;'
        : ' PRAGMA max_page_count=4096; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;'));
      if (file) {
        const version = this.db.prepare('PRAGMA user_version').get()?.user_version;
        if (![1, 2, 3, 4, 5, 6, 7, 8].includes(Number(version)) || this.db.prepare('PRAGMA application_id').get()?.application_id !== 1463961649 ||
            this.db.prepare('PRAGMA page_size').get()?.page_size !== 4096 || this.db.prepare('PRAGMA quick_check(1)').get()?.quick_check !== 'ok') throw new WinbinError('INCOMPATIBLE_SCHEMA', 'Historical construction schema is incompatible.');
        if (!readOnly && !recoverJournalOnly && version !== 8) {
          if (Number(version) < 5) {
            this.migrateStructuralSchema(); this.migrateNestedSchema(); this.migrateContainerClosureSchema(); this.migrateDependencySchema();
          }
          if (Number(version) < 6) this.migrateReconstructionSchema();
          if (Number(version) < 7) this.migrateAssemblyManifestSchema();
          this.migrateCatalogAssociationSchema();
        }
        // The initial database reads allow hot-journal recovery before subsequent statements are restricted.
        if (recoverJournalOnly) this.db.exec('PRAGMA query_only=ON;');
      } else {
        this.db.exec(`BEGIN IMMEDIATE;
          CREATE TABLE packages(id TEXT PRIMARY KEY, sha256 TEXT NOT NULL, size INTEGER NOT NULL, upstream_id TEXT, update_id TEXT, revision TEXT, source_url TEXT NOT NULL, evidence_sha256 TEXT NOT NULL,
            container_sha256 TEXT, container_size INTEGER, container_source_url TEXT, container_evidence_sha256 TEXT, container_member TEXT) STRICT;
          CREATE TABLE artifacts(sha256 TEXT PRIMARY KEY, size INTEGER NOT NULL, machine INTEGER NOT NULL, timestamp INTEGER NOT NULL, size_of_image INTEGER NOT NULL, format TEXT NOT NULL) STRICT;
          CREATE TABLE observations(id TEXT PRIMARY KEY, package_id TEXT NOT NULL REFERENCES packages, artifact_sha256 TEXT NOT NULL REFERENCES artifacts, filename TEXT NOT NULL, product TEXT NOT NULL, branch TEXT NOT NULL, architecture TEXT NOT NULL, build TEXT, kb TEXT, association TEXT NOT NULL CHECK(association='package-membership')) STRICT;
          CREATE INDEX observation_lookup ON observations(filename, branch, architecture, id);
          CREATE TABLE extractions(id TEXT PRIMARY KEY, artifact_sha256 TEXT NOT NULL REFERENCES artifacts, extractor_sha256 TEXT NOT NULL, configuration_sha256 TEXT NOT NULL, status TEXT NOT NULL CHECK(status='observed'), deferred TEXT NOT NULL) STRICT;
          CREATE TABLE attempts(id TEXT PRIMARY KEY, input_sha256 TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('running','interrupted','complete')), memory_reserved INTEGER NOT NULL, transient_reserved INTEGER NOT NULL, observation_id TEXT REFERENCES observations) STRICT;
          PRAGMA application_id=1463961649; PRAGMA user_version=1; COMMIT;`);
        this.migrateStructuralSchema(); this.migrateNestedSchema(); this.migrateContainerClosureSchema(); this.migrateDependencySchema(); this.migrateReconstructionSchema(); this.migrateAssemblyManifestSchema();
        this.migrateCatalogAssociationSchema();
      }
    } catch (error) { this.db.close(); throw error; }
  }
  private migrateStructuralSchema(): void {
    this.db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS structural_members(id TEXT PRIMARY KEY, package_id TEXT NOT NULL REFERENCES packages, artifact_sha256 TEXT REFERENCES artifacts,
        filename TEXT NOT NULL, inventory_name TEXT NOT NULL, raw_sha256 TEXT NOT NULL, raw_bytes INTEGER NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('observed-pe','unsupported-format','malformed')), duplicate_of TEXT, outcome TEXT) STRICT;
      CREATE INDEX IF NOT EXISTS structural_member_lookup ON structural_members(filename, raw_sha256, id);
      CREATE TABLE IF NOT EXISTS structural_sections(member_id TEXT NOT NULL REFERENCES structural_members, ordinal INTEGER NOT NULL, name TEXT NOT NULL,
        virtual_size INTEGER NOT NULL, virtual_address INTEGER NOT NULL, raw_size INTEGER NOT NULL, raw_offset INTEGER NOT NULL,
        characteristics INTEGER NOT NULL, raw_sha256 TEXT NOT NULL, PRIMARY KEY(member_id, ordinal)) STRICT;
      CREATE TABLE IF NOT EXISTS structural_imports(member_id TEXT NOT NULL REFERENCES structural_members, ordinal INTEGER NOT NULL, library TEXT NOT NULL,
        name TEXT, hint INTEGER, ordinal_value INTEGER, PRIMARY KEY(member_id, ordinal)) STRICT;
      CREATE TABLE IF NOT EXISTS structural_delay_imports(member_id TEXT NOT NULL REFERENCES structural_members, ordinal INTEGER NOT NULL, library TEXT NOT NULL,
        name TEXT, hint INTEGER, ordinal_value INTEGER, PRIMARY KEY(member_id, ordinal)) STRICT;
      CREATE TABLE IF NOT EXISTS structural_exports(member_id TEXT NOT NULL REFERENCES structural_members, ordinal INTEGER NOT NULL, name TEXT,
        ordinal_value INTEGER NOT NULL, rva INTEGER NOT NULL, forwarder TEXT, PRIMARY KEY(member_id, ordinal)) STRICT;
      CREATE TABLE IF NOT EXISTS structural_debug(member_id TEXT NOT NULL REFERENCES structural_members, ordinal INTEGER NOT NULL, type INTEGER NOT NULL,
        timestamp INTEGER NOT NULL, major_version INTEGER NOT NULL, minor_version INTEGER NOT NULL, size_of_data INTEGER NOT NULL, data_sha256 TEXT NOT NULL,
        codeview_guid TEXT, codeview_age INTEGER, codeview_path_sha256 TEXT, codeview_path_bytes INTEGER, PRIMARY KEY(member_id, ordinal)) STRICT;
      CREATE TABLE IF NOT EXISTS structural_versions(member_id TEXT NOT NULL REFERENCES structural_members, ordinal INTEGER NOT NULL, resource_id INTEGER NOT NULL,
        data_sha256 TEXT NOT NULL, data_bytes INTEGER NOT NULL, file_major INTEGER NOT NULL, file_minor INTEGER NOT NULL, file_build INTEGER NOT NULL, file_revision INTEGER NOT NULL,
        product_major INTEGER NOT NULL, product_minor INTEGER NOT NULL, product_build INTEGER NOT NULL, product_revision INTEGER NOT NULL,
        file_flags_mask INTEGER NOT NULL, file_flags INTEGER NOT NULL, file_os INTEGER NOT NULL, file_type INTEGER NOT NULL, file_subtype INTEGER NOT NULL,
        PRIMARY KEY(member_id, ordinal)) STRICT;
      CREATE TABLE IF NOT EXISTS structural_load_configuration(member_id TEXT NOT NULL REFERENCES structural_members, ordinal INTEGER NOT NULL,
        size INTEGER NOT NULL, major_version INTEGER NOT NULL, minor_version INTEGER NOT NULL, guard_flags INTEGER,
        PRIMARY KEY(member_id, ordinal)) STRICT;
      CREATE TABLE IF NOT EXISTS structural_certificates(member_id TEXT NOT NULL REFERENCES structural_members, ordinal INTEGER NOT NULL,
        offset INTEGER NOT NULL, length INTEGER NOT NULL, revision INTEGER NOT NULL, certificate_type INTEGER NOT NULL,
        raw_sha256 TEXT NOT NULL, payload_sha256 TEXT NOT NULL, payload_bytes INTEGER NOT NULL, PRIMARY KEY(member_id, ordinal)) STRICT;
      CREATE TABLE IF NOT EXISTS structural_similarity(member_id TEXT PRIMARY KEY REFERENCES structural_members,
        algorithm TEXT NOT NULL, input TEXT NOT NULL, block_bytes INTEGER NOT NULL, max_hashes INTEGER NOT NULL,
        section_count INTEGER NOT NULL, block_count INTEGER NOT NULL, hashes TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS structural_checksums(member_id TEXT PRIMARY KEY REFERENCES structural_members,
        algorithm TEXT NOT NULL, checksum_offset INTEGER NOT NULL, declared INTEGER NOT NULL, computed INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('match','mismatch','not-provided'))) STRICT;
      CREATE TABLE IF NOT EXISTS structural_extractions(id TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES structural_members,
        extractor_sha256 TEXT NOT NULL, configuration_sha256 TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('complete','partial','absent','unsupported','resource-limited','failed','deferred')),
        output_sha256 TEXT NOT NULL, field_group TEXT NOT NULL, deferred TEXT NOT NULL) STRICT;
      PRAGMA user_version=2; COMMIT;`);
  }
  private migrateNestedSchema(): void {
    const columns = new Set((this.db.prepare('PRAGMA table_info(packages)').all() as Array<{ name: string }>).map(row => row.name));
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      if (!columns.has('container_sha256')) this.db.exec('ALTER TABLE packages ADD COLUMN container_sha256 TEXT');
      if (!columns.has('container_size')) this.db.exec('ALTER TABLE packages ADD COLUMN container_size INTEGER');
      if (!columns.has('container_source_url')) this.db.exec('ALTER TABLE packages ADD COLUMN container_source_url TEXT');
      if (!columns.has('container_evidence_sha256')) this.db.exec('ALTER TABLE packages ADD COLUMN container_evidence_sha256 TEXT');
      if (!columns.has('container_member')) this.db.exec('ALTER TABLE packages ADD COLUMN container_member TEXT');
      this.db.exec('PRAGMA user_version=3; COMMIT;');
    } catch (error) { this.db.exec('ROLLBACK;'); throw error; }
  }
  private migrateContainerClosureSchema(): void {
    this.db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS container_closures(
        id TEXT PRIMARY KEY, package_id TEXT NOT NULL UNIQUE REFERENCES packages,
        outer_sha256 TEXT NOT NULL, outer_size INTEGER NOT NULL, outer_evidence_sha256 TEXT NOT NULL,
        member_count INTEGER NOT NULL, extracted_members INTEGER NOT NULL, deferred_members INTEGER NOT NULL,
        unsupported_members INTEGER NOT NULL, rejected_members INTEGER NOT NULL, extracted_bytes INTEGER NOT NULL,
        declared_bytes INTEGER NOT NULL, completeness TEXT NOT NULL CHECK(completeness IN ('complete','incomplete')),
        adapter_id TEXT NOT NULL, profile_version TEXT NOT NULL, parser_result TEXT NOT NULL,
        reuse_state TEXT NOT NULL CHECK(reuse_state IN ('fresh','reused','replayed'))
      ) STRICT;
      CREATE TABLE IF NOT EXISTS container_members(
        closure_id TEXT NOT NULL REFERENCES container_closures, name TEXT NOT NULL,
        bytes INTEGER NOT NULL, disposition TEXT NOT NULL CHECK(disposition IN ('extracted','deferred','unsupported','rejected')),
        sha256 TEXT, reason TEXT, adapter_id TEXT NOT NULL, profile_version TEXT NOT NULL,
        parser_result TEXT NOT NULL, reuse_state TEXT NOT NULL CHECK(reuse_state IN ('fresh','reused','replayed')),
        reacquisition_required INTEGER NOT NULL CHECK(reacquisition_required IN (0,1)),
        PRIMARY KEY(closure_id,name)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS container_member_profiles(
        closure_id TEXT NOT NULL, name TEXT NOT NULL, profile_key TEXT NOT NULL,
        bytes INTEGER NOT NULL, disposition TEXT NOT NULL CHECK(disposition IN ('extracted','deferred','unsupported','rejected')),
        sha256 TEXT, reason TEXT, adapter_id TEXT NOT NULL, profile_version TEXT NOT NULL,
        parser_result TEXT NOT NULL, reuse_state TEXT NOT NULL CHECK(reuse_state IN ('fresh','reused','replayed')),
        reacquisition_required INTEGER NOT NULL CHECK(reacquisition_required IN (0,1)),
        PRIMARY KEY(closure_id,name,profile_key),
        FOREIGN KEY(closure_id,name) REFERENCES container_members(closure_id,name)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS container_closure_incomplete ON container_closures(completeness, id);
      CREATE INDEX IF NOT EXISTS container_member_profile_lookup ON container_member_profiles(adapter_id, profile_version, closure_id, name);
      PRAGMA user_version=4; COMMIT;`);
  }
  private migrateDependencySchema(): void {
    this.db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS historical_dependencies(
        id TEXT PRIMARY KEY, from_package_id TEXT NOT NULL REFERENCES packages, to_package_id TEXT REFERENCES packages,
        edge_type TEXT NOT NULL CHECK(edge_type IN ('metadata','reconstruction','installation')),
        status TEXT NOT NULL CHECK(status IN ('declared','corroborated','blocked','unresolved')),
        target_package_sha256 TEXT, target_source_evidence_sha256 TEXT, architecture TEXT, build TEXT, language TEXT, branch TEXT,
        reason TEXT NOT NULL, evidence_sha256 TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS historical_dependency_lookup ON historical_dependencies(from_package_id, edge_type, status, id);
      CREATE INDEX IF NOT EXISTS historical_dependency_target ON historical_dependencies(target_package_sha256, target_source_evidence_sha256, id);
      PRAGMA user_version=5; COMMIT;`);
  }
  private migrateReconstructionSchema(): void {
    this.db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE historical_reconstruction_pairs(
        id TEXT PRIMARY KEY, profile TEXT NOT NULL,
        component TEXT NOT NULL, filename TEXT NOT NULL, architecture TEXT NOT NULL, language TEXT NOT NULL, public_key_token TEXT NOT NULL,
        baseline_closure_id TEXT NOT NULL REFERENCES container_closures, baseline_version TEXT NOT NULL,
        baseline_bytes INTEGER NOT NULL, baseline_sha256 TEXT NOT NULL, baseline_manifest_sha256 TEXT NOT NULL,
        descendant_closure_id TEXT NOT NULL REFERENCES container_closures, descendant_version TEXT NOT NULL,
        descendant_bytes INTEGER NOT NULL, descendant_sha256 TEXT NOT NULL, descendant_manifest_sha256 TEXT NOT NULL,
        reconstruction_receipt_sha256 TEXT NOT NULL, configuration_sha256 TEXT NOT NULL, implementation_sha256 TEXT NOT NULL,
        CHECK (baseline_closure_id <> descendant_closure_id)
      ) STRICT;
      PRAGMA user_version=6; COMMIT;`);
  }
  private migrateAssemblyManifestSchema(): void {
    this.db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE historical_assembly_manifest_work (
        id TEXT PRIMARY KEY, member_sha256 TEXT NOT NULL, member_bytes INTEGER NOT NULL,
        extractor_sha256 TEXT NOT NULL, configuration_sha256 TEXT NOT NULL,
        namespace TEXT NOT NULL, element_count INTEGER NOT NULL, maximum_depth INTEGER NOT NULL,
        identity_declarations INTEGER NOT NULL, provider_elements INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE historical_assembly_manifest_members (
        package_id TEXT NOT NULL REFERENCES packages, member_name TEXT NOT NULL,
        work_id TEXT NOT NULL REFERENCES historical_assembly_manifest_work,
        PRIMARY KEY(package_id, member_name, work_id)
      ) STRICT;
      PRAGMA user_version=7; COMMIT;`);
  }

  private migrateCatalogAssociationSchema(): void {
    this.db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE historical_catalog_associations (
        id TEXT PRIMARY KEY, pair_id TEXT NOT NULL REFERENCES historical_reconstruction_pairs,
        evidence_json TEXT NOT NULL CHECK(length(evidence_json) <= 4096)
      ) STRICT;
      PRAGMA user_version=8; COMMIT;`);
  }
  close(): void { this.db.close(); }

  /** Check the exact committed projection and package membership without opening a writer. */
  hasAssemblyManifest(input: unknown): boolean {
    return this.readAssemblyManifest(input) !== null;
  }

  /** Return the admission receipt when the exact projection and membership are already committed. */
  readAssemblyManifest(input: unknown) {
    const value = historicalAssemblyManifestResult.parse(input);
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) < 7) return null;
    const { memberSha256, memberBytes, extractorSha256, configurationSha256, projection } = value;
    const row = this.db.prepare(`
      SELECT m.package_id AS packageId, w.id AS workId, EXISTS(
        SELECT 1 FROM historical_assembly_manifest_members other
        JOIN historical_assembly_manifest_work candidate ON candidate.id=other.work_id
        WHERE other.package_id=m.package_id AND other.member_name=m.member_name
          AND (candidate.member_sha256<>w.member_sha256 OR candidate.member_bytes<>w.member_bytes)
      ) AS conflictingMember
      FROM historical_assembly_manifest_members m JOIN historical_assembly_manifest_work w ON w.id=m.work_id
      WHERE m.package_id=(SELECT min(id) FROM packages WHERE sha256=? AND evidence_sha256=? AND size=? HAVING count(*)=1)
        AND m.member_name=? AND w.id=? AND w.member_sha256=? AND w.member_bytes=?
        AND w.extractor_sha256=? AND w.configuration_sha256=? AND w.namespace=? AND w.element_count=?
        AND w.maximum_depth=? AND w.identity_declarations=? AND w.provider_elements=?`)
      .get(value.packageSha256, value.sourceEvidenceSha256, value.packageBytes, value.memberName,
        hash(['assembly-manifest-v1', memberSha256, extractorSha256, configurationSha256]), memberSha256, memberBytes,
        extractorSha256, configurationSha256, projection.namespace, projection.elementCount,
        projection.maximumDepth, projection.identityDeclarations, projection.providerElements) as
      { packageId: string; workId: string; conflictingMember: number } | undefined;
    if (row?.conflictingMember === 1) throw new WinbinError('INTEGRITY_FAILURE', 'Assembly manifest package member identity changed.');
    return row ? { packageId: row.packageId, workId: row.workId, reusedProjection: true } : null;
  }

  /** Validate the source membership and retained projection before starting a writer. */
  checkAssemblyManifestAdmission(input: unknown): void {
    this.prepareAssemblyManifestAdmission(input);
  }

  /** Store a validated projection with its exact source membership, independently of the PE corpus. */
  commitAssemblyManifest(input: unknown) {
    return this.transaction(() => {
      const { packageId, workId, memberName, record, existing } = this.prepareAssemblyManifestAdmission(input);
      if (!existing) this.db.prepare('INSERT INTO historical_assembly_manifest_work VALUES(?,?,?,?,?,?,?,?,?,?)').run(...record);
      const membership = this.db.prepare('SELECT 1 FROM historical_assembly_manifest_members WHERE package_id=? AND member_name=? AND work_id=?')
        .get(packageId, memberName, workId);
      if (!membership) this.db.prepare('INSERT INTO historical_assembly_manifest_members VALUES(?,?,?)').run(packageId, memberName, workId);
      return { packageId, workId, reusedProjection: Boolean(existing) };
    });
  }

  private prepareAssemblyManifestAdmission(input: unknown) {
    const value = historicalAssemblyManifestResult.parse(input);
    const { memberName, memberSha256, memberBytes, extractorSha256, configurationSha256, projection } = value;
    const workId = hash(['assembly-manifest-v1', memberSha256, extractorSha256, configurationSha256]);
    const record = [workId, memberSha256, memberBytes, extractorSha256, configurationSha256, projection.namespace,
      projection.elementCount, projection.maximumDepth, projection.identityDeclarations, projection.providerElements] as const;
    const packages = this.db.prepare('SELECT id FROM packages WHERE sha256=? AND evidence_sha256=? AND size=? LIMIT 2')
      .all(value.packageSha256, value.sourceEvidenceSha256, value.packageBytes);
    if (packages.length !== 1) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Assembly manifest has no unique exact admitted package.');
    const packageId = String(packages[0]!.id);
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) < 7) {
      return { packageId, workId, memberName, record, existing: undefined };
    }
    const conflict = this.db.prepare(`
      SELECT 1 FROM historical_assembly_manifest_members m JOIN historical_assembly_manifest_work w ON w.id=m.work_id
      WHERE m.package_id=? AND m.member_name=? AND (w.member_sha256<>? OR w.member_bytes<>?) LIMIT 1`)
      .get(packageId, memberName, memberSha256, memberBytes);
    if (conflict) throw new WinbinError('INTEGRITY_FAILURE', 'Assembly manifest package member identity changed.');
    const existing = this.db.prepare('SELECT * FROM historical_assembly_manifest_work WHERE id=?').get(workId);
    if (existing && JSON.stringify(Object.values(existing)) !== JSON.stringify(record)) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Assembly manifest projection conflicts with existing work.');
    }
    return { packageId, workId, memberName, record, existing };
  }

  /** Validate reviewed reconstruction evidence on a read-only ledger before opening a writer. */
  checkReconstructionPairAdmission(input: unknown): void {
    this.prepareReconstructionPairAdmission(input);
  }

  /** Admit reconstructed identities from a reviewed offline result and separate manifest evidence. */
  commitReconstructionPair(input: unknown): string {
    return this.transaction(() => {
      const { id, record, existing } = this.prepareReconstructionPairAdmission(input);
      if (!existing) this.db.prepare(`INSERT INTO historical_reconstruction_pairs VALUES(${record.map(() => '?').join(',')})`).run(...record);
      return id;
    });
  }

  private prepareReconstructionPairAdmission(input: unknown) {
    const parsed = historicalReconstructionPairSchema.safeParse(input);
    if (!parsed.success) throw new WinbinError('INTEGRITY_FAILURE', 'Reconstruction requires distinct component versions and matching independent digests.');
    const value = parsed.data;
    const { baseline, descendant } = value;
    if (!this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='container_closures'").get()) {
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Reconstruction has no matching admitted retained container closure.');
    }
    const closure = this.db.prepare('SELECT id FROM container_closures WHERE id=? AND outer_sha256=?');
    for (const endpoint of [baseline, descendant]) {
      if (!closure.get(endpoint.closureId, endpoint.outerSha256)) {
        throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Reconstruction has no matching admitted retained container closure.');
      }
    }
    const identity = [value.profile, value.component, value.filename, value.architecture, value.language, value.publicKeyToken] as const;
    const id = historicalReconstructionPairId(value);
    const record = [id, ...identity, baseline.closureId, baseline.version, baseline.bytes, baseline.digest, baseline.manifestReceiptSha256,
      descendant.closureId, descendant.version, descendant.bytes, descendant.digest, descendant.manifestReceiptSha256,
      value.reconstructionReceiptSha256, value.configurationSha256, value.implementationSha256] as const;
    const existing = this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='historical_reconstruction_pairs'").get()
      ? this.db.prepare('SELECT * FROM historical_reconstruction_pairs WHERE id=?').get(id) : undefined;
    if (existing && JSON.stringify(Object.values(existing)) !== JSON.stringify(record)) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting reconstruction evidence requires explicit reconciliation.');
    }
    return { id, record, existing };
  }

  /** Bind independently reviewed Catalog declarations to the existing closure identities. */
  commitCatalogAssociation(input: unknown): string {
    const parsed = historicalCatalogAssociation.safeParse(input);
    if (!parsed.success) throw new WinbinError('INVALID_INPUT', 'Invalid historical Catalog association.');
    const value = parsed.data;
    const id = historicalCatalogAssociationId(value), evidence = JSON.stringify(value);
    return this.transaction(() => {
      const pair = this.reconstructionPair(value.pairId);
      if (!pair || pair.baseline.outerSha256 !== value.baseline.outerSha256 ||
          pair.descendant.outerSha256 !== value.descendant.outerSha256) {
        throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Catalog declarations do not match the admitted container pair.');
      }
      const previous = this.db.prepare('SELECT evidence_json FROM historical_catalog_associations WHERE id=?').get(id);
      if (previous && previous.evidence_json !== evidence) {
        throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting Catalog association requires explicit reconciliation.');
      }
      if (!previous) this.db.prepare('INSERT INTO historical_catalog_associations VALUES(?,?,?)').run(id, value.pairId, evidence);
      return id;
    });
  }

  readCatalogAssociation(pairId: string, id: string) {
    sha.parse(pairId); sha.parse(id);
    if (!this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='historical_catalog_associations'").get()) return null;
    const row = this.db.prepare('SELECT evidence_json FROM historical_catalog_associations WHERE id=? AND pair_id=?').get(id, pairId);
    if (!row) return null;
    let evidence: unknown;
    try { evidence = JSON.parse(String(row.evidence_json)); }
    catch { throw new WinbinError('INTEGRITY_FAILURE', 'Stored Catalog association is not valid JSON.'); }
    const parsed = historicalCatalogAssociation.safeParse(evidence);
    if (!parsed.success || parsed.data.pairId !== pairId || historicalCatalogAssociationId(parsed.data) !== id) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Stored Catalog association identity mismatch.');
    }
    return parsed.data;
  }

  reconstructionPair(id: string): HistoricalReconstructionPair | null {
    sha.parse(id);
    if (!this.db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name='historical_reconstruction_pairs'").get()) return null;
    const row = this.db.prepare(`
      SELECT r.*, b.outer_sha256 AS baseline_outer_sha256, d.outer_sha256 AS descendant_outer_sha256
      FROM historical_reconstruction_pairs r
      LEFT JOIN container_closures b ON b.id=r.baseline_closure_id
      LEFT JOIN container_closures d ON d.id=r.descendant_closure_id
      WHERE r.id=?`).get(id);
    if (!row) return null;
    const endpoint = (side: 'baseline' | 'descendant') => ({
      closureId: row[`${side}_closure_id`], outerSha256: row[`${side}_outer_sha256`],
      version: row[`${side}_version`], bytes: row[`${side}_bytes`],
      digest: row[`${side}_sha256`], expectedDigest: row[`${side}_sha256`],
      manifestReceiptSha256: row[`${side}_manifest_sha256`],
    });
    const parsed = historicalReconstructionPairSchema.safeParse({
      profile: row.profile, component: row.component, filename: row.filename,
      architecture: row.architecture, language: row.language, publicKeyToken: row.public_key_token,
      baseline: endpoint('baseline'), descendant: endpoint('descendant'),
      reconstructionReceiptSha256: row.reconstruction_receipt_sha256,
      configurationSha256: row.configuration_sha256, implementationSha256: row.implementation_sha256,
    });
    if (!parsed.success || historicalReconstructionPairId(parsed.data) !== id) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Stored reconstruction pair identity mismatch.');
    }
    return parsed.data;
  }
  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = work(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  reserve(inputSha256: string): string {
    sha.parse(inputSha256);
    return this.transaction(() => {
      if (this.db.prepare("SELECT id FROM attempts WHERE status='running' LIMIT 1").get()) throw new WinbinError('RESOURCE_LIMIT', 'A historical reservation is retained; inspect the stopped worker before explicit recovery.');
      if (Number(this.db.prepare('SELECT count(*) AS n FROM attempts').get()!.n) >= 128) throw new WinbinError('RESOURCE_LIMIT', 'B0 attempt budget exhausted.');
      const id = randomUUID();
      this.db.prepare('INSERT INTO attempts VALUES(?,?,?, ?,?,NULL)').run(id, inputSha256, 'running', 2 * 1024 ** 3, 2 * 1024 ** 3);
      return id;
    });
  }
  /** With no ID, inspect the active reservation only. */
  attempt(id?: string) {
    if (id !== undefined) uuid.parse(id);
    const fields = 'id, input_sha256 AS inputSha256, status, memory_reserved AS memoryReserved, transient_reserved AS transientReserved';
    const row = id === undefined
      ? this.db.prepare(`SELECT ${fields} FROM attempts WHERE status='running'`).get()
      : this.db.prepare(`SELECT ${fields} FROM attempts WHERE id=?`).get(id);
    return row ? z.object({
      id: uuid, inputSha256: sha, status: z.enum(['running', 'interrupted', 'complete']),
      memoryReserved: attemptBudget, transientReserved: attemptBudget,
    }).strict().parse(row) : null;
  }
  /** Explicit after confirming the previous process family ended. No TTL or automatic takeover. */
  interrupt(id: string, inputSha256?: string): void {
    uuid.parse(id);
    if (inputSha256 !== undefined) sha.parse(inputSha256);
    const result = this.db.prepare("UPDATE attempts SET status='interrupted',memory_reserved=0,transient_reserved=0 WHERE id=? AND status='running' AND input_sha256=COALESCE(?,input_sha256)").run(id, inputSha256 ?? null);
    if (result.changes !== 1) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Historical attempt is not an active reservation.');
  }
  private storeObservation(packageId: string, value: HistoricalObservation): string {
    const observationId = observationKey(value);
    if (Number(this.db.prepare('SELECT count(*) AS n FROM observations').get()!.n) >= 128
      && !this.db.prepare('SELECT id FROM observations WHERE id=?').get(observationId)) {
      throw new WinbinError('RESOURCE_LIMIT', 'B0 observation budget exhausted.');
    }
    this.db.prepare('INSERT OR IGNORE INTO observations VALUES(?,?,?,?,?,?,?,?,?,?)').run(
      observationId, packageId, value.artifactSha256, value.filename, value.product, value.branch, value.architecture, value.build, value.kb, 'package-membership');
    return observationId;
  }
  commit(id: string, input: HistoricalObservation): string {
    uuid.parse(id); const value = observation.parse(input);
    const packageId = packageKey(value);
    const packageRecord = [packageId, value.packageSha256, value.packageSize, value.upstreamPackageId, value.updateId, value.upstreamRevision, value.sourceUrl, value.sourceEvidenceSha256, null, null, null, null, null] as const;
    const artifactRecord = [value.artifactSha256, value.artifactSize, value.machine, value.timestamp, value.sizeOfImage, value.format] as const;
    return this.transaction(() => {
      const attempt = this.db.prepare("SELECT input_sha256 FROM attempts WHERE id=? AND status='running'").get(id);
      if (attempt?.input_sha256 !== value.packageSha256) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Historical attempt input changed.');
      for (const [table, column, key, record] of [['packages', 'id', packageId, packageRecord], ['artifacts', 'sha256', value.artifactSha256, artifactRecord]] as const) {
        const present = this.db.prepare(`SELECT * FROM ${table} WHERE ${column}=?`).get(key);
        if (present && JSON.stringify(Object.values(present)) !== JSON.stringify(record)) throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting historical evidence requires explicit reconciliation.');
        if (!present) this.db.prepare(`INSERT INTO ${table} VALUES(${record.map(() => '?').join(',')})`).run(...record);
      }
      const observationId = this.storeObservation(packageId, value);
      const extractionId = hash([value.artifactSha256, value.extractorSha256, value.configurationSha256]);
      this.db.prepare('INSERT OR IGNORE INTO extractions VALUES(?,?,?,?,?,?)').run(extractionId, value.artifactSha256, value.extractorSha256, value.configurationSha256, 'observed', 'version;sections;imports;exports;debug;signing;ETW;similarity;PDB;types');
      this.db.prepare("UPDATE attempts SET status='complete',observation_id=?,memory_reserved=0,transient_reserved=0 WHERE id=?").run(observationId, id);
      return observationId;
    });
  }
  /** Batch structural reduction. One transaction preserves package/context identity and partial member outcomes. */
  commitStructural(id: string, context: HistoricalStructuralContext, result: HistoricalStructuralResult): number {
    uuid.parse(id);
    const container = context.container ?? null;
    validateContainer(container);
    const value = admitHistoricalStructuralResult(result, result.input.descriptor as HistoricalPackageDescriptor, { allowNestedContainer: Boolean(container) });
    if (container && (container.memberSha256 !== context.packageSha256 || container.memberBytes !== context.packageSize)) throw new WinbinError('INTEGRITY_FAILURE', 'Nested container provenance does not bind the structural package.');
    [context.packageSha256, context.sourceEvidenceSha256, context.extractorSha256, context.configurationSha256, ...(container ? [container.outerSha256, container.outerEvidenceSha256] : [])].forEach(value => sha.parse(value));
    const descriptor = value.input.descriptor;
    if (descriptor.sha256 !== context.packageSha256 || descriptor.size !== context.packageSize ||
        descriptor.packageId !== context.upstreamPackageId || descriptor.updateId !== context.updateId ||
        descriptor.revision !== context.upstreamRevision || descriptor.sourceUrl !== context.sourceUrl ||
        value.input.actualSha256 !== context.packageSha256 || value.input.size !== context.packageSize) {
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Historical structural input or provenance context changed.');
    }
    if (value.profile.configurationSha256 !== context.configurationSha256) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Historical structural configuration differs from its trusted context.');
    }
    return this.transaction(() => {
      const attempt = this.db.prepare("SELECT input_sha256 FROM attempts WHERE id=? AND status='running'").get(id);
      if (attempt?.input_sha256 !== context.packageSha256) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Historical attempt input changed.');
      const packageId = this.storeStructuralPackage(context, container);
      let observed = 0;
      for (const member of value.members) {
        const memberId = hash([packageId, value.profile.id, value.profile.configurationSha256, member.inventoryName, member.rawSha256]);
        const memberRecord = [memberId, packageId, member.status === 'observed-pe' ? member.rawSha256 : null, member.filename, member.inventoryName,
          member.rawSha256, member.rawBytes, member.status, member.duplicateOf, member.outcome] as const;
        if (member.pe) {
          const base = member.pe.base, artifactRecord = [member.rawSha256, member.rawBytes, base.machine, base.timestamp, base.sizeOfImage, base.format] as const;
          const artifact = this.db.prepare('SELECT * FROM artifacts WHERE sha256=?').get(member.rawSha256);
          if (artifact && JSON.stringify(Object.values(artifact)) !== JSON.stringify(artifactRecord)) throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting structural artifact evidence requires explicit reconciliation.');
          if (!artifact) this.db.prepare('INSERT INTO artifacts VALUES(?,?,?,?,?,?)').run(...artifactRecord);
        }
        const existing = this.db.prepare('SELECT * FROM structural_members WHERE id=?').get(memberId);
        if (existing && JSON.stringify(Object.values(existing)) !== JSON.stringify(memberRecord)) throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting structural member evidence requires explicit reconciliation.');
        if (!existing) this.db.prepare('INSERT INTO structural_members VALUES(?,?,?,?,?,?,?,?,?,?)').run(...memberRecord);
        if (member.pe) {
          const base = member.pe.base;
          const observationValue: HistoricalObservation = { packageSha256: context.packageSha256, packageSize: context.packageSize, upstreamPackageId: context.upstreamPackageId,
            updateId: context.updateId, upstreamRevision: context.upstreamRevision, sourceUrl: context.sourceUrl, sourceEvidenceSha256: context.sourceEvidenceSha256,
            product: context.product, branch: context.branch, architecture: context.architecture, build: context.build, kb: context.kb, filename: member.filename,
            artifactSha256: member.rawSha256, artifactSize: member.rawBytes, machine: base.machine, timestamp: base.timestamp, sizeOfImage: base.sizeOfImage, format: base.format,
            extractorSha256: context.extractorSha256, configurationSha256: context.configurationSha256 };
          this.storeObservation(packageId, observationValue);
          observed++;
          const expectedSections = member.pe.sections.map(section => ({ member_id: memberId, ordinal: section.ordinal, name: section.name,
            virtual_size: section.virtualSize, virtual_address: section.virtualAddress, raw_size: section.rawSize, raw_offset: section.rawOffset,
            characteristics: section.characteristics, raw_sha256: section.rawSha256 }));
          const existingSections = this.db.prepare('SELECT member_id, ordinal, name, virtual_size, virtual_address, raw_size, raw_offset, characteristics, raw_sha256 FROM structural_sections WHERE member_id=? ORDER BY ordinal').all(memberId);
          if (existingSections.length && JSON.stringify(existingSections) !== JSON.stringify(expectedSections)) throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting structural section evidence requires explicit reconciliation.');
          if (!existingSections.length) for (const section of expectedSections) this.db.prepare('INSERT INTO structural_sections VALUES(?,?,?,?,?,?,?,?,?)').run(section.member_id, section.ordinal, section.name,
            section.virtual_size, section.virtual_address, section.raw_size, section.raw_offset, section.characteristics, section.raw_sha256);
          if (member.pe.profile === 'pe-structure-v2' || member.pe.profile === 'pe-structure-v3' || member.pe.profile === 'pe-structure-v4' || member.pe.profile === 'pe-structure-v5' || member.pe.profile === 'pe-structure-v6' || member.pe.profile === 'pe-structure-v7' || member.pe.profile === 'pe-structure-v8') {
            const importRows = member.pe.imports.entries.map((entry, ordinal) => ({ member_id: memberId, ordinal, library: entry.library, name: entry.name, hint: entry.hint, ordinal_value: entry.ordinal }));
            const delayRows = member.pe.delayImports.entries.map((entry, ordinal) => ({ member_id: memberId, ordinal, library: entry.library, name: entry.name, hint: entry.hint, ordinal_value: entry.ordinal }));
            const exportRows = member.pe.exports.entries.map((entry, ordinal) => ({ member_id: memberId, ordinal, name: entry.name, ordinal_value: entry.ordinal, rva: entry.rva, forwarder: entry.forwarder }));
            const compareRows = (table: string, columns: string, expectedRows: Array<Record<string, unknown>>): void => {
              const existingRows = this.db.prepare(`SELECT ${columns} FROM ${table} WHERE member_id=? ORDER BY ordinal`).all(memberId);
              if (existingRows.length && JSON.stringify(existingRows) !== JSON.stringify(expectedRows)) throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting structural intelligence evidence requires explicit reconciliation.');
              if (existingRows.length === 0) for (const row of expectedRows) this.db.prepare(`INSERT INTO ${table} VALUES(${Object.keys(row).map(() => '?').join(',')})`).run(...Object.values(row) as Array<string | number | null>);
            };
            compareRows('structural_imports', 'member_id, ordinal, library, name, hint, ordinal_value', importRows);
            compareRows('structural_delay_imports', 'member_id, ordinal, library, name, hint, ordinal_value', delayRows);
            compareRows('structural_exports', 'member_id, ordinal, name, ordinal_value, rva, forwarder', exportRows);
            if ('debug' in member.pe) {
              const debugRows = member.pe.debug.entries.map((entry, ordinal) => ({ member_id: memberId, ordinal, type: entry.type, timestamp: entry.timestamp,
                major_version: entry.majorVersion, minor_version: entry.minorVersion, size_of_data: entry.sizeOfData, data_sha256: entry.dataSha256,
                codeview_guid: entry.codeView?.guid ?? null, codeview_age: entry.codeView?.age ?? null, codeview_path_sha256: entry.codeView?.pathSha256 ?? null,
                codeview_path_bytes: entry.codeView?.pathBytes ?? null }));
              compareRows('structural_debug', 'member_id, ordinal, type, timestamp, major_version, minor_version, size_of_data, data_sha256, codeview_guid, codeview_age, codeview_path_sha256, codeview_path_bytes', debugRows);
            } else if (this.db.prepare('SELECT 1 FROM structural_debug WHERE member_id=? LIMIT 1').get(memberId)) {
              throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting structural debug evidence requires explicit reconciliation.');
            }
            if ('version' in member.pe) {
              const versionRows = member.pe.version.entries.map((entry, ordinal) => ({ member_id: memberId, ordinal, resource_id: entry.resourceId,
                data_sha256: entry.dataSha256, data_bytes: entry.dataBytes, file_major: entry.fileVersion.major, file_minor: entry.fileVersion.minor,
                file_build: entry.fileVersion.build, file_revision: entry.fileVersion.revision, product_major: entry.productVersion.major,
                product_minor: entry.productVersion.minor, product_build: entry.productVersion.build, product_revision: entry.productVersion.revision,
                file_flags_mask: entry.fileFlagsMask, file_flags: entry.fileFlags, file_os: entry.fileOs, file_type: entry.fileType, file_subtype: entry.fileSubtype }));
              compareRows('structural_versions', 'member_id, ordinal, resource_id, data_sha256, data_bytes, file_major, file_minor, file_build, file_revision, product_major, product_minor, product_build, product_revision, file_flags_mask, file_flags, file_os, file_type, file_subtype', versionRows);
            } else if (this.db.prepare('SELECT 1 FROM structural_versions WHERE member_id=? LIMIT 1').get(memberId)) {
              throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting structural version evidence requires explicit reconciliation.');
            }
            if ('loadConfiguration' in member.pe) {
              const loadRows = member.pe.loadConfiguration.entries.map((entry, ordinal) => ({ member_id: memberId, ordinal, size: entry.size,
                major_version: entry.majorVersion, minor_version: entry.minorVersion, guard_flags: entry.guardFlags }));
              compareRows('structural_load_configuration', 'member_id, ordinal, size, major_version, minor_version, guard_flags', loadRows);
            } else if (this.db.prepare('SELECT 1 FROM structural_load_configuration WHERE member_id=? LIMIT 1').get(memberId)) {
              throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting structural load-configuration evidence requires explicit reconciliation.');
            }
            if (member.pe.profile === 'pe-structure-v6' || member.pe.profile === 'pe-structure-v7' || member.pe.profile === 'pe-structure-v8') {
              const certificateRows = member.pe.signing.entries.map((entry, ordinal) => ({ member_id: memberId, ordinal, offset: entry.offset, length: entry.length,
                revision: entry.revision, certificate_type: entry.certificateType, raw_sha256: entry.rawSha256, payload_sha256: entry.payloadSha256, payload_bytes: entry.payloadBytes }));
              compareRows('structural_certificates', 'member_id, ordinal, offset, length, revision, certificate_type, raw_sha256, payload_sha256, payload_bytes', certificateRows);
            } else if (this.db.prepare('SELECT 1 FROM structural_certificates WHERE member_id=? LIMIT 1').get(memberId)) {
              throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting structural certificate evidence requires explicit reconciliation.');
            }
            if (member.pe.profile === 'pe-structure-v7' || member.pe.profile === 'pe-structure-v8') {
              const similarityRows = member.pe.similarity.entries.map(entry => ({ member_id: memberId, algorithm: entry.algorithm, input: entry.input,
                block_bytes: entry.blockBytes, max_hashes: entry.maxHashes, section_count: entry.sectionCount, block_count: entry.blockCount,
                hashes: JSON.stringify(entry.hashes) }));
              const existingRows = this.db.prepare('SELECT member_id, algorithm, input, block_bytes, max_hashes, section_count, block_count, hashes FROM structural_similarity WHERE member_id=?').all(memberId);
              if (existingRows.length && JSON.stringify(existingRows) !== JSON.stringify(similarityRows)) throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting structural similarity evidence requires explicit reconciliation.');
              if (!existingRows.length && similarityRows.length) for (const row of similarityRows) this.db.prepare('INSERT INTO structural_similarity VALUES(?,?,?,?,?,?,?,?)').run(row.member_id, row.algorithm, row.input, row.block_bytes, row.max_hashes, row.section_count, row.block_count, row.hashes);
            } else if (this.db.prepare('SELECT 1 FROM structural_similarity WHERE member_id=? LIMIT 1').get(memberId)) {
              throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting structural similarity evidence requires explicit reconciliation.');
            }
            if (member.pe.profile === 'pe-structure-v8') {
              const checksum = member.pe.checksum;
              const checksumRows = [{ member_id: memberId, algorithm: checksum.algorithm, checksum_offset: checksum.checksumOffset,
                declared: checksum.declared, computed: checksum.computed, status: checksum.status }];
              const existingRows = this.db.prepare('SELECT member_id, algorithm, checksum_offset, declared, computed, status FROM structural_checksums WHERE member_id=?').all(memberId);
              if (existingRows.length && JSON.stringify(existingRows) !== JSON.stringify(checksumRows)) throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting structural checksum evidence requires explicit reconciliation.');
              if (!existingRows.length) for (const row of checksumRows) this.db.prepare('INSERT INTO structural_checksums VALUES(?,?,?,?,?,?)').run(row.member_id, row.algorithm, row.checksum_offset, row.declared, row.computed, row.status);
            } else if (this.db.prepare('SELECT 1 FROM structural_checksums WHERE member_id=? LIMIT 1').get(memberId)) {
              throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting structural checksum evidence requires explicit reconciliation.');
            }
          } else if (this.db.prepare('SELECT 1 FROM structural_imports WHERE member_id=? UNION ALL SELECT 1 FROM structural_delay_imports WHERE member_id=? UNION ALL SELECT 1 FROM structural_exports WHERE member_id=? UNION ALL SELECT 1 FROM structural_debug WHERE member_id=? UNION ALL SELECT 1 FROM structural_versions WHERE member_id=? UNION ALL SELECT 1 FROM structural_load_configuration WHERE member_id=? UNION ALL SELECT 1 FROM structural_certificates WHERE member_id=? UNION ALL SELECT 1 FROM structural_similarity WHERE member_id=? UNION ALL SELECT 1 FROM structural_checksums WHERE member_id=? LIMIT 1').get(memberId, memberId, memberId, memberId, memberId, memberId, memberId, memberId, memberId)) {
            throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting structural intelligence evidence requires explicit reconciliation.');
          }
        } else if (this.db.prepare('SELECT 1 FROM structural_sections WHERE member_id=? LIMIT 1').get(memberId)) {
          throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting structural section evidence requires explicit reconciliation.');
        }
        const outputSha256 = hash(member.pe ?? { status: member.status, rawSha256: member.rawSha256, outcome: member.outcome });
        const status = member.status === 'observed-pe' ? 'complete' : member.status === 'unsupported-format' ? 'unsupported' : 'failed';
        const extractionId = hash([memberId, context.extractorSha256, context.configurationSha256]);
        const fieldGroup = member.status !== 'observed-pe' ? 'none' : member.pe?.profile === 'pe-structure-v2' ? `sections;imports:${member.pe.imports.status};delay-imports:${member.pe.delayImports.status};exports:${member.pe.exports.status}` : member.pe?.profile === 'pe-structure-v3' ? `sections;imports:${member.pe.imports.status};delay-imports:${member.pe.delayImports.status};exports:${member.pe.exports.status};debug:${member.pe.debug.status}` : member.pe?.profile === 'pe-structure-v4' ? `sections;imports:${member.pe.imports.status};delay-imports:${member.pe.delayImports.status};exports:${member.pe.exports.status};debug:${member.pe.debug.status};version:${member.pe.version.status}` : member.pe?.profile === 'pe-structure-v5' ? `sections;imports:${member.pe.imports.status};delay-imports:${member.pe.delayImports.status};exports:${member.pe.exports.status};debug:${member.pe.debug.status};version:${member.pe.version.status};load-configuration:${member.pe.loadConfiguration.status}` : member.pe?.profile === 'pe-structure-v6' ? `sections;imports:${member.pe.imports.status};delay-imports:${member.pe.delayImports.status};exports:${member.pe.exports.status};debug:${member.pe.debug.status};version:${member.pe.version.status};load-configuration:${member.pe.loadConfiguration.status};signing:${member.pe.signing.status}` : member.pe?.profile === 'pe-structure-v7' ? `sections;imports:${member.pe.imports.status};delay-imports:${member.pe.delayImports.status};exports:${member.pe.exports.status};debug:${member.pe.debug.status};version:${member.pe.version.status};load-configuration:${member.pe.loadConfiguration.status};signing:${member.pe.signing.status};similarity:${member.pe.similarity.status}` : member.pe?.profile === 'pe-structure-v8' ? `sections;imports:${member.pe.imports.status};delay-imports:${member.pe.delayImports.status};exports:${member.pe.exports.status};debug:${member.pe.debug.status};version:${member.pe.version.status};load-configuration:${member.pe.loadConfiguration.status};signing:${member.pe.signing.status};similarity:${member.pe.similarity.status};checksum:${member.pe.checksum.status}` : 'sections';
        const deferred = member.status !== 'observed-pe' ? 'sections' : member.pe?.profile === 'pe-structure-v2' ? 'debug;version;load-configuration;signing;instrumentation' : member.pe?.profile === 'pe-structure-v3' ? 'version;load-configuration;signing;instrumentation' : member.pe?.profile === 'pe-structure-v4' ? 'load-configuration;signing;instrumentation' : member.pe?.profile === 'pe-structure-v5' ? 'signing;instrumentation' : member.pe?.profile === 'pe-structure-v6' ? 'instrumentation' : member.pe?.profile === 'pe-structure-v7' ? 'instrumentation' : member.pe?.profile === 'pe-structure-v8' ? 'instrumentation' : 'imports;exports;debug;version;load-configuration;signing;instrumentation';
        const extractionRecord = [extractionId, memberId, context.extractorSha256, context.configurationSha256, status, outputSha256, fieldGroup, deferred] as const;
        const existingExtraction = this.db.prepare('SELECT id, member_id, extractor_sha256, configuration_sha256, status, output_sha256, field_group, deferred FROM structural_extractions WHERE id=?').get(extractionId);
        if (existingExtraction && JSON.stringify(Object.values(existingExtraction)) !== JSON.stringify(extractionRecord)) throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting structural extraction evidence requires explicit reconciliation.');
        if (!existingExtraction) this.db.prepare('INSERT INTO structural_extractions VALUES(?,?,?,?,?,?,?,?)').run(...extractionRecord);
      }
      this.db.prepare("UPDATE attempts SET status='complete',observation_id=?,memory_reserved=0,transient_reserved=0 WHERE id=?").run(null, id);
      return observed;
    });
  }
  find(filename: string, branch: string, architecture: string): Array<Record<string, unknown>> {
    text.parse(filename); text.parse(branch); text.parse(architecture);
    return this.db.prepare('SELECT o.*, a.size, a.machine, a.timestamp, a.size_of_image, a.format FROM observations o JOIN artifacts a ON a.sha256=o.artifact_sha256 WHERE filename=? AND branch=? AND architecture=? ORDER BY o.id LIMIT 16').all(filename, branch, architecture);
  }
  /** Read admitted observations even when no second package exists in the selected scope. */
  readObservations(query: HistoricalComparisonQuery, after: string | null = null) {
    const value = comparisonQuery.parse(query);
    const limit = value.limit ?? 16;
    const branchClause = value.branch === null ? '' : ' AND o.branch=?';
    const parameters = [value.filename, value.product, value.architecture, ...(value.branch === null ? [] : [value.branch])];
    if (after !== null) sha.parse(after);
    this.db.exec('BEGIN');
    try {
      const statement = this.db.prepare(`SELECT o.id AS observationId, p.id AS packageId, p.sha256 AS packageSha256, p.size AS packageSize,
        p.upstream_id AS upstreamPackageId, p.update_id AS updateId, p.revision AS upstreamRevision,
        p.source_url AS sourceUrl, p.evidence_sha256 AS sourceEvidenceSha256, o.artifact_sha256 AS artifactSha256,
        a.size AS artifactSize, o.product, o.branch, o.architecture, o.build, o.kb
        FROM observations o JOIN packages p ON p.id=o.package_id JOIN artifacts a ON a.sha256=o.artifact_sha256
        WHERE o.filename=? AND o.product=? AND o.architecture=?${branchClause}
        ORDER BY o.id`);
      const summary = this.summary();
      // Bind the entire matching scope without materializing it. Retain only the requested page.
      const scopeHash = createHash('sha256').update(JSON.stringify({ implementation: 'historical-observation-scope-v1', scope: parameters,
        corpusPackageCount: summary.packages, corpusObservationCount: summary.observations })).update('\n');
      const rows: Array<Record<string, unknown>> = [];
      let found = after === null, truncated = false;
      for (const row of statement.iterate(...parameters)) {
        scopeHash.update(JSON.stringify(row)).update('\n');
        if (!found) {
          found = row.observationId === after;
          continue;
        }
        if (rows.length < limit) rows.push(row);
        else truncated = true;
      }
      if (!found) throw new WinbinError('INVALID_INPUT', 'Cursor observation is unavailable in this scope.');
      const scopeSnapshotId = `historical-scope:${scopeHash.digest('hex')}`;
      this.db.exec('COMMIT');
      return { rows, truncated, summary, scopeSnapshotId };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  /**
   * Return bounded pair candidates for one exact component identity. Content equality is observed
   * from canonical artifact digests; continuity or servicing relationships remain unresolved until
   * separately evidenced. Package memberships and source evidence are retained on both sides.
   */
  compareComponent(query: HistoricalComparisonQuery): Array<HistoricalComparisonPair> {
    const value = comparisonQuery.parse(query);
    const scope = `filename=? AND product=? AND architecture=?${value.branch === null ? '' : ' AND branch=?'}`;
    const scopeParameters = [value.filename, value.product, value.architecture, ...(value.branch === null ? [] : [value.branch])];
    // A pair requires two distinct packages in the exact query scope.
    const distinctPackage = this.db.prepare(`SELECT 1 FROM observations WHERE ${scope}
      AND package_id <> (SELECT package_id FROM observations WHERE ${scope} LIMIT 1) LIMIT 1`)
      .get(...scopeParameters, ...scopeParameters);
    if (!distinctPackage) return [];
    const branchClause = value.branch === null ? '' : ' AND o1.branch=? AND o2.branch=?';
    const limit = value.limit ?? 16;
    // Every eligible left row has at least one joinable right row. Since pairs
    // sort by left ID first, later left rows cannot enter the requested prefix.
    const leftWindow = value.branch === null ? `WITH left_window AS MATERIALIZED (
      SELECT l.id FROM observations l
      JOIN packages lp ON lp.id=l.package_id JOIN artifacts la ON la.sha256=l.artifact_sha256
      WHERE l.filename=? AND l.product=? AND l.architecture=? AND l.package_id < (
        SELECT max(r.package_id) FROM observations r
        JOIN packages rp ON rp.id=r.package_id JOIN artifacts ra ON ra.sha256=r.artifact_sha256
        WHERE r.filename=? AND r.product=? AND r.architecture=?
      )
      ORDER BY l.id LIMIT ?
    ) ` : '';
    // CROSS JOIN forces SQLite to use the bounded left window before joining observations.
    const leftSource = value.branch === null
      ? 'left_window w CROSS JOIN observations o1 ON o1.id=w.id'
      : 'observations o1';
    const packageBound = value.branch === null ? ''
      : ` AND o1.package_id < (SELECT max(package_id) FROM observations WHERE ${scope})`;
    const parameters: Array<string | number> = [value.filename, value.product, value.architecture, value.filename, value.product, value.architecture];
    if (value.branch === null) parameters.unshift(...scopeParameters, ...scopeParameters, limit);
    else parameters.push(value.branch, value.branch, ...scopeParameters);
    parameters.push(limit);
    const rows = this.db.prepare(`${leftWindow}SELECT
      o1.id AS left_observation_id, o1.package_id AS left_package_id, p1.sha256 AS left_package_sha256, p1.size AS left_package_size,
      p1.upstream_id AS left_upstream_package_id, p1.update_id AS left_update_id, p1.revision AS left_upstream_revision,
      p1.source_url AS left_source_url, p1.evidence_sha256 AS left_source_evidence_sha256, o1.artifact_sha256 AS left_artifact_sha256,
      a1.size AS left_artifact_size, o1.product AS left_product, o1.branch AS left_branch, o1.architecture AS left_architecture, o1.build AS left_build, o1.kb AS left_kb,
      o2.id AS right_observation_id, o2.package_id AS right_package_id, p2.sha256 AS right_package_sha256, p2.size AS right_package_size,
      p2.upstream_id AS right_upstream_package_id, p2.update_id AS right_update_id, p2.revision AS right_upstream_revision,
      p2.source_url AS right_source_url, p2.evidence_sha256 AS right_source_evidence_sha256, o2.artifact_sha256 AS right_artifact_sha256,
      a2.size AS right_artifact_size, o2.product AS right_product, o2.branch AS right_branch, o2.architecture AS right_architecture, o2.build AS right_build, o2.kb AS right_kb
      FROM ${leftSource} JOIN packages p1 ON p1.id=o1.package_id JOIN artifacts a1 ON a1.sha256=o1.artifact_sha256
      JOIN observations o2 ON o2.filename=o1.filename AND o2.product=o1.product AND o2.architecture=o1.architecture
        AND o2.package_id>o1.package_id
      JOIN packages p2 ON p2.id=o2.package_id JOIN artifacts a2 ON a2.sha256=o2.artifact_sha256
      WHERE o1.filename=? AND o1.product=? AND o1.architecture=?
        AND o2.filename=? AND o2.product=? AND o2.architecture=?${branchClause}${packageBound}
      ORDER BY o1.id, o2.id LIMIT ?`).all(...parameters) as Array<Record<string, unknown>>;
    const project = (row: Record<string, unknown>, side: 'left' | 'right'): HistoricalComparisonObservation => ({
      observationId: String(row[`${side}_observation_id`]), packageId: String(row[`${side}_package_id`]),
      packageSha256: String(row[`${side}_package_sha256`]), packageSize: Number(row[`${side}_package_size`]),
      upstreamPackageId: row[`${side}_upstream_package_id`] as string | null, updateId: row[`${side}_update_id`] as string | null,
      upstreamRevision: row[`${side}_upstream_revision`] as string | null, sourceUrl: String(row[`${side}_source_url`]),
      sourceEvidenceSha256: String(row[`${side}_source_evidence_sha256`]), artifactSha256: String(row[`${side}_artifact_sha256`]),
      artifactSize: Number(row[`${side}_artifact_size`]), product: String(row[`${side}_product`]), branch: String(row[`${side}_branch`]), architecture: String(row[`${side}_architecture`]),
      build: row[`${side}_build`] as string | null, kb: row[`${side}_kb`] as string | null,
    });
    return rows.map(row => {
      const left = project(row, 'left'), right = project(row, 'right');
      return { left, right, content: left.artifactSha256 === right.artifactSha256 ? 'same' : 'different', relationship: 'unresolved' };
    });
  }
  /** Read pairs, coverage, and their debug identities from the same SQLite snapshot. */
  readPortableComparison(query: HistoricalComparisonQuery) {
    this.db.exec('BEGIN');
    try {
      const pairs = this.compareComponent(query);
      const summary = this.summary();
      const debugIdentities = this.comparisonDebugIdentities(query.filename, pairs);
      this.db.exec('COMMIT');
      return { pairs, summary, debugIdentities };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private comparisonDebugIdentities(filename: string, pairs: readonly HistoricalComparisonPair[]): HistoricalComparisonDebugIdentity[] {
    if (pairs.length === 0 || !this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='structural_debug'").get()) return [];
    const select = this.db.prepare(`
      SELECT DISTINCT d.codeview_guid AS guid, d.codeview_age AS age, d.data_sha256 AS evidenceSha256
        FROM structural_members m JOIN structural_debug d ON d.member_id=m.id
        WHERE m.filename=? AND m.raw_sha256=? AND m.package_id=? AND m.artifact_sha256=m.raw_sha256
          AND m.status='observed-pe' AND d.type=2 AND d.codeview_guid IS NOT NULL
        ORDER BY guid, age, evidenceSha256 LIMIT ?`);
    const observations = new Map(pairs.flatMap(({ left, right }) => [[left.observationId, left], [right.observationId, right]]));
    const result: HistoricalComparisonDebugIdentity[] = [];
    for (const observationId of [...observations.keys()].sort()) {
      const observation = observations.get(observationId)!;
      const remaining = maxComparisonDebugIdentities - result.length;
      const rows = select.all(filename, observation.artifactSha256, observation.packageId, remaining + 1) as
        Array<Omit<HistoricalComparisonDebugIdentity, 'observationId'>>;
      if (rows.length > remaining) throw new WinbinError('RESOURCE_LIMIT', 'Comparison debug identity limit exceeded');
      result.push(...rows.map(row => ({ observationId, guid: row.guid, age: row.age, evidenceSha256: row.evidenceSha256 })));
    }
    return result;
  }
  hasExtraction(artifactSha256: string, extractorSha256: string, configurationSha256: string): boolean {
    [artifactSha256, extractorSha256, configurationSha256].forEach(value => sha.parse(value));
    return !!this.db.prepare("SELECT id FROM extractions WHERE id=? AND status='observed'").get(hash([artifactSha256, extractorSha256, configurationSha256]));
  }
  canReuse(input: HistoricalObservation): boolean {
    const value = observation.parse(input);
    const present = this.db.prepare('SELECT a.* FROM observations o JOIN artifacts a ON a.sha256=o.artifact_sha256 WHERE o.id=?').get(observationKey(value));
    return !!present && present.size === value.artifactSize && present.machine === value.machine && present.timestamp === value.timestamp &&
      present.size_of_image === value.sizeOfImage && present.format === value.format && this.hasExtraction(value.artifactSha256, value.extractorSha256, value.configurationSha256);
  }
  summary(): Record<string, number> {
    return Object.fromEntries(['packages', 'artifacts', 'observations', 'extractions', 'attempts'].map(table => [table, Number(this.db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n)]));
  }
  structuralSummary(): Record<string, number> {
    return Object.fromEntries(['structural_members', 'structural_sections', 'structural_imports', 'structural_delay_imports', 'structural_exports', 'structural_debug', 'structural_versions', 'structural_load_configuration', 'structural_certificates', 'structural_similarity', 'structural_checksums', 'structural_extractions'].map(table => [table, Number(this.db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n)]));
  }
  /** Require one matching admitted outer/container identity before opening a writer. */
  checkContainerClosurePackage(packageSha256: string, closure: HistoricalContainerClosure): void {
    this.containerClosurePackage(packageSha256, closure);
  }

  private containerClosurePackage(packageSha256: string, closure: HistoricalContainerClosure): string {
    sha.parse(packageSha256);
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version) < 3) {
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Container closure has no exact admitted package identity.');
    }
    const matches = this.db.prepare(`
      SELECT id FROM packages WHERE sha256=? AND container_sha256=? AND container_size=? AND container_evidence_sha256=?
      LIMIT 2`).all(packageSha256, closure.outerSha256, closure.outerSize, closure.outerEvidenceSha256);
    if (matches.length > 1) throw new WinbinError('INTEGRITY_FAILURE', 'Container closure package identity is ambiguous.');
    if (!matches.length) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Container closure has no exact admitted package identity.');
    return String(matches[0]!.id);
  }

  /** Persist a validated member-level container closure without replacing a different package identity. */
  commitContainerClosure(packageSha256: string, closure: HistoricalContainerClosure, profile: HistoricalContainerClosureProfile): HistoricalContainerClosureRow {
    sha.parse(packageSha256); sha.parse(closure.outerSha256); sha.parse(closure.outerEvidenceSha256);
    validateHistoricalContainerProfileIdentity(profile);
    if (!['fresh', 'reused', 'replayed'].includes(profile.reuseState)) throw new WinbinError('INVALID_INPUT', 'Invalid historical container reuse state.');
    if (typeof profile.reacquisitionRequired !== 'boolean') throw new WinbinError('INVALID_INPUT', 'Invalid historical container reacquisition state.');
    if (!Number.isSafeInteger(closure.outerSize) || closure.outerSize < 1 || closure.outerSize > 2 * 1024 * 1024 * 1024 ||
        !Array.isArray(closure.members) || closure.members.length < 1 || closure.members.length > 16) throw new WinbinError('INVALID_INPUT', 'Historical container closure is outside its bounds.');
    const names = new Set<string>(); let declaredBytes = 0; let extractedBytes = 0;
    let extractedMembers = 0; let deferredMembers = 0; let unsupportedMembers = 0; let rejectedMembers = 0;
    for (const member of closure.members) {
      if (!member || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(member.name) || names.has(member.name.toLowerCase())) throw new WinbinError('INTEGRITY_FAILURE', 'Historical container member identity is duplicated or unsafe.');
      names.add(member.name.toLowerCase());
      if (!Number.isSafeInteger(member.bytes) || member.bytes < 1 || member.bytes > 2 * 1024 * 1024 * 1024) throw new WinbinError('INTEGRITY_FAILURE', 'Historical container member size is outside its bounds.');
      declaredBytes += member.bytes;
      if (member.disposition === 'extracted') { if (!member.sha256 || member.reason !== null) throw new WinbinError('INTEGRITY_FAILURE', 'Extracted container member is not hash-bound.'); sha.parse(member.sha256); extractedMembers++; extractedBytes += member.bytes; }
      else { if (member.sha256 !== null || !member.reason) throw new WinbinError('INTEGRITY_FAILURE', 'Non-extracted container member lacks an explicit reason.'); if (member.disposition === 'deferred') deferredMembers++; else if (member.disposition === 'unsupported') unsupportedMembers++; else if (member.disposition === 'rejected') rejectedMembers++; else throw new WinbinError('INVALID_INPUT', 'Invalid historical container disposition.'); }
    }
    if (declaredBytes > 2 * 1024 * 1024 * 1024 || extractedBytes > declaredBytes) throw new WinbinError('INTEGRITY_FAILURE', 'Historical container closure aggregate exceeds its bounds.');
    const completeness = deferredMembers || unsupportedMembers || rejectedMembers ? 'incomplete' : 'complete';
    return this.transaction(() => {
      const packageId = this.containerClosurePackage(packageSha256, closure);
      const closureId = hash([packageId, closure.outerSha256, closure.outerSize, closure.outerEvidenceSha256]);
      const existing = this.db.prepare('SELECT * FROM container_closures WHERE id=?').get(closureId) as Record<string, unknown> | undefined;
      const closureRecord = [closureId, packageId, closure.outerSha256, closure.outerSize, closure.outerEvidenceSha256, closure.members.length, extractedMembers, deferredMembers, unsupportedMembers, rejectedMembers, extractedBytes, declaredBytes, completeness, profile.adapterId, profile.profileVersion, profile.parserResult, profile.reuseState] as const;
      if (existing) {
        const currentMembers = this.db.prepare('SELECT name,bytes,disposition,sha256,reason,adapter_id,profile_version,parser_result,reuse_state,reacquisition_required FROM container_members WHERE closure_id=? ORDER BY name').all(closureId) as Array<Record<string, unknown>>;
        const incomingMembers = [...closure.members].sort((left, right) => left.name < right.name ? -1 : 1);
        const declaredInventory = incomingMembers.map(member => [member.name, member.bytes]);
        const storedInventory = currentMembers.map(row => [row.name, row.bytes]);
        if (JSON.stringify(declaredInventory) !== JSON.stringify(storedInventory)) {
          throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting container member inventory requires explicit reconciliation.');
        }
        const archived = this.db.prepare(`
          SELECT name,bytes,disposition,sha256,reason,parser_result
          FROM container_member_profiles WHERE closure_id=? AND adapter_id=? AND profile_version=?
          ORDER BY name LIMIT 17`).all(closureId, profile.adapterId, profile.profileVersion);
        const archivedIdentity = incomingMembers.map(member =>
          [member.name, member.bytes, member.disposition, member.sha256, member.reason, profile.parserResult]);
        if (archived.length && JSON.stringify(archived.map(row => Object.values(row))) !== JSON.stringify(archivedIdentity)) {
          throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting archived container profile requires explicit reconciliation.');
        }
        if (existing.adapter_id === profile.adapterId && existing.profile_version === profile.profileVersion) {
          const stored = currentMembers.map(row => [row.name, row.bytes, row.disposition, row.sha256, row.reason, row.adapter_id, row.profile_version, row.parser_result, row.reacquisition_required]);
          const expected = incomingMembers.map(member => [member.name, member.bytes, member.disposition, member.sha256, member.reason, profile.adapterId, profile.profileVersion, profile.parserResult, profile.reacquisitionRequired ? 1 : 0]);
          if (JSON.stringify(Object.values(existing).slice(0, -1)) !== JSON.stringify(closureRecord.slice(0, -1)) ||
              JSON.stringify(stored) !== JSON.stringify(expected)) {
            throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting container closure or member evidence requires explicit reconciliation.');
          }
          if (existing.reuse_state !== profile.reuseState) {
            this.db.prepare('UPDATE container_members SET reuse_state=? WHERE closure_id=?').run(profile.reuseState, closureId);
            this.db.prepare('UPDATE container_closures SET reuse_state=? WHERE id=?').run(profile.reuseState, closureId);
          }
          return this.projectContainerClosure({ ...existing, reuse_state: profile.reuseState });
        }
        const conflictingExtractedMember = this.db.prepare(`
          SELECT 1 FROM (
            SELECT bytes, sha256 FROM container_members
              WHERE closure_id=? AND name=? AND disposition='extracted'
            UNION ALL
            SELECT bytes, sha256 FROM container_member_profiles
              WHERE closure_id=? AND name=? AND disposition='extracted'
          ) WHERE bytes<>? OR sha256 IS NOT ? LIMIT 1`);
        for (const member of incomingMembers) {
          if (member.disposition === 'extracted' && conflictingExtractedMember.get(
            closureId, member.name, closureId, member.name, member.bytes, member.sha256)) {
            throw new WinbinError('INTEGRITY_FAILURE', 'Extracted container member bytes conflict with retained evidence.');
          }
        }
        const oldAdapter = String(existing.adapter_id), oldVersion = String(existing.profile_version);
        // Plain digests cannot collide with delimiter-bearing legacy keys.
        const oldKey = oldAdapter.includes('@') || oldVersion.includes('@')
          ? hash([oldAdapter, oldVersion]) : oldAdapter + '@' + oldVersion;
        // Recognize an already-archived tuple regardless of how its legacy key was encoded.
        this.db.prepare(`
          INSERT INTO container_member_profiles
          SELECT m.closure_id,m.name,?,m.bytes,m.disposition,m.sha256,m.reason,
            m.adapter_id,m.profile_version,m.parser_result,m.reuse_state,1
          FROM container_members m
          WHERE m.closure_id=? AND NOT EXISTS (
            SELECT 1 FROM container_member_profiles h WHERE h.closure_id=m.closure_id AND h.name=m.name
              AND h.adapter_id=m.adapter_id AND h.profile_version=m.profile_version
          )
          ORDER BY m.name`).run(oldKey, closureId);
        this.db.prepare('UPDATE container_closures SET member_count=?,extracted_members=?,deferred_members=?,unsupported_members=?,rejected_members=?,extracted_bytes=?,declared_bytes=?,completeness=?,adapter_id=?,profile_version=?,parser_result=?,reuse_state=? WHERE id=?').run(closure.members.length, extractedMembers, deferredMembers, unsupportedMembers, rejectedMembers, extractedBytes, declaredBytes, completeness, profile.adapterId, profile.profileVersion, profile.parserResult, profile.reuseState, closureId);
        for (const member of closure.members) this.db.prepare('UPDATE container_members SET bytes=?,disposition=?,sha256=?,reason=?,adapter_id=?,profile_version=?,parser_result=?,reuse_state=?,reacquisition_required=? WHERE closure_id=? AND name=?').run(member.bytes, member.disposition, member.sha256, member.reason, profile.adapterId, profile.profileVersion, profile.parserResult, profile.reuseState, profile.reacquisitionRequired ? 1 : 0, closureId, member.name);
      } else {
        this.db.prepare('INSERT INTO container_closures VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...closureRecord);
      }
      if (!existing) for (const member of closure.members) this.db.prepare('INSERT INTO container_members VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(closureId, member.name, member.bytes, member.disposition, member.sha256, member.reason, profile.adapterId, profile.profileVersion, profile.parserResult, profile.reuseState, profile.reacquisitionRequired ? 1 : 0);
      return this.projectContainerClosure(this.db.prepare('SELECT * FROM container_closures WHERE id=?').get(closureId) as Record<string, unknown>);
    });
  }
  private projectContainerClosure(row: Record<string, unknown>): HistoricalContainerClosureRow {
    return { closureId: String(row.id), packageId: String(row.package_id), outerSha256: String(row.outer_sha256), outerSize: Number(row.outer_size), outerEvidenceSha256: String(row.outer_evidence_sha256), memberCount: Number(row.member_count), extractedMembers: Number(row.extracted_members), deferredMembers: Number(row.deferred_members), unsupportedMembers: Number(row.unsupported_members), rejectedMembers: Number(row.rejected_members), extractedBytes: Number(row.extracted_bytes), declaredBytes: Number(row.declared_bytes), completeness: row.completeness as 'complete' | 'incomplete', adapterId: String(row.adapter_id), profileVersion: String(row.profile_version), parserResult: String(row.parser_result), reuseState: row.reuse_state as 'fresh' | 'reused' | 'replayed' };
  }
  incompleteContainerClosures(limit = 16): Array<HistoricalContainerClosureRow> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 16) throw new WinbinError('INVALID_INPUT', 'Invalid historical closure query limit.');
    return (this.db.prepare('SELECT * FROM container_closures WHERE completeness=\'incomplete\' ORDER BY id LIMIT ?').all(limit) as Array<Record<string, unknown>>).map(row => this.projectContainerClosure(row));
  }
  /** Verify a reviewed closure profile using only its exact admitted package and one SQLite snapshot. */
  readReviewedContainerMembers(packageSha256: string, closure: HistoricalContainerClosure,
    profile: Pick<HistoricalContainerClosureProfile, 'adapterId' | 'profileVersion' | 'parserResult'>) {
    validateHistoricalContainerProfileIdentity(profile);
    this.db.exec('BEGIN');
    try {
      const packageId = this.containerClosurePackage(packageSha256, closure);
      const closureId = hash([packageId, closure.outerSha256, closure.outerSize, closure.outerEvidenceSha256]);
      const current = Number(this.db.prepare('PRAGMA user_version').get()?.user_version) >= 4
        ? this.db.prepare('SELECT adapter_id,profile_version FROM container_closures WHERE id=?').get(closureId) : undefined;
      if (!current) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Reviewed container closure is not admitted.');
      const members = this.containerProfileRows(profile.adapterId, profile.profileVersion, 17, closureId);
      if (!members.length && (current.adapter_id !== profile.adapterId || current.profile_version !== profile.profileVersion)) {
        throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Reviewed container closure profile is not admitted.');
      }
      const expected = [...closure.members].sort((a, b) => a.name < b.name ? -1 : 1)
        .map(member => [member.name, member.bytes, member.disposition, member.sha256, member.reason, profile.parserResult]);
      const observed = members.map(member =>
        [member.name, member.bytes, member.disposition, member.sha256, member.reason, member.parserResult]);
      if (JSON.stringify(observed) !== JSON.stringify(expected)) {
        throw new WinbinError('INTEGRITY_FAILURE', 'Stored container members differ from the reviewed closure profile.');
      }
      this.db.exec('COMMIT');
      return { closureId, members };
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  /** Read the exact profile, preferring current state if that profile was reactivated. */
  containerMembersByProfile(adapterId: string, profileVersion: string, limit = 16): Array<HistoricalContainerMemberRow> {
    text.parse(adapterId); text.parse(profileVersion); if (!Number.isSafeInteger(limit) || limit < 1 || limit > 16) throw new WinbinError('INVALID_INPUT', 'Invalid historical member query limit.');
    return this.containerProfileRows(adapterId, profileVersion, limit);
  }
  private containerProfileRows(adapterId: string, profileVersion: string, limit: number, closureId?: string): HistoricalContainerMemberRow[] {
    const scope = closureId === undefined ? [] : [closureId];
    const rows = this.db.prepare(`
      SELECT c.package_id, m.closure_id, m.name, m.bytes, m.disposition, m.sha256, m.reason,
        m.adapter_id, m.profile_version, m.parser_result, m.reuse_state, m.reacquisition_required
      FROM container_members m JOIN container_closures c ON c.id=m.closure_id
      WHERE m.adapter_id=? AND m.profile_version=? ${closureId === undefined ? '' : 'AND m.closure_id=?'}
      UNION ALL
      SELECT c.package_id, h.closure_id, h.name, h.bytes, h.disposition, h.sha256, h.reason,
        h.adapter_id, h.profile_version, h.parser_result, h.reuse_state, h.reacquisition_required
      FROM container_member_profiles h
      JOIN container_closures c ON c.id=h.closure_id
      JOIN container_members m ON m.closure_id=h.closure_id AND m.name=h.name
      WHERE h.adapter_id=? AND h.profile_version=?
        AND (m.adapter_id<>h.adapter_id OR m.profile_version<>h.profile_version) ${closureId === undefined ? '' : 'AND h.closure_id=?'}
      ORDER BY closure_id,name LIMIT ?`).all(adapterId, profileVersion, ...scope, adapterId, profileVersion, ...scope, limit);
    return rows.map(row => this.projectContainerMember(row));
  }
  containerMembersNeedingReacquisition(limit = 16): Array<HistoricalContainerMemberRow> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 16) throw new WinbinError('INVALID_INPUT', 'Invalid historical member query limit.');
    // Every selected member has an outstanding requirement, including those selected only by profile history.
    const rows = this.db.prepare(`
      SELECT c.package_id, m.closure_id, m.name, m.bytes, m.disposition, m.sha256, m.reason,
        m.adapter_id, m.profile_version, m.parser_result, m.reuse_state, 1 AS reacquisition_required
      FROM container_members m JOIN container_closures c ON c.id=m.closure_id
      WHERE m.reacquisition_required=1 OR EXISTS (
        SELECT 1 FROM container_member_profiles h
        WHERE h.closure_id=m.closure_id AND h.name=m.name AND h.reacquisition_required=1
      )
      ORDER BY m.closure_id,m.name LIMIT ?`).all(limit) as Array<Record<string, unknown>>;
    return rows.map(row => this.projectContainerMember(row));
  }
  private projectContainerMember(row: Record<string, unknown>): HistoricalContainerMemberRow {
    return { packageId: String(row.package_id), closureId: String(row.closure_id), name: String(row.name), bytes: Number(row.bytes), disposition: row.disposition as HistoricalContainerMemberDisposition, sha256: row.sha256 as string | null, reason: row.reason as string | null, adapterId: String(row.adapter_id), profileVersion: String(row.profile_version), parserResult: String(row.parser_result), reuseState: row.reuse_state as 'fresh' | 'reused' | 'replayed', reacquisitionRequired: Number(row.reacquisition_required) === 1 };
  }
  private storeStructuralPackage(context: StructuralPackageIdentity & Pick<HistoricalStructuralContext, 'packageSize'>,
  container: HistoricalContainerProvenance | null): string {
    const packageId = historicalStructuralPackageId(context, container);
    const packageRecord = [packageId, context.packageSha256, context.packageSize, context.upstreamPackageId, context.updateId,
      context.upstreamRevision, context.sourceUrl, context.sourceEvidenceSha256, container?.outerSha256 ?? null,
      container?.outerSize ?? null, container?.outerSourceUrl ?? null, container?.outerEvidenceSha256 ?? null, container?.memberName ?? null] as const;
    const present = this.db.prepare('SELECT * FROM packages WHERE id=?').get(packageId);
    if (present && JSON.stringify(Object.values(present)) !== JSON.stringify(packageRecord)) throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting historical package evidence requires explicit reconciliation.');
    if (!present) this.db.prepare('INSERT INTO packages VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...packageRecord);
    return packageId;
  }

  /** Validate the retained target and source closure on the caller's read-only preflight connection. */
  checkRetainedServicingStackAdmission(fromPackageSha256: string, fromSourceEvidenceSha256: string, input: unknown): void {
    sha.parse(fromPackageSha256); sha.parse(fromSourceEvidenceSha256);
    const { manifest } = this.retainedServicingStackTarget(input);
    if (!this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='container_closures'").get()) {
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Servicing-stack member has no unique exact retained closure.');
    }
    this.retainedServicingStackSource(fromPackageSha256, fromSourceEvidenceSha256, manifest);
  }

  /** Admit a retained SSU CAB and its metadata edge without parsing it for artifacts. */
  admitRetainedServicingStack(fromPackageSha256: string, fromSourceEvidenceSha256: string,
    input: unknown, bytes: Buffer): HistoricalDependencyRow {
    sha.parse(fromPackageSha256); sha.parse(fromSourceEvidenceSha256);
    const { manifest, reason } = this.retainedServicingStackTarget(input);
    const { descriptor, context, container } = manifest;
    if (!Buffer.isBuffer(bytes) || bytes.length !== descriptor.size ||
        bytes.subarray(0, 4).toString('ascii') !== 'MSCF' || createHash('sha256').update(bytes).digest('hex') !== descriptor.sha256) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Retained servicing-stack bytes do not match the verified manifest.');
    }
    return this.transaction(() => {
      const fromPackageId = this.retainedServicingStackSource(fromPackageSha256, fromSourceEvidenceSha256, manifest);
      const targetPackageId = this.storeStructuralPackage({
        packageSha256: descriptor.sha256, packageSize: descriptor.size, upstreamPackageId: null, updateId: null,
        upstreamRevision: null, sourceUrl: descriptor.sourceUrl, sourceEvidenceSha256: context.sourceEvidenceSha256,
      }, container);
      return this.storeDependencyEdge(fromPackageSha256, fromSourceEvidenceSha256, {
        type: 'metadata', status: 'corroborated', targetPackageSha256: descriptor.sha256,
        targetSourceEvidenceSha256: context.sourceEvidenceSha256, architecture: context.architecture, build: context.build,
        language: null, branch: context.branch,
        reason,
        evidenceSha256: context.sourceEvidenceSha256,
      }, { fromPackageId, targetPackageId });
    });
  }

  private retainedServicingStackTarget(input: unknown) {
    const manifest = validateHistoricalPackageManifest(input);
    const { descriptor, context } = manifest;
    if (manifest.schemaVersion !== 2 || descriptor.sourceUrl !== manifest.container.outerSourceUrl ||
        descriptor.packageId !== null || descriptor.updateId !== null || descriptor.revision !== null ||
        context.kb === null || context.build === null || !/^\d{5}\.\d{1,6}$/.test(context.build) ||
        !['x64', 'arm64'].includes(context.architecture) ||
        manifest.packageFile.toLowerCase() !== 'ssu-' + context.build + '-' + context.architecture + '.cab') {
      throw new WinbinError('INVALID_INPUT', 'Servicing-stack admission needs exact nested CAB and version identities.');
    }
    return { manifest, reason: retainedServicingStackReason(context.kb) };
  }

  private retainedServicingStackSource(fromPackageSha256: string, fromSourceEvidenceSha256: string,
    { descriptor, container }: HistoricalPackageManifestV2): string {
    const rows = this.db.prepare(`
      SELECT p.id AS package_id FROM packages p JOIN container_closures c ON c.package_id=p.id
        JOIN container_members m ON m.closure_id=c.id
      WHERE p.sha256=? AND p.evidence_sha256=? AND p.container_source_url=?
        AND c.outer_sha256=? AND c.outer_size=? AND c.outer_evidence_sha256=?
        AND m.name=? AND m.bytes=? AND m.sha256=? AND m.disposition='extracted'
      LIMIT 2`).all(fromPackageSha256, fromSourceEvidenceSha256, container.outerSourceUrl,
      container.outerSha256, container.outerSize, container.outerEvidenceSha256,
      container.memberName, descriptor.size, descriptor.sha256) as Array<{ package_id: string }>;
    if (rows.length !== 1) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Servicing-stack member has no unique exact retained closure.');
    return rows[0]!.package_id;
  }

  /** Record one typed package edge; absent targets remain explicit blocked/unresolved nodes. */
  recordDependencyEdge(fromPackageSha256: string, fromSourceEvidenceSha256: string, edge: HistoricalDependencyEdge): HistoricalDependencyRow {
    return this.transaction(() => this.storeDependencyEdge(fromPackageSha256, fromSourceEvidenceSha256, edge));
  }
  private storeDependencyEdge(fromPackageSha256: string, fromSourceEvidenceSha256: string, edge: HistoricalDependencyEdge,
    exactIds?: { fromPackageId: string; targetPackageId?: string | null }): HistoricalDependencyRow {
    sha.parse(fromPackageSha256); sha.parse(fromSourceEvidenceSha256); sha.parse(edge.evidenceSha256);
    if (!['metadata', 'reconstruction', 'installation'].includes(edge.type) || !['declared', 'corroborated', 'blocked', 'unresolved'].includes(edge.status)) throw new WinbinError('INVALID_INPUT', 'Invalid historical dependency edge type or status.');
    for (const value of [edge.reason, edge.architecture, edge.build, edge.language, edge.branch]) if (value !== null) text.parse(value);
    if (edge.targetPackageSha256 !== null) sha.parse(edge.targetPackageSha256);
    if (edge.targetSourceEvidenceSha256 !== null) sha.parse(edge.targetSourceEvidenceSha256);
    if ((edge.targetPackageSha256 === null) !== (edge.targetSourceEvidenceSha256 === null)) throw new WinbinError('INVALID_INPUT', 'Historical dependency target identity is incomplete.');
    const requiresAdmittedTarget = edge.status === 'declared' || edge.status === 'corroborated';
    if (requiresAdmittedTarget && edge.targetPackageSha256 === null) throw new WinbinError('INVALID_INPUT', 'Declared/corroborated dependency requires an exact target identity.');
    const fromRows = exactIds
      ? this.db.prepare('SELECT id FROM packages WHERE id=? AND sha256=? AND evidence_sha256=?').all(exactIds.fromPackageId, fromPackageSha256, fromSourceEvidenceSha256)
      : this.db.prepare('SELECT id FROM packages WHERE sha256=? AND evidence_sha256=?').all(fromPackageSha256, fromSourceEvidenceSha256);
    if (fromRows.length > 1) throw new WinbinError('INTEGRITY_FAILURE', 'Dependency edge source identity is ambiguous; exact package provenance is required.');
    const from = fromRows[0] as { id: string } | undefined;
    if (!from) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Dependency edge has no exact admitted source package.');
    let toPackageId: string | null = null;
    if (edge.targetPackageSha256 !== null && edge.targetSourceEvidenceSha256 !== null) {
      const targetRows = exactIds && exactIds.targetPackageId !== undefined
        ? this.db.prepare('SELECT id FROM packages WHERE id=? AND sha256=? AND evidence_sha256=?').all(exactIds.targetPackageId, edge.targetPackageSha256, edge.targetSourceEvidenceSha256)
        : this.db.prepare('SELECT id FROM packages WHERE sha256=? AND evidence_sha256=?').all(edge.targetPackageSha256, edge.targetSourceEvidenceSha256);
      if (targetRows.length > 1) throw new WinbinError('INTEGRITY_FAILURE', 'Dependency edge target identity is ambiguous; exact package provenance is required.');
      const target = targetRows[0] as { id: string } | undefined;
      if (!target && requiresAdmittedTarget) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Declared/corroborated dependency target is not admitted with exact identity.');
      toPackageId = target?.id ?? null;
    }
    if ((edge.status === 'blocked' || edge.status === 'unresolved') && edge.targetPackageSha256 === null && !edge.reason) throw new WinbinError('INVALID_INPUT', 'Blocked dependency must retain a reason.');
    const identity = {
      type: edge.type, status: edge.status, targetPackageSha256: edge.targetPackageSha256,
      targetSourceEvidenceSha256: edge.targetSourceEvidenceSha256, architecture: edge.architecture,
      build: edge.build, language: edge.language, branch: edge.branch, reason: edge.reason, evidenceSha256: edge.evidenceSha256,
    };
    const fields = Object.values(identity);
    // Look up the stored fields first because a legacy ID may reflect a different caller key order.
    const matches = this.db.prepare(`SELECT * FROM historical_dependencies
      WHERE from_package_id=? AND edge_type=? AND status=? AND target_package_sha256 IS ?
        AND target_source_evidence_sha256 IS ? AND architecture IS ? AND build IS ? AND language IS ?
        AND branch IS ? AND reason=? AND evidence_sha256=? LIMIT 2`).all(from.id, ...fields);
    if (matches.length > 1) throw new WinbinError('INTEGRITY_FAILURE', 'Duplicate historical dependency evidence requires explicit reconciliation.');
    const [prior] = matches;
    const id = prior ? String(prior.id) : hash([from.id, identity]);
    const row = [id, from.id, toPackageId, ...fields];
    const existing = prior ?? this.db.prepare('SELECT * FROM historical_dependencies WHERE id=?').get(id);
    if (existing && JSON.stringify(Object.values(existing)) !== JSON.stringify(row)) throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting dependency evidence requires explicit reconciliation.');
    if (!existing) this.db.prepare('INSERT INTO historical_dependencies VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...row);
    return this.projectDependency(this.db.prepare('SELECT * FROM historical_dependencies WHERE id=?').get(id) as Record<string, unknown>);
  }
  dependenciesForPackage(fromPackageSha256: string, fromSourceEvidenceSha256: string, limit = 16): Array<HistoricalDependencyRow> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 16) throw new WinbinError('INVALID_INPUT', 'Invalid historical dependency query limit.');
    const from = this.dependencySource(fromPackageSha256, fromSourceEvidenceSha256);
    if (!from) return [];
    return (this.db.prepare('SELECT * FROM historical_dependencies WHERE from_package_id=? ORDER BY id LIMIT ?').all(from.id, limit) as Array<Record<string, unknown>>).map(row => this.projectDependency(row));
  }
  /** Read one exact dependency and verify its bound target in the same snapshot. */
  readExactDependency(fromPackageSha256: string, fromSourceEvidenceSha256: string,
    match: HistoricalDependencyMatch): HistoricalDependencyRow | null {
    sha.parse(fromPackageSha256);
    sha.parse(fromSourceEvidenceSha256);
    if (!this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='historical_dependencies'").get()) return null;
    const rows = this.db.prepare(`
      SELECT d.*, t.id AS admitted_target_id, t.sha256 AS admitted_target_sha256,
        t.evidence_sha256 AS admitted_target_evidence_sha256
      FROM historical_dependencies d
      JOIN packages s ON s.id=d.from_package_id
      LEFT JOIN packages t ON t.id=d.to_package_id
      WHERE d.from_package_id=? AND s.sha256=? AND s.evidence_sha256=?
        AND d.to_package_id IS ? AND d.edge_type=? AND d.status=?
        AND d.target_package_sha256 IS ? AND d.target_source_evidence_sha256 IS ?
        AND d.architecture IS ? AND d.build IS ? AND d.language IS ? AND d.branch IS ? AND d.reason=?
      LIMIT 2`).all(match.fromPackageId, fromPackageSha256, fromSourceEvidenceSha256,
      match.toPackageId, match.type, match.status, match.targetPackageSha256,
        match.targetSourceEvidenceSha256, match.architecture, match.build, match.language, match.branch, match.reason) as Array<Record<string, unknown>>;
    if (rows.length > 1) throw new WinbinError('INTEGRITY_FAILURE', 'Exact historical dependency is ambiguous.');
    const [row] = rows;
    if (!row) return null;
    const targetMatches = row.to_package_id === null
      ? row.status === 'blocked' || row.status === 'unresolved'
      : row.admitted_target_id === row.to_package_id &&
        row.admitted_target_sha256 === row.target_package_sha256 &&
        row.admitted_target_evidence_sha256 === row.target_source_evidence_sha256;
    if (!targetMatches) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Recorded historical dependency target no longer matches its admitted identity.');
    }
    return this.projectDependency(row);
  }
  private dependencySource(fromPackageSha256: string, fromSourceEvidenceSha256: string): { id: string } | undefined {
    sha.parse(fromPackageSha256);
    sha.parse(fromSourceEvidenceSha256);
    const rows = this.db.prepare('SELECT id FROM packages WHERE sha256=? AND evidence_sha256=? LIMIT 2').all(fromPackageSha256, fromSourceEvidenceSha256);
    if (rows.length > 1) throw new WinbinError('INTEGRITY_FAILURE', 'Dependency query source identity is ambiguous; exact package provenance is required.');
    return rows[0] as { id: string } | undefined;
  }

  private projectDependency(row: Record<string, unknown>): HistoricalDependencyRow {
    return { id: String(row.id), fromPackageId: String(row.from_package_id), toPackageId: row.to_package_id as string | null, type: row.edge_type as HistoricalDependencyEdgeType, status: row.status as HistoricalDependencyStatus, targetPackageSha256: row.target_package_sha256 as string | null, targetSourceEvidenceSha256: row.target_source_evidence_sha256 as string | null, architecture: row.architecture as string | null, build: row.build as string | null, language: row.language as string | null, branch: row.branch as string | null, reason: String(row.reason), evidenceSha256: String(row.evidence_sha256) };
  }
  hasStructuralExtraction(context: HistoricalStructuralContext): boolean {
    return this.reusableStructuralOutcomes(context) !== null;
  }

  /** Summarize the stored outcomes for a reusable package without promoting partial coverage. */
  reusableStructuralOutcomes(context: HistoricalStructuralContext): {
    observedMembers: number;
    unsupportedMembers: number;
    malformedMembers: number;
    coverage: 'partial';
  } | null {
    validateContainer(context.container ?? null);
    [context.packageSha256, context.sourceEvidenceSha256, context.extractorSha256, context.configurationSha256].forEach(value => sha.parse(value));
    const packageId = historicalStructuralPackageId(context, context.container ?? null);
    const row = this.db.prepare(`SELECT COUNT(*) FILTER (WHERE e.status='complete') AS observedMembers,
      COUNT(*) FILTER (WHERE e.status='unsupported') AS unsupportedMembers,
      COUNT(*) FILTER (WHERE e.status='failed') AS malformedMembers,
      COUNT(*) FILTER (WHERE e.status='complete' AND EXISTS (
        SELECT 1 FROM observations o
        WHERE o.package_id=p.id AND o.artifact_sha256=m.raw_sha256 AND o.filename=m.filename
          AND o.product=? AND o.branch=? AND o.architecture=? AND o.build IS ? AND o.kb IS ?
      )) AS matched
      FROM structural_extractions e
      JOIN structural_members m ON m.id=e.member_id
      JOIN packages p ON p.id=m.package_id
      WHERE p.id=? AND p.sha256=? AND p.size=? AND p.source_url=? AND p.evidence_sha256=?
        AND e.extractor_sha256=? AND e.configuration_sha256=?`).get(
      context.product, context.branch, context.architecture, context.build, context.kb,
      packageId, context.packageSha256, context.packageSize, context.sourceUrl, context.sourceEvidenceSha256,
      context.extractorSha256, context.configurationSha256) as {
        observedMembers: number; unsupportedMembers: number; malformedMembers: number; matched: number;
      };
    const { matched, ...outcomes } = row;
    return outcomes.observedMembers > 0 && matched === outcomes.observedMembers ? { ...outcomes, coverage: 'partial' } : null;
  }
}
