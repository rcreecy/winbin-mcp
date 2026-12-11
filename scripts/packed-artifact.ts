import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { bundledPackageNames, validateReleasePaths } from './release-evidence.js';

export interface PackedArtifactFile { path: string; size: number }
export interface PackedArtifactRecord {
  filename: string;
  unpackedSize: number;
  files: PackedArtifactFile[];
}
export interface PackedArtifactEvidence {
  schemaVersion: 1;
  filename: string;
  archiveSha256: string;
  unpackedSize: number;
  fileCount: number;
  paths: string[];
  allowlist: 'passed';
  noticeManifest: 'present';
  legalStatus: 'not-cleared';
}

export const packedArtifactReleaseFiles = Object.freeze([
  'package.json', 'README.md', 'SECURITY.md', 'CITATION.cff', 'LICENSE',
  'LICENSES/CC-BY-4.0.txt', 'LICENSES/ODC-By-1.0.txt', 'NOTICE', 'THIRD-PARTY.md',
]);

const digest = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

export async function inspectPackedArtifact(root: string, archivePath: string, record: PackedArtifactRecord): Promise<PackedArtifactEvidence> {
  const archive = resolve(archivePath);
  const expectedArchive = resolve(root, record.filename);
  if (archive !== expectedArchive) throw new Error('Packed artifact path does not match the npm pack record.');
  const paths = validateReleasePaths(record.files.map(file => file.path), bundledPackageNames());
  const required = ['dist/src/cli.js', 'dist/src/mcp.js', ...packedArtifactReleaseFiles];
  if (required.some(path => !paths.includes(path))) throw new Error('Packed artifact is missing a required release path.');
  const bytes = await readFile(archive);
  return { schemaVersion: 1, filename: record.filename, archiveSha256: digest(bytes), unpackedSize: record.unpackedSize,
    fileCount: paths.length, paths, allowlist: 'passed', noticeManifest: 'present', legalStatus: 'not-cleared' };
}

export function assertPackedArtifactDigest(actual: string, expected: string): void {
  if (!/^[a-f0-9]{64}$/.test(expected) || actual !== expected) throw new Error('Packed artifact digest mismatch.');
}
