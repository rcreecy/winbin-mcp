import { z } from 'zod';

export const packedArtifactReleaseFiles = Object.freeze([
  'package.json', 'README.md', 'SECURITY.md', 'CITATION.cff', 'LICENSE',
  'LICENSES/CC-BY-4.0.txt', 'LICENSES/ODC-By-1.0.txt', 'NOTICE', 'THIRD-PARTY.md',
]);
export const packedArtifactReleasePaths = Object.freeze(['dist/src/cli.js', 'dist/src/mcp.js', ...packedArtifactReleaseFiles]);

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const packedSummary = z.strictObject({
  schemaVersion: z.literal(1),
  filename: z.string().regex(/^winbin-mcp-[0-9][0-9A-Za-z.+-]{1,80}\.tgz$/u),
  archiveSha256: digest,
  unpackedSize: z.int().positive(),
  fileCount: z.int().min(packedArtifactReleasePaths.length),
  allowlist: z.literal('passed'),
  noticeManifest: z.literal('present'),
  legalStatus: z.literal('not-cleared'),
  requiredPaths: z.array(z.string()).refine(paths =>
    paths.length === packedArtifactReleasePaths.length && packedArtifactReleasePaths.every(path => paths.includes(path))),
});
const installedSummary = z.strictObject({
  archiveSha256: digest,
  installedReleaseFilesSha256: z.strictObject(Object.fromEntries(packedArtifactReleaseFiles.map(path => [path, digest]))),
  installedCitationParity: z.literal(true),
});

function parseDiagnostic<T>(line: string, schema: z.ZodType<T>): T {
  if (line.length > 8192) throw new Error('Packed install diagnostic exceeds its limit.');
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    throw new Error('Invalid packed install diagnostic JSON.');
  }
  const result = schema.safeParse(value);
  if (!result.success) throw new Error('Invalid packed install diagnostic fields.');
  return result.data;
}

export function readCiPackedInstall(logs: string, jobName: string) {
  const prefix = jobName + '\tRun npm run check\t';
  let packed: string | undefined;
  let installed: z.infer<typeof installedSummary> | undefined;
  for (const line of logs.split(/\r?\n/u)) {
    if (!line.startsWith(prefix)) continue;
    const diagnostic = line.slice(prefix.length).match(/^\S+ ℹ (\{.*)$/u)?.[1];
    if (diagnostic?.startsWith('{"schemaVersion":') && diagnostic.includes('"filename":"winbin-mcp-')) {
      if (packed) throw new Error('Duplicate packed artifact diagnostic.');
      packed = diagnostic;
    } else if (diagnostic?.startsWith('{"archiveSha256":')) {
      if (installed) throw new Error('Duplicate offline install diagnostic.');
      installed = parseDiagnostic(diagnostic, installedSummary);
    }
  }
  if (!installed) return undefined;
  const summary = packed === undefined ? undefined : parseDiagnostic(packed, packedSummary);
  if (summary?.archiveSha256 !== installed.archiveSha256) throw new Error('Offline install does not match the packed artifact.');
  return { ...summary, ...installed };
}
