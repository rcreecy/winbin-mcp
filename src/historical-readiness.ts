import { z } from 'zod';
import type { HistoricalDependencyRow } from './historical-ledger.js';

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const text = z.string().min(1).max(512);
const dependency = z.object({
  id: sha256, fromPackageId: sha256, toPackageId: sha256.nullable(),
  type: z.enum(['metadata', 'reconstruction', 'installation']),
  status: z.enum(['declared', 'corroborated', 'blocked', 'unresolved']),
  targetPackageSha256: sha256.nullable(), targetSourceEvidenceSha256: sha256.nullable(),
  architecture: text.nullable(), build: text.nullable(), language: text.nullable(), branch: text.nullable(),
  reason: text, evidenceSha256: sha256,
}).strict();

export type HistoricalDependencyGap =
  | 'target-identity-missing' | 'target-not-admitted' | 'target-binding-conflict'
  | 'declaration-only' | 'dependency-blocked' | 'dependency-unresolved' | 'status-conflict';
export interface HistoricalDependencyReadiness {
  evidence: HistoricalDependencyRow;
  gaps: Array<HistoricalDependencyGap>;
}
export interface HistoricalReadiness {
  schemaVersion: 1;
  packageId: string;
  scope: 'supplied-dependency-rows';
  dependencyCoverage: 'unproven';
  continuity: 'unqualified';
  gaps: Array<'dependency-evidence-missing' | 'dependency-window-at-limit' | 'dependency-coverage-unproven' | 'continuity-unqualified'>;
  dependencies: Array<HistoricalDependencyReadiness>;
}

/** Project one exact admitted package's dependenciesForPackage result without I/O or promotion.
 * The ledger query returns at most 16 rows and has no total/closure proof. Even an empty or
 * fully corroborated window cannot establish complete prerequisites or component continuity.
 * Conflicting assertions are retained together; there is no latest-wins or automatic repair.
 */
export function projectHistoricalReadiness(packageId: string, rows: ReadonlyArray<HistoricalDependencyRow>): HistoricalReadiness {
  sha256.parse(packageId);
  const parsed = z.array(dependency).max(16).parse(rows);
  const ids = new Set<string>();
  for (const row of parsed) {
    if (row.fromPackageId !== packageId) throw new Error('Historical readiness source package does not match the dependency row.');
    if (ids.has(row.id)) throw new Error('Historical readiness dependency IDs must be unique.');
    ids.add(row.id);
    if ((row.targetPackageSha256 === null) !== (row.targetSourceEvidenceSha256 === null)) {
      throw new Error('Historical readiness target identity is incomplete.');
    }
  }
  parsed.sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
  const dependencies = parsed.map((row): HistoricalDependencyReadiness => {
    const gaps = new Set<HistoricalDependencyGap>();
    if (row.targetPackageSha256 === null) gaps.add('target-identity-missing');
    if (row.toPackageId === null) gaps.add('target-not-admitted');
    if (row.toPackageId !== null && row.targetPackageSha256 === null) gaps.add('target-binding-conflict');
    if (row.status === 'declared') gaps.add('declaration-only');
    if (row.status === 'blocked') gaps.add('dependency-blocked');
    if (row.status === 'unresolved') gaps.add('dependency-unresolved');
    for (const other of parsed) {
      // An unknown target is not an identity: do not merge two missing prerequisites.
      if (row.targetPackageSha256 === null || other.id === row.id) continue;
      const sameIdentity = row.targetPackageSha256 === other.targetPackageSha256 &&
        row.targetSourceEvidenceSha256 === other.targetSourceEvidenceSha256;
      if ((sameIdentity && row.toPackageId !== other.toPackageId) ||
          (row.toPackageId !== null && row.toPackageId === other.toPackageId && !sameIdentity)) {
        gaps.add('target-binding-conflict');
      }
      if (sameIdentity && row.type === other.type && row.architecture === other.architecture &&
          row.build === other.build && row.language === other.language && row.branch === other.branch &&
          row.status !== other.status) gaps.add('status-conflict');
    }
    return { evidence: row, gaps: [...gaps].sort() };
  });
  const gaps: HistoricalReadiness['gaps'] = ['dependency-coverage-unproven', 'continuity-unqualified'];
  if (parsed.length === 0) gaps.push('dependency-evidence-missing');
  if (parsed.length === 16) gaps.push('dependency-window-at-limit');
  return { schemaVersion: 1, packageId, scope: 'supplied-dependency-rows', dependencyCoverage: 'unproven',
    continuity: 'unqualified', gaps: gaps.sort(), dependencies };
}
