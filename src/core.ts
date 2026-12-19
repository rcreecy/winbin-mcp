import { createHash } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { acquireFromSource, safeRoot } from './acquisition.js';
import { WinbinError } from './errors.js';
import { LocalIndex } from './index.js';
import type { SearchQuery } from './index.js';
import { knownCandidate, knownSource, packageIdentity } from './package-source.js';
import { researchContext } from './research.js';
import { HistoricalLedger } from './historical-ledger.js';
import { buildCatalogReconstructionManifest, buildHistoricalReconstructionManifest, buildPortableHistoricalComparisonManifest, debugComparisonImplementation, historicalComparisonImplementation, historicalComparisonObservationSchema, historicalComparisonQuerySchema, historicalObservationCursorSchema, historicalObservationQuerySchema } from './historical-comparison.js';

export const toolNames = ['search_artifacts', 'resolve_artifact', 'acquire_artifact', 'get_index_status', 'get_index_coverage', 'historical_compare', 'historical_reconstruction', 'historical_observations'] as const;
export type ToolName = typeof toolNames[number];
export const maxToolResponseBytes = 65_000;

export class Core {
  private acquiring = false;
  constructor(readonly index: LocalIndex, private readonly root: string, private readonly historical: HistoricalLedger | WinbinError | null = null) {}
  close(): void { this.index.close(); if (this.historical instanceof HistoricalLedger) this.historical.close(); }

  private requireHistorical(): HistoricalLedger {
    if (this.historical instanceof WinbinError) throw this.historical;
    if (!this.historical) throw new WinbinError('UNSUPPORTED', 'No local historical corpus is available.');
    return this.historical;
  }

  citation() { return researchContext(this.index.status().snapshotId); }

  async seed() {
    const candidate = await knownCandidate(this.root);
    return this.index.ingest({ sourceId: packageIdentity.url, recordId: candidate.filename,
      packageSha256: packageIdentity.sha256, updateId: packageIdentity.updateId,
      kb: packageIdentity.kb, filename: candidate.filename, content: candidate.expected, classification: 'observed' });
  }

