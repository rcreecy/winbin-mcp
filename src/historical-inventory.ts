// H0 discovery only: upstream declarations are not artifact identities or installed state.
import { z } from 'zod';
import { WinbinError } from './errors.js';

const text = z.string().min(1).max(512).regex(/^\P{Cc}+$/u);
const key = z.string().min(1).max(160).regex(/^[a-zA-Z0-9:._-]+$/);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const kb = z.string().regex(/^KB[0-9]{4,10}$/);
const guid = z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

function microsoftUrl(value: string, metadata: boolean): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
        value !== url.href || /%2e|%2f|%5c/i.test(value)) return false;
    if (metadata) {
      if (url.hostname === 'learn.microsoft.com') return /^\/en-us\/windows\/[a-z0-9/-]+$/.test(url.pathname) && !url.search;
      if (url.hostname === 'support.microsoft.com') return /^\/en-us\/[a-zA-Z0-9/-]+$/.test(url.pathname) && !url.search;
      if (url.hostname !== 'www.catalog.update.microsoft.com') return false;
      const name = url.pathname === '/Search.aspx' ? 'q' : url.pathname === '/ScopedViewInline.aspx' ? 'updateid' : null;
      return name !== null && [...url.searchParams.keys()].length === 1 &&
        url.searchParams.has(name) && (url.searchParams.get(name)?.length ?? 0) > 0;
    }
    return ['catalog.sf.dl.delivery.mp.microsoft.com', 'download.windowsupdate.com',
      'catalog.s.download.windowsupdate.com', 'download.microsoft.com'].includes(url.hostname) &&
      /^\/[a-zA-Z0-9/_.-]+\.(cab|msu|psf|esd|wim|iso)$/i.test(url.pathname) && !url.search;
  } catch { return false; }
}

const metadataUrl = z.string().max(2048).refine(value => microsoftUrl(value, true));
const packageUrl = z.string().max(2048).refine(value => microsoftUrl(value, false));
const evidenceSchema = z.object({
  id: key, url: metadataUrl, sha256, bytes: count.max(2 * 1024 * 1024),
  retrievedAt: z.iso.datetime(), parserRevision: key,
  extraction: z.enum(['parsed', 'unsupported', 'truncated']),
  pagination: z.enum(['terminal', 'more', 'unknown']),
}).strict();
const releaseSchema = z.object({
  evidenceId: key, recordId: key, product: text, branch: text,
  build: z.string().regex(/^[0-9]{4,6}(\.[0-9]{1,6})?$/),
  kb, releaseDate: z.iso.date().nullable(),
}).strict();
const digestSchema = z.discriminatedUnion('algorithm', [
  z.object({ algorithm: z.literal('sha1'), value: z.string().regex(/^[a-f0-9]{40}$/),
    semantics: z.enum(['raw-package', 'unknown']) }).strict(),
  z.object({ algorithm: z.literal('sha256'), value: sha256,
    semantics: z.enum(['raw-package', 'unknown']) }).strict(),
]);
const fileSchema = z.object({
  id: key, filename: text.refine(value => !/[\\/]/.test(value)), url: packageUrl.nullable(),
  bytes: count.nullable(), digest: digestSchema.nullable(),
}).strict();
const updateSchema = z.object({
  evidenceId: key, recordId: key, updateId: guid, revision: count.max(1_000_000).nullable(),
  kbs: z.array(kb).max(16), title: text, products: z.array(text).max(32),
  architecture: text.nullable(), packageFiles: z.array(fileSchema).max(128).nullable(),
}).strict();

export const historicalInventorySchema = z.object({
  schemaVersion: z.literal(1), evidence: z.array(evidenceSchema).max(40),
  releases: z.array(releaseSchema).max(1000), updates: z.array(updateSchema).max(1000),
}).strict();
export type HistoricalInventory = z.infer<typeof historicalInventorySchema>;
export type HistoricalEvidence = HistoricalInventory['evidence'][number];
export type HistoricalRelease = HistoricalInventory['releases'][number];
export type HistoricalUpdate = HistoricalInventory['updates'][number];

