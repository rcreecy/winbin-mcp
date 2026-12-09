import assert from 'node:assert/strict';
import type { PathLike } from 'node:fs';
import filesystem, { access, link, mkdir, mkdtemp, open, readFile, readdir, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { acquire, acquireFromSource, pdbSymbolUrl, safeRoot, symbolUrl } from '../src/acquisition.js';
import type { Candidate } from '../src/acquisition.js';
import { WinbinError } from '../src/errors.js';
import { inspectPe } from '../src/pe.js';

// Synthetic PE headers, never Microsoft payloads or executable test programs.
function fixture(timestamp = 0xfedcba98): Buffer {
  const bytes = Buffer.alloc(512);
  bytes.writeUInt16LE(0x5a4d, 0);
  bytes.writeUInt32LE(64, 0x3c);
  bytes.writeUInt32LE(0x00004550, 64);
  bytes.writeUInt16LE(0x8664, 68);
  bytes.writeUInt16LE(1, 70);
  bytes.writeUInt32LE(timestamp, 72);
  bytes.writeUInt16LE(240, 84);
  bytes.writeUInt16LE(0x20b, 88);
  bytes.writeUInt32LE(0x2000, 144);
  bytes.writeUInt32LE(16, 196);
  return bytes;
}

function candidate(bytes = fixture()): Candidate {
  const expected = inspectPe(bytes);
  return { id: `sha256:${expected.sha256}`, filename: 'synthetic.dll', expected, packageSha256: 'a'.repeat(64) };
}

async function temporary(t: TestContext): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-acquisition-')));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  return root;
}

function code(expected: string): (error: unknown) => boolean {
  return error => error instanceof WinbinError && error.code === expected;
}

function storedNames(selected: Candidate): string[] {
  return [selected.expected.sha256, `${selected.expected.sha256}.json`].sort();
}

const catalogOrigin = 'https://catalog.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/11111111-1111-1111-1111-111111111111/public/package.cab';

test('canonicalizes a benign directory alias only when filesystem identity agrees', async t => {
  const root = await temporary(t);
  const alias = join(root, 'SHORT~1');
  const canonical = join(root, 'long-directory-name');
  await mkdir(alias);
  await mkdir(canonical);
  const originalRealpath = filesystem.realpath;
  const originalLstat = filesystem.lstat;
  // Simulate the same short/long-name identity on systems without 8.3 aliases.
  t.mock.method(filesystem, 'realpath', async (path: PathLike) => String(path) === alias ? canonical : originalRealpath(path));
  t.mock.method(filesystem, 'lstat', async (path: PathLike, options?: { bigint?: boolean }) =>
    originalLstat(String(path) === canonical ? alias : path, options));
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  assert.equal(await safeRoot(alias), canonical);
});

test('rejects canonical path changes that identify a different directory', async t => {
  const root = await temporary(t);
  const supplied = join(root, 'supplied');
  const different = join(root, 'different');
  await mkdir(supplied);
  await mkdir(different);
  const originalRealpath = filesystem.realpath;
  t.mock.method(filesystem, 'realpath', async (path: PathLike) => String(path) === supplied ? different : originalRealpath(path));
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  await assert.rejects(safeRoot(supplied), code('INTEGRITY_FAILURE'));
});

test('commits exact content atomically and revalidates cache without another transfer', async t => {
  const root = await temporary(t);
  const bytes = fixture();
  const selected = candidate(bytes);
  let transfers = 0;
  const first = await acquire(selected, root, async (url, maxBytes) => {
    transfers++;
    assert.equal(url, symbolUrl(selected));
    assert.equal(maxBytes, 32 * 1024 * 1024);
    await access(join(root, '.lock'));
    return bytes;
  });
  assert.equal(first.cacheHit, false);
  assert.equal(first.candidateId, selected.id);
  assert.equal(first.sha256, selected.expected.sha256);
  assert.equal(first.checks.sha256, 'verified');
  assert.equal(first.checks.signature, 'not_checked');
  assert.equal(first.path, join(root, selected.expected.sha256));
  assert.deepEqual(await readFile(first.path), bytes);
  assert.deepEqual((await readdir(root)).sort(), storedNames(selected));
  const receipt = JSON.parse(await readFile(`${first.path}.json`, 'utf8')) as Record<string, unknown>;
  assert.deepEqual(receipt, {
    schema: 1, candidateId: selected.id, sha256: selected.expected.sha256,
    provider: first.provider, origin: first.origin, acquiredAt: first.acquiredAt,
  });
  const second = await acquire(selected, root, async () => {
    transfers++;
    throw new Error('Cache hit must not transfer.');
  });
  assert.equal(second.cacheHit, true);
  assert.equal(second.path, first.path);
  assert.equal(second.acquiredAt, first.acquiredAt);
  assert.equal(transfers, 1);
});

