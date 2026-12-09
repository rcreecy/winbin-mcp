import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

interface PackageManifest { name: string; version: string; license?: string; licenses?: Array<{ type?: string }> }
interface LockPackage { version?: string; dev?: boolean; optional?: boolean; license?: string }
interface Lockfile { packages: Record<string, LockPackage> }

const root = process.cwd();
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string>; devDependencies?: Record<string, string> };
const lockfile = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as Lockfile;

export function validateReleasePaths(paths: readonly string[]): string[] {
  const allowed = /^(?:package\.json|package-lock\.json|CITATION\.cff|LICENSE|NOTICE|README\.md|SECURITY\.md|THIRD-PARTY\.md|LICENSES\/[^/]+|dist\/(?:src|scripts)\/[^/]+\.js)$/;
  const normalized = paths.map(path => path.replaceAll(sep, '/'));
  const disallowed = normalized.filter(path => !allowed.test(path));
  if (disallowed.length > 0) throw new Error(`Release contains disallowed paths: ${disallowed.join(', ')}`);
  return normalized.sort();
}

function manifestFor(packagePath: string): PackageManifest {
  return JSON.parse(readFileSync(packagePath, 'utf8')) as PackageManifest;
}
function installedPackagePath(packageName: string): string {
  return join(root, 'node_modules', ...packageName.split('/'), 'package.json');
}
function licenseOf(manifest: PackageManifest): string | null {
  if (typeof manifest.license === 'string' && manifest.license.trim()) return manifest.license;
  const licenses = manifest.licenses?.map(item => item.type).filter((item): item is string => typeof item === 'string' && item.length > 0);
  return licenses && licenses.length > 0 ? licenses.join(' OR ') : null;
}

function dependencyEvidence(): { productionCount: number; missingInstalled: string[]; versionMismatches: string[]; missingLicenses: string[]; directNoticeGaps: string[] } {
  const notice = readFileSync(join(root, 'THIRD-PARTY.md'), 'utf8');
  const production = Object.keys(packageJson.dependencies).sort();
  const entries = Object.entries(lockfile.packages).filter(([key, value]) => key.startsWith('node_modules/') && value.dev !== true && value.optional !== true);
  const missingInstalled: string[] = [], versionMismatches: string[] = [], missingLicenses: string[] = [];
  for (const [key, locked] of entries) {
    const name = key.slice('node_modules/'.length);
    try {
      const manifest = manifestFor(installedPackagePath(name));
      if (locked.version !== manifest.version) versionMismatches.push(`${name}: lock ${locked.version ?? 'unknown'} != installed ${manifest.version}`);
      if (!licenseOf(manifest)) missingLicenses.push(name);
    } catch { missingInstalled.push(name); }
  }
  const normalizedNotice = notice.toLowerCase();
  return { productionCount: entries.length, missingInstalled, versionMismatches, missingLicenses,
    directNoticeGaps: production.filter(name => !normalizedNotice.includes(name.toLowerCase())) };
}

export function collectReleaseEvidence(): Record<string, unknown> {
  const expected = ['dist/src/cli.js', 'dist/src/mcp.js'];
  for (const path of expected) { try { readFileSync(join(root, path)); } catch { throw new Error(`Build output is missing: ${path}`); } }
  const command = process.platform === 'win32' ? (process.env.ComSpec ?? 'cmd.exe') : 'npm';
  const args = process.platform === 'win32' ? ['/d', '/s', '/c', 'npm.cmd pack --dry-run --json'] : ['pack', '--dry-run', '--json'];
  const raw = execFileSync(command, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  const pack = JSON.parse(raw) as Array<{ filename: string; unpackedSize: number; files: Array<{ path: string; size: number }> }>;
  if (pack.length !== 1) throw new Error('npm pack returned an unexpected number of package records.');
  const files = validateReleasePaths(pack[0]!.files.map(file => file.path));
  const required = [...expected, 'package.json', 'NOTICE', 'THIRD-PARTY.md'];
  const missingRequired = required.filter(path => !files.includes(path));
  if (missingRequired.length > 0) throw new Error(`Release is missing required paths: ${missingRequired.join(', ')}`);
  const dependencies = dependencyEvidence();
  return { schemaVersion: 1, package: { filename: pack[0]!.filename, unpackedSize: pack[0]!.unpackedSize, fileCount: files.length, files },
    source: { packageJsonSha256: sha256(readFileSync(join(root, 'package.json'))), packageLockSha256: sha256(readFileSync(join(root, 'package-lock.json'))) },
    dependencies, legalStatus: 'not-cleared', limitations: ['Package contents are allowlisted and dependency metadata is reconciled only; no legal clearance, provenance audit or release authorization is established.'] };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { console.log(JSON.stringify(collectReleaseEvidence())); }
  catch (error) { console.error(error instanceof Error ? error.message : 'Release evidence failed.'); process.exitCode = 1; }
}