function invalid(): never { throw new WinbinError('INVALID_INPUT', 'Invalid bounded historical inventory.'); }
function canonical<T>(values: T[]): T[] {
  const unique = new Map(values.map(value => [JSON.stringify(value), value]));
  return [...unique].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, value]) => value);
}

/** Validate a small declarative discovery batch; no network, persistence or promotion. */
export function parseHistoricalInventory(value: unknown): HistoricalInventory {
  try {
    const serialized = JSON.stringify(value);
    if (!serialized || Buffer.byteLength(serialized) > 4 * 1024 * 1024) return invalid();
    const parsed = historicalInventorySchema.safeParse(value);
    if (!parsed.success) return invalid();
    const data = parsed.data;
    const evidence = new Map<string, HistoricalEvidence>();
    for (const entry of data.evidence) {
      const previous = evidence.get(entry.id);
      if (previous && JSON.stringify(previous) !== JSON.stringify(entry)) return invalid();
      evidence.set(entry.id, entry);
    }
    for (const assertion of [...data.releases, ...data.updates]) {
      const source = evidence.get(assertion.evidenceId);
      if (!source || source.extraction === 'unsupported') return invalid();
    }
    return { schemaVersion: 1, evidence: canonical([...evidence.values()]), releases: canonical(data.releases),
      updates: canonical(data.updates.map(update => ({ ...update,
        kbs: canonical(update.kbs), products: canonical(update.products),
        packageFiles: update.packageFiles === null ? null : canonical(update.packageFiles),
      }))) };
  } catch { return invalid(); }
}

function updateKey(update: HistoricalUpdate): string {
  // An unknown revision remains distinct; it is never guessed to be the latest revision.
  return `catalog:${update.updateId}@${update.revision ?? 'unknown'}`;
}

/** Retain competing declarations; shared KB references create links, never identity merges. */
export function reconcileHistoricalInventory(value: unknown) {
  const data = parseHistoricalInventory(value);
  const groups = new Map<string, HistoricalUpdate[]>();
  for (const update of data.updates) {
    const identity = updateKey(update);
    groups.set(identity, [...(groups.get(identity) ?? []), update]);
  }
  const updates = [...groups].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([identity, assertions]) => {
    const conflicts = (['kbs', 'title', 'products', 'architecture', 'packageFiles'] as const).filter(field => {
      // Missing data is incomplete evidence, not a contradictory declaration.
      const known = assertions.map(row => row[field]).filter(value => value !== null);
      return new Set(known.map(value => JSON.stringify(value))).size > 1;
    });
    return { identity, updateId: assertions[0]!.updateId, revision: assertions[0]!.revision, assertions, conflicts };
  });
  const links = data.releases.map(release => ({ evidenceId: release.evidenceId, recordId: release.recordId,
    kb: release.kb, updateIdentities: updates.filter(group => group.assertions.some(row => row.kbs.includes(release.kb)))
      .map(group => group.identity) }));
  const files = canonical(data.updates.flatMap(update => update.packageFiles?.map(file => ({
    updateIdentity: updateKey(update), evidenceId: update.evidenceId, recordId: update.recordId, file,
  })) ?? []));
  return { schemaVersion: 1 as const, evidence: data.evidence, releaseAssertions: data.releases,
    updates, links, packageFileAssertions: files,
    coverage: { releaseAssertions: data.releases.length, updateIdentities: updates.length,
      packageFileAssertions: files.length,
      packageFilesUnobservedUpdates: updates.filter(group => group.assertions.every(row => row.packageFiles === null)).length,
      // Search-page completion cannot establish historical package completeness.
      historicalPackageDenominator: null,
      queries: data.evidence.map(row => ({ evidenceId: row.id, extraction: row.extraction, pagination: row.pagination })),
    }, limitations: ['Upstream declarations only; no acquired package or verified artifact identity.',
      'KB links do not establish package identity, installed state or architecture applicability.',
      'Null file lists, unknown revisions and incomplete queries remain unresolved.'] };
}
