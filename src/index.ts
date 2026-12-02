import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { validateCandidate } from './acquisition.js';
import { WinbinError } from './errors.js';
import type { PeObservation } from './pe.js';

const MAX_ROWS = 1000;
const MAX_RESPONSE_BYTES = 64 * 1024;
const HASH = /^[a-f0-9]{64}$/;
const FILENAME = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,127}\.(dll|exe|sys)$/i;
const TABLES = [
  'CREATE TABLE artifacts (sha256 TEXT PRIMARY KEY NOT NULL)',
  'CREATE TABLE observations (version TEXT PRIMARY KEY NOT NULL, source_id TEXT NOT NULL, record_id TEXT NOT NULL, artifact_sha256 TEXT REFERENCES artifacts(sha256), payload TEXT NOT NULL)',
];

export interface IndexObservation {
  sourceId: string;
  recordId: string;
  packageSha256: string;
  updateId: string;
  kb: string;
  filename: string;
  content: PeObservation | null;
  classification: 'observed' | 'declared' | 'unresolved';
}
export interface SearchQuery {
  filename?: string;
  sha256?: string;
  architecture?: number;
  limit?: number;
  cursor?: string;
  snapshot?: string;
}
export interface IndexedEvidence extends IndexObservation {
  fieldEvidence: {
    'content.sha256': IndexObservation['classification'];
    'content.machine': IndexObservation['classification'];
    'content.timestamp': IndexObservation['classification'];
    'content.sizeOfImage': IndexObservation['classification'];
    'content.format': IndexObservation['classification'];
    packageAssociation: 'declared';
    packageSha256: 'declared';
    updateId: 'declared';
    kb: 'declared';
  };
  evidenceObservedAt: null;
  evidenceRetrievedAt: null;
}
export interface IndexCandidate {
  id: string;
  filename: string;
  expected: PeObservation | null;
  observations: IndexedEvidence[];
}
export interface IndexCoverage {
  scope: 'locally observed packages';
  denominator: null;
  state: 'processed partial';
  packages: number;
  contentIdentities: number;
  provisionalIdentities: number;
  observations: number;
  gaps: string[];
}
export interface SearchResult {
  snapshotId: string;
  candidates: IndexCandidate[];
  nextCursor: string | null;
  coverage: IndexCoverage;
}
interface StoredObservation { version: string; observation: IndexObservation }
interface NormalizedQuery {
  filename: string | null;
  sha256: string | null;
  architecture: number | null;
  limit: number;
  cursor: string | null;
  snapshot: string | null;
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
function invalid(message: string): never { throw new WinbinError('INVALID_INPUT', message); }
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function bounded<T>(value: T): T {
  if (Buffer.byteLength(JSON.stringify(value)) > MAX_RESPONSE_BYTES) {
    throw new WinbinError('RESOURCE_LIMIT', 'Index response exceeds 64 KiB.');
  }
  return value;
}
function text(value: unknown): value is string {
  // Control code points are deliberately rejected from persisted source identities.
  // eslint-disable-next-line no-control-regex
  return typeof value === 'string' && value.length > 0 && value.length <= 255 && !/[\u0000-\u001f\u007f\ud800-\udfff]/u.test(value);
}
function normalizeObservation(value: unknown): IndexObservation {
  const keys = ['sourceId', 'recordId', 'packageSha256', 'updateId', 'kb', 'filename', 'content', 'classification'];
  if (!record(value) || Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))) {
    return invalid('Invalid index observation fields.');
  }
  if (!['sourceId', 'recordId', 'updateId', 'kb', 'filename'].every(key => text(value[key])) ||
      typeof value.packageSha256 !== 'string' || !HASH.test(value.packageSha256) ||
      typeof value.filename !== 'string' || !FILENAME.test(value.filename) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(value.filename) ||
      !['observed', 'declared', 'unresolved'].includes(value.classification as string)) {
    return invalid('Invalid bounded index observation.');
  }
  let content: PeObservation | null = null;
  if (value.content !== null) {
    const fields = ['sha256', 'machine', 'timestamp', 'sizeOfImage', 'format'];
    if (!record(value.content) || Object.keys(value.content).length !== fields.length ||
        !fields.every(key => Object.hasOwn(value.content as Record<string, unknown>, key))) return invalid('Invalid PE observation fields.');
    const pe = value.content as unknown as PeObservation;
    validateCandidate({ id: `sha256:${pe.sha256}`, filename: value.filename, expected: pe, packageSha256: value.packageSha256 });
    content = { sha256: pe.sha256, machine: pe.machine, timestamp: pe.timestamp, sizeOfImage: pe.sizeOfImage, format: pe.format };
  }
  return {
    sourceId: value.sourceId as string, recordId: value.recordId as string, packageSha256: value.packageSha256,
    updateId: value.updateId as string, kb: value.kb as string, filename: value.filename,
    content, classification: value.classification as IndexObservation['classification'],
  };
}
function normalizeQuery(value: unknown): NormalizedQuery {
  if (!record(value)) return invalid('Index query must be an object.');
  const allowed = ['filename', 'sha256', 'architecture', 'limit', 'cursor', 'snapshot'];
  if (Object.keys(value).some(key => !allowed.includes(key))) throw new WinbinError('UNSUPPORTED', 'Unsupported index filter.');
  if (Object.values(value).some(item => item === undefined)) return invalid('Index query fields cannot be undefined.');
  if (Object.hasOwn(value, 'filename') && (typeof value.filename !== 'string' || !FILENAME.test(value.filename))) return invalid('Invalid filename filter.');
  if (Object.hasOwn(value, 'sha256') && (typeof value.sha256 !== 'string' || !HASH.test(value.sha256))) return invalid('Invalid SHA-256 filter.');
  if (Object.hasOwn(value, 'architecture') && (!Number.isInteger(value.architecture) || (value.architecture as number) < 0 || (value.architecture as number) > 65535)) return invalid('Invalid architecture filter.');
  if (Object.hasOwn(value, 'limit') && (!Number.isInteger(value.limit) || (value.limit as number) < 1 || (value.limit as number) > 100)) return invalid('Page limit must be between 1 and 100.');
  if (Object.hasOwn(value, 'snapshot') && (typeof value.snapshot !== 'string' || !/^local:[a-f0-9]{64}$/.test(value.snapshot))) return invalid('Invalid local snapshot.');
  if (Object.hasOwn(value, 'cursor') && (typeof value.cursor !== 'string' || value.cursor.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(value.cursor))) return invalid('Invalid index cursor.');
  return {
    filename: typeof value.filename === 'string' ? value.filename.toLowerCase() : null,
    sha256: (value.sha256 as string | undefined) ?? null, architecture: (value.architecture as number | undefined) ?? null,
    limit: (value.limit as number | undefined) ?? 25, cursor: (value.cursor as string | undefined) ?? null,
    snapshot: (value.snapshot as string | undefined) ?? null,
  };
}
function candidateId(observation: IndexObservation): string {
  return observedHash(observation) ? `sha256:${observation.content!.sha256}`
    : `provisional:${digest(JSON.stringify([observation.sourceId, observation.recordId]))}`;
}
function observedHash(observation: IndexObservation): string | null {
  return observation.classification === 'observed' ? observation.content?.sha256 ?? null : null;
}
function evidence(observation: IndexObservation): IndexedEvidence {
  const classification = observation.content === null ? 'unresolved' : observation.classification;
  return { ...observation, fieldEvidence: {
    'content.sha256': classification, 'content.machine': classification, 'content.timestamp': classification,
    'content.sizeOfImage': classification, 'content.format': classification,
    packageAssociation: 'declared', packageSha256: 'declared', updateId: 'declared', kb: 'declared',
  }, evidenceObservedAt: null, evidenceRetrievedAt: null };
}
function snapshotId(rows: StoredObservation[]): string {
  return `local:${digest(JSON.stringify(rows.map(row => row.version)))}`;
}
function candidates(rows: StoredObservation[]): IndexCandidate[] {
  const groups = new Map<string, IndexCandidate>();
  for (const { observation } of rows) {
    const id = candidateId(observation);
    const existing = groups.get(id);
    if (existing) {
      existing.observations.push(evidence(observation));
      if (JSON.stringify(existing.expected) !== JSON.stringify(observation.content)) existing.expected = null;
    } else groups.set(id, { id, filename: observation.filename,
      expected: observedHash(observation) ? observation.content : null, observations: [evidence(observation)] });
  }
  return [...groups.values()].sort((a, b) => a.id.localeCompare(b.id, 'en'));
}
function coverage(rows: StoredObservation[], groups: IndexCandidate[]): IndexCoverage {
  return {
    scope: 'locally observed packages', denominator: null, state: 'processed partial',
    packages: new Set(rows.map(row => row.observation.packageSha256)).size,
    contentIdentities: groups.filter(candidate => candidate.id.startsWith('sha256:')).length,
    provisionalIdentities: groups.filter(candidate => candidate.id.startsWith('provisional:')).length,
    observations: rows.length,
    gaps: ['Global Windows file denominator is unknown.', 'Package extraction completeness and upstream freshness are not established.'],
  };
}

