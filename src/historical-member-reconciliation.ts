import { z } from 'zod';
import { admitHistoricalStructuralResult } from './historical-structural.js';
import { validateHistoricalPackageManifest } from './historical-manifest.js';

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const context = z.object({
  product: z.string().min(1).max(512),
  branch: z.string().min(1).max(512),
  architecture: z.string().min(1).max(512),
  kb: z.string().regex(/^KB[0-9]{4,10}$/).nullable(),
}).strict();

export const historicalMemberSizeDeclaration = z.object({
  schemaVersion: z.literal(1),
  evidenceSha256: sha256,
  context,
  packageSha256: sha256.nullable(),
  filename: z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/),
  bytes: z.number().int().nonnegative().max(32 * 1024 * 1024).nullable(),
  representation: z.enum(['cab-member', 'installed-file', 'unspecified']),
}).strict();

/** Compare a vendor size declaration with validated retained structural evidence. */
export function reconcileHistoricalMemberSize(declaration: unknown, manifestInput: unknown, structuralInput: unknown, reportSha256: string) {
  const declared = historicalMemberSizeDeclaration.parse(declaration);
  const manifest = validateHistoricalPackageManifest(manifestInput);
  const result = admitHistoricalStructuralResult(structuralInput, manifest.descriptor, { allowNestedContainer: manifest.schemaVersion === 2 });
  const { product, branch, architecture, kb } = manifest.context;
  const observedContext = { product, branch, architecture, kb };
  const scopeMatches = product === declared.context.product && branch === declared.context.branch &&
    architecture === declared.context.architecture && kb === declared.context.kb;
  const packageMatches = declared.packageSha256 === manifest.descriptor.sha256;
  const observed = result.members.flatMap((member, memberIndex) =>
    member.filename.toLowerCase() === declared.filename.toLowerCase()
      ? [{ memberIndex, bytes: member.rawBytes, directoryBytes: member.declaredBytes, sha256: member.rawSha256, peStatus: member.status }]
      : []);
  const member = observed.length === 1 ? observed[0]! : null;
  const comparableScope = scopeMatches && (declared.packageSha256 === null || packageMatches);
  const deltaBytes = comparableScope && member !== null && declared.bytes !== null ? member.bytes - declared.bytes : null;
  const comparison = deltaBytes === null ? 'unavailable' : deltaBytes === 0 ? 'equal' : 'different';
  const reconciliation = !comparableScope || observed.length > 1 ? 'ambiguous-context'
    : deltaBytes === null ? 'missing-attribute'
    : declared.representation === 'installed-file' ? 'different-representation'
    : !packageMatches || declared.representation === 'unspecified' ? 'ambiguous-context'
    : deltaBytes === 0 ? 'consistent' : 'conflicting';

  return {
    schemaVersion: 1,
    declared: { ...declared, verification: 'vendor-declared' },
    observed: { context: observedContext, packageSha256: manifest.descriptor.sha256, reportSha256: sha256.parse(reportSha256),
      sourceEvidenceSha256: manifest.context.sourceEvidenceSha256, extractionKey: result.extractionKey,
      representation: 'cab-member', verification: 'retained-structural-evidence', members: observed },
    comparison, deltaBytes, reconciliation,
    relationships: { contentIdentity: 'unestablished', installedApplicability: 'unestablished', continuity: 'unestablished' },
  } as const;
}