test('derives a sanitized PDB symbol locator from an RSDS identity', () => {
  assert.equal(pdbSymbolUrl('sample.pdb', { format: 'RSDS', guid: '12345678-9abc-4def-8123-456789abcdef', age: 7, pathSha256: 'a'.repeat(64), pathBytes: 21 }),
    'https://msdl.microsoft.com/download/symbols/sample.pdb/123456789ABC4DEF8123456789ABCDEF7/sample.pdb');
  for (const [filename, identity] of [
    ['C:\\private\\sample.pdb', { format: 'RSDS', guid: '12345678-9abc-4def-8123-456789abcdef', age: 7, pathSha256: 'a'.repeat(64), pathBytes: 21 }],
    ['sample.pdb', { format: 'NB10', guid: '12345678-9abc-4def-8123-456789abcdef', age: 7, pathSha256: 'a'.repeat(64), pathBytes: 21 }],
    ['sample.pdb', { format: 'RSDS', guid: '12345678-9abc-4def-8123-456789abcdef', age: 7, pathSha256: 'not-a-digest', pathBytes: 21 }],
  ] as const) assert.throws(() => pdbSymbolUrl(filename, identity as never), (error: unknown) => error instanceof WinbinError && error.code === 'INVALID_INPUT');
});

test('digest mismatch leaves no object, staging file, or lock', async t => {
  const root = await temporary(t);
  const bytes = fixture();
  const changed = Buffer.from(bytes);
  changed[511] = 1;
  await assert.rejects(acquire(candidate(bytes), root, async () => changed), code('INTEGRITY_FAILURE'));
  assert.deepEqual(await readdir(root), []);
});

test('checks every PE constraint independently of a matching content digest', async t => {
  const root = await temporary(t);
  const bytes = fixture();
  for (const field of ['machine', 'timestamp', 'sizeOfImage', 'format'] as const) {
    const selected = candidate(bytes);
    if (field === 'format') selected.expected.format = 'PE32';
    else selected.expected[field]--;
    await assert.rejects(acquire(selected, root, async () => bytes), code('INTEGRITY_FAILURE'));
    assert.deepEqual(await readdir(root), []);
  }
});

test('rejects malformed candidate identity before filesystem mutation or transfer', async t => {
  const root = await temporary(t);
  const selected = candidate();
  selected.id = 'sha256:' + '0'.repeat(64);
  const cache = join(root, 'uncreated');
  await assert.rejects(acquire(selected, cache, async () => { throw new Error('Must not transfer.'); }), code('INVALID_INPUT'));
  assert.deepEqual(await readdir(root), []);
});

test('tampered cached bytes fail closed without refetching', async t => {
  const root = await temporary(t);
  const bytes = fixture();
  const selected = candidate(bytes);
  const cached = await acquire(selected, root, async () => bytes);
  const changed = Buffer.from(bytes);
  changed[511] = 1;
  await writeFile(cached.path, changed);
  let transferred = false;
  await assert.rejects(acquire(selected, root, async () => { transferred = true; return bytes; }), code('INTEGRITY_FAILURE'));
  assert.equal(transferred, false);
  assert.deepEqual((await readdir(root)).sort(), storedNames(selected));
});

test('interrupted and oversized internal transfers cannot commit cache content', async t => {
  const root = await temporary(t);
  await assert.rejects(acquire(candidate(), root, async () => {
    throw new WinbinError('NETWORK_FAILURE', 'Synthetic interruption');
  }), code('NETWORK_FAILURE'));
  assert.deepEqual(await readdir(root), []);
  await assert.rejects(acquire(candidate(), root, async () => Buffer.alloc(32 * 1024 * 1024 + 1)), code('RESOURCE_LIMIT'));
  assert.deepEqual(await readdir(root), []);
});

