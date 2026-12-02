import assert from 'node:assert/strict';
import filesystem, { link, mkdir, mkdtemp, open, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import type { PathLike } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { WinbinError } from '../src/errors.js';
import { sampleWorkspace } from '../src/resource-sample.js';

const MIB = 1024 * 1024;
function code(expected: string) {
  return (error: unknown) => error instanceof WinbinError && error.code === expected;
}
async function temporary(t: TestContext): Promise<string> {
  const base = await realpath(tmpdir());
  const root = await realpath(await mkdtemp(join(base, 'winbin-resource-')));
  t.after(async () => {
    assert.equal(dirname(root), base);
    assert.ok(basename(root).startsWith('winbin-resource-'));
    await rm(root, { recursive: true });
  });
  return root;
}
async function sparse(path: string, bytes: number): Promise<void> {
  const handle = await open(path, 'wx');
  try { await handle.truncate(bytes); } finally { await handle.close(); }
}
function restoreBuiltins(t: TestContext) {
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
}

test('samples logical file bytes including nested files and each hard-link pathname', async t => {
  const root = await temporary(t);
  await mkdir(join(root, 'cache'));
  await sparse(join(root, 'package.cab'), 9_333_093);
  await writeFile(join(root, 'cache', 'artifact'), Buffer.alloc(198_088));
  await link(join(root, 'cache', 'artifact'), join(root, 'cache', '.stage.part'));
  assert.deepEqual(await sampleWorkspace(root), { bytes: 9_729_269, files: 3 });
});

test('accepts the individual and aggregate byte limits, then rejects excess bytes', async t => {
  const root = await temporary(t);
  await sparse(join(root, 'one'), 16 * MIB);
  await sparse(join(root, 'two'), 16 * MIB);
  assert.deepEqual(await sampleWorkspace(root), { bytes: 32 * MIB, files: 2 });
  await writeFile(join(root, 'three'), 'x');
  await assert.rejects(sampleWorkspace(root), code('RESOURCE_LIMIT'));
  await unlink(join(root, 'three'));
  await unlink(join(root, 'two'));
  await sparse(join(root, 'large'), 16 * MIB + 1);
  await assert.rejects(sampleWorkspace(root), code('RESOURCE_LIMIT'));
});

test('bounds entries per directory and total files across directories', async t => {
  const root = await temporary(t);
  for (let i = 0; i < 128; i++) await writeFile(join(root, `file-${i}`), '');
  assert.deepEqual(await sampleWorkspace(root), { bytes: 0, files: 128 });
  await writeFile(join(root, 'one-more'), '');
  await assert.rejects(sampleWorkspace(root), code('RESOURCE_LIMIT'));
  const split = await temporary(t);
  for (const name of ['a', 'b']) {
    await mkdir(join(split, name));
    for (let i = 0; i < 65; i++) await writeFile(join(split, name, `file-${i}`), '');
  }
  await assert.rejects(sampleWorkspace(split), code('RESOURCE_LIMIT'));
});

test('bounds directory depth and directory count including the root', async t => {
  const root = await temporary(t);
  const deepest = join(root, 'a', 'b', 'c', 'd');
  await mkdir(deepest, { recursive: true });
  await writeFile(join(deepest, 'file'), 'ok');
  assert.deepEqual(await sampleWorkspace(root), { bytes: 2, files: 1 });
  await mkdir(join(deepest, 'e'));
  await assert.rejects(sampleWorkspace(root), code('RESOURCE_LIMIT'));
  const wide = await temporary(t);
  for (let i = 0; i < 31; i++) await mkdir(join(wide, `directory-${i}`));
  assert.deepEqual(await sampleWorkspace(wide), { bytes: 0, files: 0 });
  await mkdir(join(wide, 'one-more'));
  await assert.rejects(sampleWorkspace(wide), code('RESOURCE_LIMIT'));
});

test('rejects root and nested junctions or directory links without following targets', async t => {
  const root = await temporary(t);
  const external = await temporary(t);
  await writeFile(join(external, 'private'), 'outside');
  const redirected = join(root, 'redirected');
  await symlink(external, redirected, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(sampleWorkspace(redirected), code('INTEGRITY_FAILURE'));
  await assert.rejects(sampleWorkspace(root), code('INTEGRITY_FAILURE'));
});

test('missing or non-directory root fails rather than reporting zero usage', async t => {
  const root = await temporary(t);
  await assert.rejects(sampleWorkspace(join(root, 'missing')), code('INTEGRITY_FAILURE'));
  await writeFile(join(root, 'file'), 'data');
  await assert.rejects(sampleWorkspace(join(root, 'file')), code('INTEGRITY_FAILURE'));
  for (const value of ['', 'a'.repeat(4097), '\0']) await assert.rejects(sampleWorkspace(value), code('INVALID_INPUT'));
  assert.deepEqual(await sampleWorkspace(root), { bytes: 4, files: 1 });
});

test('skips a staging file that disappears between directory listing and metadata lookup', async t => {
  const root = await temporary(t);
  const staging = join(root, '.stage.part');
  await writeFile(staging, 'transient');
  await writeFile(join(root, 'stable'), 'abc');
  const original = filesystem.lstat;
  let removed = false;
  t.mock.method(filesystem, 'lstat', async (path: PathLike) => {
    if (resolve(String(path)) === staging && !removed) { removed = true; await unlink(staging); }
    return original(path);
  });
  restoreBuiltins(t);
  assert.deepEqual(await sampleWorkspace(root), { bytes: 3, files: 1 });
  assert.equal(removed, true);
});

test('does not suppress denied metadata or directory access as disappearance', async t => {
  const root = await temporary(t);
  const original = filesystem.lstat;
  const denial = Object.assign(new Error('private permission detail'), { code: 'EACCES' });
  const metadata = t.mock.method(filesystem, 'lstat', async (path: PathLike) => {
    if (String(path) === root) throw denial;
    return original(path);
  });
  restoreBuiltins(t);
  await assert.rejects(sampleWorkspace(root), code('INTERNAL'));
  metadata.mock.restore();
  t.mock.method(filesystem, 'readdir', async () => { throw denial; });
  syncBuiltinESMExports();
  await assert.rejects(sampleWorkspace(root), code('INTERNAL'));
});

test('rejects special filesystem objects instead of counting them as files', async t => {
  const root = await temporary(t);
  const special = join(root, 'special');
  await writeFile(special, '');
  const original = filesystem.lstat;
  t.mock.method(filesystem, 'lstat', async (path: PathLike) => {
    const info = await original(path);
    if (String(path) === special) return Object.assign(info, { isFile: () => false, isDirectory: () => false });
    return info;
  });
  restoreBuiltins(t);
  await assert.rejects(sampleWorkspace(root), code('INTEGRITY_FAILURE'));
});