/** Small user-owned local index. Remote database import and synchronization are unsupported. */
export class LocalIndex {
  private readonly db!: DatabaseSync;
  private readonly readOnly!: boolean;
  constructor(path: string, options: { readOnly?: boolean } = {}) {
    if (typeof path !== 'string' || path.length === 0) return invalid('Invalid local index path.');
    if (!record(options) || Object.keys(options).some(key => key !== 'readOnly') ||
        (Object.hasOwn(options, 'readOnly') && typeof options.readOnly !== 'boolean')) return invalid('Invalid local index options.');
    this.readOnly = options.readOnly ?? false;
    this.db = new DatabaseSync(path, { readOnly: this.readOnly, allowExtension: false, timeout: 1000 });
    try {
      this.db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON;');
      const existing = this.db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*' ORDER BY name").all();
      const version = this.db.prepare('PRAGMA user_version').get()?.user_version;
      if (existing.length === 0 && version === 0) {
        if (this.readOnly) throw new WinbinError('INCOMPATIBLE_SCHEMA', 'Read-only index has no supported schema.');
        this.db.exec('BEGIN IMMEDIATE');
        try { for (const sql of TABLES) this.db.exec(sql); this.db.exec('PRAGMA user_version=1; COMMIT'); }
        catch (error) { this.db.exec('ROLLBACK'); throw error; }
      }
      const schema = this.db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*' ORDER BY name").all();
      const valid = schema.length === TABLES.length && schema.every((entry, index) =>
        entry.type === 'table' && entry.name === ['artifacts', 'observations'][index] && entry.sql === TABLES[index]);
      if (!valid || this.db.prepare('PRAGMA user_version').get()?.user_version !== 1) {
        throw new WinbinError('INCOMPATIBLE_SCHEMA', 'Local index schema is unsupported.');
      }
      this.rows();
    } catch (error) { this.db.close(); throw error; }
  }
  close(): void { this.db.close(); }