test('enforces the 16-object count limit before transfer', async t => {
  const root = await temporary(t);
  for (let i = 0; i < 16; i++) await writeFile(join(root, i.toString(16).padStart(64, '0')), '');
  let transferred = false;
  await assert.rejects(acquire(candidate(), root, async () => { transferred = true; return fixture(); }), code('RESOURCE_LIMIT'));
  assert.equal(transferred, false);
  assert.equal((await readdir(root)).length, 16);
  assert.equal((await readdir(root)).includes('.lock'), false);
});

test('enforces byte quota including incoming staging bytes while holding the lock', async t => {
  const root = await temporary(t);
  const occupied = await open(join(root, 'occupied'), 'wx');
  try { await occupied.truncate(64 * 1024 * 1024 - 4096 - 256); } finally { await occupied.close(); }
  let limit = 0;
  await assert.rejects(acquire(candidate(), root, async (_url, maxBytes) => {
    limit = maxBytes;
    await access(join(root, '.lock'));
    return fixture();
  }), code('RESOURCE_LIMIT'));
  assert.equal(limit, 256);
  assert.deepEqual(await readdir(root), ['occupied']);
});

test('busy cache lock rejects acquisition and preserves another owner lock', async t => {
  const root = await temporary(t);
  await writeFile(join(root, '.lock'), 'another owner');
  await assert.rejects(acquire(candidate(), root, async () => { throw new Error('Must not transfer.'); }), code('RESOURCE_LIMIT'));
  assert.equal(await readFile(join(root, '.lock'), 'utf8'), 'another owner');
  assert.deepEqual(await readdir(root), ['.lock']);
});

test('concurrent acquisition cannot enter while transfer holds the cache lock', async t => {
  const root = await temporary(t);
  const bytes = fixture();
  await acquire(candidate(bytes), root, async () => {
    await assert.rejects(acquire(candidate(fixture(1)), root, async () => { throw new Error('Must not transfer.'); }), code('RESOURCE_LIMIT'));
    return bytes;
  });
  assert.deepEqual((await readdir(root)).sort(), storedNames(candidate(bytes)));
});

test('rejects a directory junction in the cache root or its ancestors', async t => {
  const root = await temporary(t);
  const target = join(root, 'target');
  const redirected = join(root, 'redirected');
  await mkdir(target);
  try { await symlink(target, redirected, process.platform === 'win32' ? 'junction' : 'dir'); } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes((error as NodeJS.ErrnoException).code ?? '')) { t.skip('Directory links unavailable under current OS permissions.'); return; }
    throw error;
  }
  for (const cache of [redirected, join(redirected, 'cache')]) {
    await assert.rejects(acquire(candidate(), cache, async () => { throw new Error('Must not transfer.'); }), code('INTEGRITY_FAILURE'));
  }
  assert.deepEqual(await readdir(target), []);
});

test('rejects linked cache objects without touching the link target', async t => {
  const root = await temporary(t);
  const cache = join(root, 'cache');
  await mkdir(cache);
  const selected = candidate();
  const shadow = join(root, 'shadow');
  await writeFile(shadow, fixture());
  await link(shadow, join(cache, selected.expected.sha256));
  await assert.rejects(acquire(selected, cache, async () => { throw new Error('Must not transfer.'); }), code('INTEGRITY_FAILURE'));
  assert.deepEqual(await readFile(shadow), fixture());
  assert.deepEqual(await readdir(cache), [selected.expected.sha256]);
});

test('cache reuse retains the original acquisition source across requested sources', async t => {
  const root = await temporary(t);
  const bytes = fixture();
  const selected = candidate(bytes);
  const first = await acquireFromSource(selected, root, {
    provider: 'microsoft-update-catalog', origin: catalogOrigin, fetch: async () => bytes,
  });
  const second = await acquire(selected, root, async () => { throw new Error('Must reuse verified content.'); });
  assert.equal(second.cacheHit, true);
  assert.equal(second.provider, 'microsoft-update-catalog');
  assert.equal(second.origin, catalogOrigin);
  assert.equal(second.acquiredAt, first.acquiredAt);
  assert.equal(second.expectedEvidence.packageSha256, selected.packageSha256);
  assert.ok(Date.parse(second.checkedAt) >= Date.parse(first.acquiredAt));
});

