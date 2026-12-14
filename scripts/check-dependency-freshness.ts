import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { z } from 'zod';

const registry = 'https://registry.npmjs.org';
const packageName = z.string().max(214).regex(/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/u);
const version = z.string().max(96).regex(/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9a-z-]+(?:\.[0-9a-z-]+)*)?(?:\+[0-9a-z-]+(?:\.[0-9a-z-]+)*)?$/iu);
const lockfile = z.object({
  lockfileVersion: z.literal(3),
  packages: z.record(z.string(), z.object({
    name: packageName.optional(),
    version: version.optional(),
    resolved: z.string().optional(),
    dev: z.boolean().optional(),
    dependencies: z.record(z.string(), z.string()).optional(),
    devDependencies: z.record(z.string(), z.string()).optional(),
  })),
});
const tagResponse = z.object({ latest: version });
const lockLimit = 1024 * 1024;
const tagLimit = 64 * 1024;
const maxPackages = 256;
const requestsAtOnce = 4;

export async function readRegistryLatest(name: string, deadline: AbortSignal, request = fetch): Promise<string> {
  const result = await request(`${registry}/-/package/${encodeURIComponent(packageName.parse(name))}/dist-tags`, {
    method: 'GET', credentials: 'omit', redirect: 'error', headers: { accept: 'application/json' },
    signal: AbortSignal.any([deadline, AbortSignal.timeout(5000)]),
  });
  if (result.status !== 200 || !result.body) {
    await result.body?.cancel();
    throw new Error('Registry tag response unavailable.');
  }
  const reader = result.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > tagLimit) throw new Error('Registry tag response exceeds its bound.');
      text += decoder.decode(value, { stream: true });
    }
    return tagResponse.parse(JSON.parse(text + decoder.decode())).latest;
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}

function isPublicRegistryArchive(name: string, resolved: string | undefined): boolean {
  const url = resolved ? URL.parse(resolved) : null;
  return !!url && url.origin === registry && !url.username && !url.password && !url.search && !url.hash &&
    url.pathname.startsWith(`/${name}/-/`) && url.pathname.endsWith('.tgz');
}

export async function checkDependencyFreshness(bytes: Uint8Array,
  readLatest: (name: string, deadline: AbortSignal) => Promise<string> = readRegistryLatest,
  deadline = AbortSignal.timeout(60_000)) {
  if (bytes.byteLength > lockLimit) throw new Error('Dependency lockfile exceeds its bound.');
  const { packages } = lockfile.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  const root = packages[''];
  const entries = Object.entries(packages).filter(([path]) => path !== '');
  if (!root || entries.length === 0 || entries.length > maxPackages) {
    throw new Error('Dependency lockfile package count is outside its bounds.');
  }
  const direct = new Set([...Object.keys(root.dependencies ?? {}), ...Object.keys(root.devDependencies ?? {})]);
  for (const name of direct) {
    if (!Object.hasOwn(packages, 'node_modules/' + packageName.parse(name))) {
      throw new Error('A direct dependency has no resolved lockfile entry.');
    }
  }
  const pins = entries.map(([path, entry]) => {
    if (!path.startsWith('node_modules/')) throw new Error('Dependency lockfile package path is unsupported.');
    const locations = path.slice('node_modules/'.length).split('/node_modules/').map(segment => packageName.parse(segment));
    const installName = locations.at(-1)!;
    const name = entry.name ?? installName;
    return { name, lockPath: path, lockedVersion: entry.version ?? null, development: entry.dev === true,
      direct: locations.length === 1 && direct.has(installName),
      eligible: entry.version !== undefined && isPublicRegistryArchive(name, entry.resolved) };
  }).sort((left, right) => left.lockPath < right.lockPath ? -1 : left.lockPath === right.lockPath ? 0 : 1);

  const latest = new Map<string, string | null>();
  const names = [...new Set(pins.filter(pin => pin.eligible).map(pin => pin.name))];
  for (let offset = 0; offset < names.length && !deadline.aborted; offset += requestsAtOnce) {
    await Promise.all(names.slice(offset, offset + requestsAtOnce).map(async name => {
      try { latest.set(name, version.parse(await readLatest(name, deadline))); }
      catch { latest.set(name, null); }
    }));
  }
  const dependencies = pins.map(({ eligible, ...pin }) => {
    const registryLatest = eligible ? latest.get(pin.name) ?? null : null;
    const status = !eligible ? 'out-of-scope' : registryLatest === null ? 'unavailable' :
      registryLatest === pin.lockedVersion ? 'matches-latest' : 'different-from-latest';
    return { ...pin, registryLatest, status };
  });
  return {
    schemaVersion: 1,
    registry,
    lockSha256: createHash('sha256').update(bytes).digest('hex'),
    checkedAt: new Date().toISOString(),
    status: dependencies.every(pin => pin.registryLatest !== null) ? 'complete' : 'incomplete',
    dependencies,
  };
}

if (import.meta.main) {
  if (process.argv.length !== 3 || process.argv[2] !== '--live') {
    console.error('Usage: node dist/scripts/check-dependency-freshness.js --live');
    process.exitCode = 2;
  } else {
    try {
      const file = await open('package-lock.json', 'r');
      try {
        const info = await file.stat();
        if (!info.isFile() || info.size > lockLimit) throw new Error('Unsupported lockfile.');
        const buffer = Buffer.alloc(lockLimit + 1);
        let size = 0;
        while (size < buffer.length) {
          const { bytesRead } = await file.read(buffer, size, buffer.length - size);
          if (bytesRead === 0) break;
          size += bytesRead;
        }
        const report = await checkDependencyFreshness(buffer.subarray(0, size));
        console.log(JSON.stringify(report, null, 2));
        if (report.status === 'incomplete') process.exitCode = 1;
      } finally {
        await file.close();
      }
    } catch {
      console.error('Dependency freshness check could not read a supported package-lock.json.');
      process.exitCode = 1;
    }
  }
}