  async execute(tool: string, value: unknown = {}) {
    try {
      if (!value || typeof value !== 'object' || Array.isArray(value) || Buffer.byteLength(JSON.stringify(value)) > 8192) {
        throw new WinbinError('INVALID_INPUT', 'Expected a bounded input object');
      }
      const args = value as Record<string, unknown>;
      let result: unknown;
      switch (tool) {
        case 'search_artifacts': result = this.index.search(args as SearchQuery); break;
        case 'resolve_artifact': result = this.index.resolve(args as SearchQuery); break;
        case 'get_index_status':
        case 'get_index_coverage':
          if (Object.keys(args).length) throw new WinbinError('INVALID_INPUT', 'This tool takes no arguments');
          result = tool === 'get_index_status' ? this.index.status() : this.index.coverage();
          break;
        case 'historical_reconstruction': {
          const associationId = args.catalogAssociationId;
          if (Object.keys(args).some(key => key !== 'pairId' && key !== 'catalogAssociationId') ||
              typeof args.pairId !== 'string' || !/^[a-f0-9]{64}$/.test(args.pairId) ||
              (associationId !== undefined && (typeof associationId !== 'string' || !/^[a-f0-9]{64}$/.test(associationId)))) {
            throw new WinbinError('INVALID_INPUT', 'Expected an exact reconstruction pair ID and optional exact Catalog association ID.');
          }
          const historical = this.requireHistorical();
          const pair = historical.reconstructionPair(args.pairId);
          if (!pair) throw new WinbinError('NO_MATCH', 'No admitted reconstruction has that pair ID.');
          const reconstruction = buildHistoricalReconstructionManifest(args.pairId, pair);
          let manifest: ReturnType<typeof buildHistoricalReconstructionManifest> | ReturnType<typeof buildCatalogReconstructionManifest> = reconstruction;
          if (associationId !== undefined) {
            const association = historical.readCatalogAssociation(args.pairId, associationId);
            if (!association) throw new WinbinError('NO_MATCH', 'No admitted Catalog association has that pair and association ID.');
            manifest = buildCatalogReconstructionManifest(associationId, association, reconstruction);
          }
          result = { snapshotId: manifest.snapshotId, manifest };
          break;
        }
        case 'historical_observations': {
          const parsed = historicalObservationQuerySchema.safeParse(args);
          if (!parsed.success) throw new WinbinError('INVALID_INPUT', 'Expected a bounded historical observation query');
          const { filename, product, architecture, branch, limit = 16 } = parsed.data;
          const query = { filename, product, architecture, branch, limit };
          const queryKey = createHash('sha256').update(JSON.stringify(query)).digest('hex');
          let cursor: { snapshot: string; query: string; last: string } | null = null;
          if (parsed.data.cursor !== undefined) {
            try {
              cursor = historicalObservationCursorSchema.parse(JSON.parse(Buffer.from(parsed.data.cursor, 'base64url').toString('utf8')));
            } catch { throw new WinbinError('INVALID_INPUT', 'Invalid historical observation cursor'); }
            if (cursor.query !== queryKey) throw new WinbinError('INVALID_INPUT', 'Cursor does not match the historical observation query');
          }
          const { rows, truncated, summary, scopeSnapshotId } = this.requireHistorical().readObservations(query, cursor?.last ?? null);
          if (parsed.data.snapshot !== undefined && parsed.data.snapshot !== scopeSnapshotId) {
            throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Requested historical observation scope is unavailable');
          }
          if (cursor && cursor.snapshot !== scopeSnapshotId) throw new WinbinError('INVALID_INPUT', 'Cursor does not match the current historical observation scope');
          const validated = historicalComparisonObservationSchema.array().safeParse(rows);
          if (!validated.success || validated.data.some(row => !/^[a-f0-9]{64}$/.test(row.observationId))) {
            throw new WinbinError('INTEGRITY_FAILURE', 'Historical observation evidence is invalid');
          }
          const observations = validated.data;
          const coverage = { state: 'processed_partial', corpusPackageCount: summary.packages, corpusObservationCount: summary.observations,
            returnedObservationCount: observations.length, returnedArtifactCount: new Set(observations.map(row => row.artifactSha256)).size,
            limitApplied: limit, truncated, denominator: null,
            limitations: ['Historical package completeness is partial.', 'Package membership does not establish installed applicability or continuity.', 'Retrieval time is unavailable from the local ledger.'] };
          const snapshotId = `historical:${createHash('sha256').update(JSON.stringify({ implementation: 'historical-observations-v1', query, coverage, observations })).digest('hex')}`;
          const nextCursor = truncated && observations.length > 0
            ? Buffer.from(JSON.stringify({ snapshot: scopeSnapshotId, query: queryKey, last: observations.at(-1)!.observationId })).toString('base64url') : null;
          result = { snapshotId, scopeSnapshotId, query, observations, nextCursor, retrievalTime: null, coverage };
          break;
        }
        case 'historical_compare': {
          const parsed = historicalComparisonQuerySchema.safeParse(args);
          if (!parsed.success) throw new WinbinError('INVALID_INPUT', 'Expected a bounded historical comparison query');
          const historical = this.requireHistorical();
          const { filename, product, architecture, branch, limit: limitApplied = 16 } = parsed.data;
          const query = { filename, product, architecture, branch, limit: limitApplied };
          const { pairs, summary, debugIdentities } = historical.readPortableComparison(query);
          const implementation = debugIdentities.length > 0 ? debugComparisonImplementation : historicalComparisonImplementation;
          const source = 'historical-ledger-read-v1';
          const artifactCount = new Set(pairs.flatMap(pair => [pair.left.artifactSha256, pair.right.artifactSha256])).size;
          const limitations = ['Historical package completeness is partial.', 'Continuity and servicing-state relationships remain unresolved.', 'Retrieval time is unavailable from the local ledger.'];
          const coverage = { state: 'processed_partial', packageCount: summary.packages, artifactCount, observationCount: summary.observations,
            returnedPairCount: pairs.length, limitApplied, denominator: null, limitations };
          const snapshotId = `historical:${createHash('sha256').update(JSON.stringify({ implementation, source, summary, query, coverage, pairs, ...(debugIdentities.length > 0 ? { debugIdentities } : {}) })).digest('hex')}`;
          const manifest = buildPortableHistoricalComparisonManifest(snapshotId.slice('historical:'.length), query, pairs, debugIdentities);
          result = { snapshotId, query, pairs, manifest, retrievalTime: null, coverage };
          break;
        }
        case 'acquire_artifact': {
          if (Object.keys(args).some(key => !['candidateId', 'snapshot'].includes(key)) ||
              typeof args.candidateId !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(args.candidateId) ||
              (args.snapshot !== undefined && typeof args.snapshot !== 'string')) {
            throw new WinbinError('INVALID_INPUT', 'Select a stable content candidate; no URL or path inputs supported');
          }
          if (this.acquiring) throw new WinbinError('RESOURCE_LIMIT', 'Another acquisition is in progress');
          this.acquiring = true;
          try {
            const resolved = this.index.resolve({ sha256: args.candidateId.slice(7),
              ...(typeof args.snapshot === 'string' ? { snapshot: args.snapshot } : {}) });
            const observation = resolved.candidate.observations.find(item => item.packageSha256 === packageIdentity.sha256 &&
              item.filename === 'compatctrl.dll' && item.classification === 'observed');
            if (!observation || !resolved.candidate.expected) throw new WinbinError('UNSUPPORTED', 'No supported acquisition source');
            const candidate = { id: resolved.candidate.id, filename: observation.filename,
              expected: resolved.candidate.expected, packageSha256: observation.packageSha256 };
            const acquired = await acquireFromSource(candidate, join(this.root, 'artifacts-v1'), knownSource(candidate, this.root));
            result = { candidateId: acquired.candidateId, path: acquired.path, sha256: acquired.sha256,
              provider: acquired.provider, origin: acquired.origin, cacheHit: acquired.cacheHit,
              acquiredAt: acquired.acquiredAt, checkedAt: acquired.checkedAt, checks: acquired.checks,
              expectedEvidence: acquired.expectedEvidence, snapshotId: resolved.snapshotId };
          } finally { this.acquiring = false; }
          break;
        }
        default: throw new WinbinError('UNSUPPORTED', 'Unknown tool');
      }
      const response = { ok: true as const, result };
      if (Buffer.byteLength(JSON.stringify(response)) > maxToolResponseBytes) {
        throw new WinbinError('RESOURCE_LIMIT', 'Response exceeds tool budget');
      }
      return response;
    } catch (error) {
      const safe = error instanceof WinbinError ? error : new WinbinError('INTERNAL', 'Local operation failed');
      const response = { ok: false as const, error: safe.toJSON() };
      if (Buffer.byteLength(JSON.stringify(response)) > maxToolResponseBytes) {
        return { ok: false as const, error: new WinbinError('RESOURCE_LIMIT', 'Response exceeds tool budget').toJSON() };
      }
      return response;
    }
  }
}

export async function openCore(root: string): Promise<Core> {
  const directory = await safeRoot(root);
  const path = join(directory, 'index.sqlite');
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 8 * 1024 * 1024) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Unsafe local index');
    }
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const index = new LocalIndex(path);
  const historicalPath = join(directory, 'historical.sqlite');
  let historical: HistoricalLedger | WinbinError | null = null;
  try {
    const stat = await lstat(historicalPath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new WinbinError('INTEGRITY_FAILURE', 'Unsafe historical index.');
    historical = new HistoricalLedger(historicalPath, { readOnly: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      historical = error instanceof WinbinError ? error : new WinbinError('INTEGRITY_FAILURE', 'Local historical corpus could not be opened safely.');
    }
  }
  return new Core(index, directory, historical);
}
