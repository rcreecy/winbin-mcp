import { z } from 'zod';

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const count = z.number().int().min(0).max(128);

export const historicalAssemblyManifestResult = z.object({
  packageSha256: sha256,
  packageBytes: z.number().int().positive().max(10_000_000),
  sourceEvidenceSha256: sha256,
  memberName: z.string().max(128).regex(/^replacementmanifests[\\/][A-Za-z0-9][A-Za-z0-9_.-]*\.man$/),
  memberSha256: sha256,
  memberBytes: z.number().int().positive().max(4096),
  extractorSha256: sha256,
  configurationSha256: sha256,
  projection: z.object({
    namespace: z.enum(['urn:schemas-microsoft-com:asm.v1', 'urn:schemas-microsoft-com:asm.v3']),
    elementCount: count.min(1),
    maximumDepth: z.number().int().min(1).max(16),
    identityDeclarations: count.min(1),
    providerElements: count,
  }).strict().refine(projection => projection.maximumDepth <= projection.elementCount &&
    projection.identityDeclarations + projection.providerElements < projection.elementCount,
  { message: 'Assembly manifest projection counts are inconsistent.' }),
}).strict();