  private rows(): StoredObservation[] {
    const rows = this.db.prepare(`SELECT
      CASE WHEN length(CAST(version AS BLOB)) = 64 THEN version ELSE NULL END AS version,
      CASE WHEN length(CAST(source_id AS BLOB)) <= 1020 THEN source_id ELSE NULL END AS source_id,
      CASE WHEN length(CAST(record_id AS BLOB)) <= 1020 THEN record_id ELSE NULL END AS record_id,
      CASE WHEN artifact_sha256 IS NULL OR length(CAST(artifact_sha256 AS BLOB)) = 64 THEN artifact_sha256 ELSE '' END AS artifact_sha256,
      CASE WHEN length(CAST(payload AS BLOB)) <= 8192 THEN payload ELSE NULL END AS payload
      FROM observations ORDER BY version LIMIT 1001`).all();
    if (rows.length > MAX_ROWS) throw new WinbinError('RESOURCE_LIMIT', 'Local index exceeds 1000 observations.');
    return rows.map(row => {
      if (typeof row.payload !== 'string') throw new WinbinError('INTEGRITY_FAILURE', 'Local observation payload is oversized or invalid.');
      let observation: IndexObservation;
      try { observation = normalizeObservation(JSON.parse(row.payload)); }
      catch { throw new WinbinError('INTEGRITY_FAILURE', 'Local observation payload is invalid.'); }
      if (JSON.stringify(observation) !== row.payload || digest(row.payload) !== row.version ||
          observation.sourceId !== row.source_id || observation.recordId !== row.record_id ||
          observedHash(observation) !== row.artifact_sha256) {
        throw new WinbinError('INTEGRITY_FAILURE', 'Local observation identity is inconsistent.');
      }
      return { version: row.version as string, observation };
    });
  }

