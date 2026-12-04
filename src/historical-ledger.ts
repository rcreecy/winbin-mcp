import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { WinbinError } from './errors.js';
import { z } from 'zod';

const sha = z.string().regex(/^[a-f0-9]{64}$/);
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
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const uuid = z.string().uuid();
const MAX_BYTES = 16 * 1024 * 1024;
const packageKey = (value: HistoricalObservation) => hash([value.packageSha256, value.upstreamPackageId, value.updateId, value.upstreamRevision, value.sourceUrl, value.sourceEvidenceSha256]);
const observationKey = (value: HistoricalObservation) => hash([packageKey(value), value.artifactSha256, value.filename, value.product, value.branch, value.architecture, value.build, value.kb]);

/** Private local construction database, never a consumer shard. One transactional writer, bounded B0 profile.
 * Caller holds an exclusive managed-root lock and validates all ancestor paths before opening. */
export class HistoricalLedger {
  private readonly db: DatabaseSync;
  constructor(path: string) {
    let exists = false;
    try {
      const file = lstatSync(path);
      if (!file.isFile() || file.isSymbolicLink() || file.nlink !== 1 || file.size > MAX_BYTES) throw new WinbinError('INTEGRITY_FAILURE', 'Unsafe historical construction database.');
      exists = true;
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    // No extensions, trusted schema, network share or untrusted published SQLite is admitted here.
    this.db = new DatabaseSync(path, { allowExtension: false });
    try {
      this.db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=0; PRAGMA max_page_count=4096; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;');
      if (exists) {
        const version = this.db.prepare('PRAGMA user_version').get()?.user_version;
        if (version !== 1 || this.db.prepare('PRAGMA application_id').get()?.application_id !== 1463961649 ||
            this.db.prepare('PRAGMA page_size').get()?.page_size !== 4096 || this.db.prepare('PRAGMA quick_check(1)').get()?.quick_check !== 'ok') throw new WinbinError('INCOMPATIBLE_SCHEMA', 'Historical construction schema is incompatible.');
      } else {
        this.db.exec(`BEGIN IMMEDIATE;
          CREATE TABLE packages(id TEXT PRIMARY KEY, sha256 TEXT NOT NULL, size INTEGER NOT NULL, upstream_id TEXT, update_id TEXT, revision TEXT, source_url TEXT NOT NULL, evidence_sha256 TEXT NOT NULL) STRICT;
          CREATE TABLE artifacts(sha256 TEXT PRIMARY KEY, size INTEGER NOT NULL, machine INTEGER NOT NULL, timestamp INTEGER NOT NULL, size_of_image INTEGER NOT NULL, format TEXT NOT NULL) STRICT;
          CREATE TABLE observations(id TEXT PRIMARY KEY, package_id TEXT NOT NULL REFERENCES packages, artifact_sha256 TEXT NOT NULL REFERENCES artifacts, filename TEXT NOT NULL, product TEXT NOT NULL, branch TEXT NOT NULL, architecture TEXT NOT NULL, build TEXT, kb TEXT, association TEXT NOT NULL CHECK(association='package-membership')) STRICT;
          CREATE INDEX observation_lookup ON observations(filename, branch, architecture, id);
          CREATE TABLE extractions(id TEXT PRIMARY KEY, artifact_sha256 TEXT NOT NULL REFERENCES artifacts, extractor_sha256 TEXT NOT NULL, configuration_sha256 TEXT NOT NULL, status TEXT NOT NULL CHECK(status='observed'), deferred TEXT NOT NULL) STRICT;
          CREATE TABLE attempts(id TEXT PRIMARY KEY, input_sha256 TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('running','interrupted','complete')), memory_reserved INTEGER NOT NULL, transient_reserved INTEGER NOT NULL, observation_id TEXT REFERENCES observations) STRICT;
          PRAGMA application_id=1463961649; PRAGMA user_version=1; COMMIT;`);
      }
    } catch (error) { this.db.close(); throw error; }
  }
  close(): void { this.db.close(); }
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
  /** Explicit after confirming the previous process family ended. No TTL or automatic takeover. */
  interrupt(id: string): void {
    uuid.parse(id);
    const result = this.db.prepare("UPDATE attempts SET status='interrupted',memory_reserved=0,transient_reserved=0 WHERE id=? AND status='running'").run(id);
    if (result.changes !== 1) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Historical attempt is not an active reservation.');
  }
  commit(id: string, input: HistoricalObservation): string {
    uuid.parse(id); const value = observation.parse(input);
    const packageId = packageKey(value);
    const packageRecord = [packageId, value.packageSha256, value.packageSize, value.upstreamPackageId, value.updateId, value.upstreamRevision, value.sourceUrl, value.sourceEvidenceSha256] as const;
    const artifactRecord = [value.artifactSha256, value.artifactSize, value.machine, value.timestamp, value.sizeOfImage, value.format] as const;
    const observationId = observationKey(value);
    return this.transaction(() => {
      const attempt = this.db.prepare("SELECT input_sha256 FROM attempts WHERE id=? AND status='running'").get(id);
      if (attempt?.input_sha256 !== value.packageSha256) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Historical attempt input changed.');
      for (const [table, column, key, record] of [['packages', 'id', packageId, packageRecord], ['artifacts', 'sha256', value.artifactSha256, artifactRecord]] as const) {
        const present = this.db.prepare(`SELECT * FROM ${table} WHERE ${column}=?`).get(key);
        if (present && JSON.stringify(Object.values(present)) !== JSON.stringify(record)) throw new WinbinError('INTEGRITY_FAILURE', 'Conflicting historical evidence requires explicit reconciliation.');
        if (!present) this.db.prepare(`INSERT INTO ${table} VALUES(${record.map(() => '?').join(',')})`).run(...record);
      }
      if (Number(this.db.prepare('SELECT count(*) AS n FROM observations').get()!.n) >= 128 && !this.db.prepare('SELECT id FROM observations WHERE id=?').get(observationId)) throw new WinbinError('RESOURCE_LIMIT', 'B0 observation budget exhausted.');
      this.db.prepare('INSERT OR IGNORE INTO observations VALUES(?,?,?,?,?,?,?,?,?,?)').run(observationId, packageId, value.artifactSha256, value.filename, value.product, value.branch, value.architecture, value.build, value.kb, 'package-membership');
      const extractionId = hash([value.artifactSha256, value.extractorSha256, value.configurationSha256]);
      this.db.prepare('INSERT OR IGNORE INTO extractions VALUES(?,?,?,?,?,?)').run(extractionId, value.artifactSha256, value.extractorSha256, value.configurationSha256, 'observed', 'version;sections;imports;exports;debug;signing;ETW;similarity;PDB;types');
      this.db.prepare("UPDATE attempts SET status='complete',observation_id=?,memory_reserved=0,transient_reserved=0 WHERE id=?").run(observationId, id);
      return observationId;
    });
  }
  find(filename: string, branch: string, architecture: string): Array<Record<string, unknown>> {
    text.parse(filename); text.parse(branch); text.parse(architecture);
    return this.db.prepare('SELECT o.*, a.size, a.machine, a.timestamp, a.size_of_image, a.format FROM observations o JOIN artifacts a ON a.sha256=o.artifact_sha256 WHERE filename=? AND branch=? AND architecture=? ORDER BY o.id LIMIT 16').all(filename, branch, architecture);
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
}
