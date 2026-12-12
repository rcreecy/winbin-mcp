import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

interface PackageManifest { name: string; version: string; license?: string; licenses?: Array<{ type?: string }> }
interface RootPackageManifest { dependencies: Record<string, string>; devDependencies?: Record<string, string>; bundledDependencies?: string[] }
interface LockPackage { version?: string; dev?: boolean; optional?: boolean; license?: string; dependencies?: Record<string, string> }
interface Lockfile { packages: Record<string, LockPackage> }

const root = process.cwd();
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as RootPackageManifest;
const lockfile = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as Lockfile;

export function validateReleasePaths(paths: readonly string[], bundledPackageNames: readonly string[] = []): string[] {
  const escaped = bundledPackageNames.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const bundled = escaped.length > 0 ? `|node_modules/(?:${escaped})(?:/[^/]*)*` : '';
  const allowed = new RegExp(`^(?:package\\.json|package-lock\\.json|CITATION\\.cff|LICENSE|NOTICE|README\\.md|SECURITY\\.md|THIRD-PARTY\\.md|LICENSES\\/[^/]+|dist\\/(?:src|scripts)\\/[^/]+\\.js${bundled})$`);
  // Runtime scripts, dependency sources and notices are text. Do not let
  // broad bundled-dependency roots or the LICENSES directory carry payloads.
  const bundledText = /(?:\.(?:[cm]?[jt]s|json|map|md|txt)|\/(?:LICENSE|LICENCE|NOTICE))$/i;
  const normalized = paths.map(path => path.replaceAll(sep, '/'));
  const disallowed = normalized.filter(path => path.split('/').includes('..') || !allowed.test(path) ||
    (path.startsWith('node_modules/') && !bundledText.test(path)) ||
    (path.startsWith('LICENSES/') && !path.endsWith('.txt')));
  if (disallowed.length > 0) throw new Error(`Release contains disallowed paths: ${disallowed.join(', ')}`);
  return normalized.sort();
}

export function requireReleaseText(path: string, bytes: Buffer): void {
  if (!isUtf8(bytes) || bytes.includes(0)) throw new Error(`Release contains non-text bytes: ${path}`);
}

export function bundledPackageNames(): string[] {
  const declared = packageJson.bundledDependencies ?? [];
  if (!Array.isArray(declared) || declared.some(name => typeof name !== 'string' || name.length === 0)) throw new Error('Bundled dependency declaration is invalid.');
  const names = new Set<string>();
  const pending = [...declared];
  while (pending.length > 0) {
    const name = pending.pop()!;
    if (names.has(name)) continue;
    const entry = lockfile.packages[`node_modules/${name}`];
    if (!entry || entry.dev === true || entry.optional === true || typeof entry.version !== 'string') throw new Error(`Bundled dependency is not a locked production package: ${name}`);
    names.add(name);
    pending.push(...Object.keys(entry.dependencies ?? {}));
  }
  return [...names].sort();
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
  const args = process.platform === 'win32' ? ['/d', '/s', '/c', 'npm.cmd pack --dry-run --ignore-scripts --json'] : ['pack', '--dry-run', '--ignore-scripts', '--json'];
  const raw = execFileSync(command, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  const pack = JSON.parse(raw) as Array<{ filename: string; unpackedSize: number; files: Array<{ path: string; size: number }> }>;
  if (pack.length !== 1) throw new Error('npm pack returned an unexpected number of package records.');
  const bundled = bundledPackageNames();
  const files = validateReleasePaths(pack[0]!.files.map(file => file.path), bundled);
  const required = [...expected, 'package.json', 'NOTICE', 'THIRD-PARTY.md'];
  const missingRequired = required.filter(path => !files.includes(path));
  if (missingRequired.length > 0) throw new Error(`Release is missing required paths: ${missingRequired.join(', ')}`);
  for (const file of pack[0]!.files) {
    const path = join(root, file.path);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size !== file.size || stat.size > 8 * 1024 * 1024) {
      throw new Error('Release input must be a bounded regular file matching the npm pack inventory.');
    }
    requireReleaseText(file.path, readFileSync(path));
  }
  const dependencies = dependencyEvidence();
  return { schemaVersion: 1, package: { filename: pack[0]!.filename, unpackedSize: pack[0]!.unpackedSize, fileCount: files.length, files },
    source: { packageJsonSha256: sha256(readFileSync(join(root, 'package.json'))), packageLockSha256: sha256(readFileSync(join(root, 'package-lock.json'))) },
    dependencies, bundledProductionPackages: bundled, legalStatus: 'not-cleared', limitations: ['Package paths and source text are checked and dependency metadata is reconciled; no legal clearance, provenance audit or release authorization is established.'] };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const evidence = collectReleaseEvidence();
    if (process.argv[2] !== '--check') console.log(JSON.stringify(evidence));
  }
  catch (error) { console.error(error instanceof Error ? error.message : 'Release evidence failed.'); process.exitCode = 1; }
}