  ingest(value: IndexObservation) {
    if (this.readOnly) throw new WinbinError('UNSUPPORTED', 'Read-only index cannot ingest observations.');
    const observation = normalizeObservation(value);
    const payload = JSON.stringify(observation);
    const version = digest(payload);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const before = this.rows();
      const identical = before.some(row => row.version === version);
      if (!identical && before.length >= MAX_ROWS) throw new WinbinError('RESOURCE_LIMIT', 'Local index exceeds 1000 observations.');
      const conflict = before.some(row => row.observation.sourceId === observation.sourceId && row.observation.recordId === observation.recordId && row.version !== version);
      if (!identical) {
        const artifactHash = observedHash(observation);
        if (artifactHash) this.db.prepare('INSERT OR IGNORE INTO artifacts (sha256) VALUES (?)').run(artifactHash);
        this.db.prepare('INSERT INTO observations (version, source_id, record_id, artifact_sha256, payload) VALUES (?, ?, ?, ?, ?)')
          .run(version, observation.sourceId, observation.recordId, artifactHash, payload);
      }
      const snapshot = snapshotId(this.rows());
      this.db.exec('COMMIT');
      return { inserted: !identical, observationId: version, snapshotId: snapshot, conflict };
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  search(value: SearchQuery = {}): SearchResult {
    const query = normalizeQuery(value);
    const rows = this.rows();
    const snapshot = snapshotId(rows);
    if (query.snapshot !== null && query.snapshot !== snapshot) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Requested local snapshot is unavailable.');
    const queryKey = digest(JSON.stringify([query.filename, query.sha256, query.architecture, query.limit]));
    let last: string | null = null;
    if (query.cursor !== null) {
      try {
        const decoded: unknown = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8'));
        if (!record(decoded) || Object.keys(decoded).length !== 3 || decoded.snapshot !== snapshot || decoded.query !== queryKey ||
            typeof decoded.last !== 'string' || !/^(sha256|provisional):[a-f0-9]{64}$/.test(decoded.last)) throw new Error();
        last = decoded.last;
      } catch { throw new WinbinError('INVALID_INPUT', 'Cursor does not match the query and current snapshot.'); }
    }
    const all = candidates(rows);
    const matches = all.filter(candidate => candidate.observations.some(observation =>
      (query.filename === null || observation.filename.toLowerCase() === query.filename) &&
      (query.sha256 === null || observation.content?.sha256 === query.sha256) &&
      (query.architecture === null || observation.content?.machine === query.architecture)));
    if (last !== null && !matches.some(candidate => candidate.id === last)) return invalid('Cursor candidate is unavailable.');
    const remaining = matches.filter(candidate => last === null || candidate.id.localeCompare(last, 'en') > 0);
    const page = remaining.slice(0, query.limit);
    // Present the filename that matched the query, while preserving every observation.
    const selected = page.map(candidate => ({ ...candidate,
      filename: candidate.observations.find(observation => query.filename === null || observation.filename.toLowerCase() === query.filename)!.filename,
    }));
    const finalId = page.at(-1)?.id;
    const nextCursor = remaining.length > query.limit && finalId
      ? Buffer.from(JSON.stringify({ snapshot, query: queryKey, last: finalId })).toString('base64url') : null;
    return bounded({ snapshotId: snapshot, candidates: selected, nextCursor, coverage: coverage(rows, all) });
  }

  resolve(value: SearchQuery = {}) {
    const query = normalizeQuery(value);
    if (query.cursor !== null) return invalid('Resolution does not accept pagination cursors.');
    const result = this.search({ ...value, limit: 2 });
    if (result.candidates.length === 0) throw new WinbinError('NO_MATCH', 'No candidate exists in the searched local observations.');
    if (result.candidates.length !== 1 || result.nextCursor !== null) throw new WinbinError('AMBIGUOUS', 'Multiple local candidates match; select an exact identity.', {
      snapshotId: result.snapshotId,
      candidates: result.candidates.map(candidate => ({ id: candidate.id, filename: candidate.filename })),
      nextCursor: result.nextCursor, pageLimit: 2,
    });
    const candidate = result.candidates[0]!;
    if (candidate.expected === null) throw new WinbinError('INCOMPLETE_IDENTITY', 'Candidate is provisional or contains conflicting PE evidence.');
    return bounded({ snapshotId: result.snapshotId, candidate, coverage: result.coverage });
  }

  status() {
    const rows = this.rows();
    const groups = candidates(rows);
    return bounded({ schemaVersion: 1, snapshotId: snapshotId(rows), observationCount: rows.length,
      artifactCount: groups.filter(candidate => candidate.id.startsWith('sha256:')).length,
      provisionalCount: groups.filter(candidate => candidate.id.startsWith('provisional:')).length,
      synchronization: 'unsupported', coverage: coverage(rows, groups) });
  }
  coverage(): IndexCoverage {
    const rows = this.rows();
    return bounded(coverage(rows, candidates(rows)));
  }
}