test('missing receipt or crash-orphan receipt fails closed without refetch or overwrite', async t => {
  const root = await temporary(t);
  const selected = candidate();
  const first = await acquire(selected, root, async () => fixture());
  const receiptPath = `${first.path}.json`;
  const receipt = await readFile(receiptPath);
  await unlink(receiptPath);
  await assert.rejects(acquire(selected, root, async () => { throw new Error('Must not transfer.'); }), code('INTEGRITY_FAILURE'));
  assert.deepEqual(await readdir(root), [selected.expected.sha256]);
  await writeFile(receiptPath, receipt);
  await unlink(first.path);
  await assert.rejects(acquire(selected, root, async () => { throw new Error('Must not transfer.'); }), code('INTEGRITY_FAILURE'));
  assert.deepEqual(await readFile(receiptPath), receipt);
  assert.deepEqual(await readdir(root), [`${selected.expected.sha256}.json`]);
});

test('rejects corrupt, incompatible, mismatched, secret-bearing, and oversized receipts', async t => {
  const root = await temporary(t);
  const selected = candidate();
  const first = await acquire(selected, root, async () => fixture());
  const receiptPath = `${first.path}.json`;
  const original = JSON.parse(await readFile(receiptPath, 'utf8')) as Record<string, unknown>;
  const corrupt = [
    '{', 'null', '[]',
    JSON.stringify({ ...original, schema: 2 }),
    JSON.stringify({ ...original, sha256: '0'.repeat(64) }),
    JSON.stringify({ ...original, candidateId: 'sha256:' + '0'.repeat(64) }),
    JSON.stringify({ ...original, acquiredAt: 'yesterday' }),
    JSON.stringify({ ...original, provider: 'microsoft-update-catalog' }),
    JSON.stringify({ ...original, origin: `${original.origin as string}?sig=secret` }),
    JSON.stringify({ ...original, secret: 'must not be accepted' }),
    ' '.repeat(4097),
  ];
  for (const value of corrupt) {
    await writeFile(receiptPath, value);
    await assert.rejects(acquire(selected, root, async () => { throw new Error('Must not transfer.'); }), code('INTEGRITY_FAILURE'));
    assert.equal(await readFile(receiptPath, 'utf8'), value);
  }
});

test('rejects linked receipts and preserves their external target', async t => {
  const root = await temporary(t);
  const cache = join(root, 'cache');
  const first = await acquire(candidate(), cache, async () => fixture());
  const receiptPath = `${first.path}.json`;
  const original = await readFile(receiptPath);
  const shadow = join(root, 'receipt-shadow');
  await writeFile(shadow, original);
  await unlink(receiptPath);
  await link(shadow, receiptPath);
  await assert.rejects(acquire(candidate(), cache, async () => { throw new Error('Must not transfer.'); }), code('INTEGRITY_FAILURE'));
  assert.deepEqual(await readFile(shadow), original);
});

test('rejects provider-origin mismatch and query secrets before filesystem writes', async t => {
  const root = await temporary(t);
  for (const origin of [catalogOrigin, `${symbolUrl(candidate())}?sig=secret`]) {
    await assert.rejects(acquireFromSource(candidate(), join(root, 'uncreated'), {
      provider: 'microsoft-symbols', origin, fetch: async () => { throw new Error('Must not transfer.'); },
    }), code('INVALID_INPUT'));
  }
  assert.deepEqual(await readdir(root), []);
});

test('receipt sidecars do not reduce the 16 content-object allowance', async t => {
  const root = await temporary(t);
  for (let i = 0; i < 16; i++) {
    const bytes = fixture(i + 1);
    await acquire(candidate(bytes), root, async () => bytes);
  }
  assert.equal((await readdir(root)).length, 32);
  await assert.rejects(acquire(candidate(), root, async () => { throw new Error('Must not transfer.'); }), code('RESOURCE_LIMIT'));
  assert.equal((await readdir(root)).length, 32);
});
