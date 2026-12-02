import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import filesystem, { appendFile, link, lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, truncate, unlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { WinbinError } from '../src/errors.js';
import { publishPreviewBytes, readRegularFile } from '../src/preview-files.js';

function name(bytes: Buffer, catalog = true): string {
  const hash = createHash('sha256').update(bytes).digest('hex');
  return catalog ? `catalog-${hash}.json` : `${hash}.sqlite.gz`;
}
function code(expected: string): (error: unknown) => boolean {
  return error => error instanceof WinbinError && error.code === expected;
}
async function temporary(t: TestContext): Promise<string> {
  const parent = await realpath(tmpdir());
  const root = await realpath(await mkdtemp(join(parent, 'winbin-preview-test-')));
  t.after(async () => {
    assert.equal(dirname(root), parent);
    assert.ok(basename(root).startsWith('winbin-preview-test-'));
    await rm(root, { recursive: true, force: true });
  });
  return root;
}
function restoreMocks(t: TestContext): void {
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
}

test('bounded regular reads accept exact size, reject oversized files and sanitize missing paths', async t => {
  const root = await temporary(t);
  const path = join(root, 'private-source.json');
  const bytes = Buffer.from('synthetic metadata');
  await writeFile(path, bytes);
  assert.deepEqual(await readRegularFile(path, bytes.length), bytes);
  await assert.rejects(readRegularFile(path, bytes.length - 1), code('RESOURCE_LIMIT'));
  for (const limit of [0, -1, 1.5, 8 * 1024 * 1024 + 1]) await assert.rejects(readRegularFile(path, limit), code('INVALID_INPUT'));
  await assert.rejects(readRegularFile(join(root, 'missing-private-source'), 1024), (error: unknown) =>
    error instanceof WinbinError && !error.message.includes(root) && !error.message.includes('missing-private-source'));
});

test('regular reader rejects directories and hardlinked sources', async t => {
  const root = await temporary(t);
  await assert.rejects(readRegularFile(root, 1024), code('INTEGRITY_FAILURE'));
  const original = join(root, 'source');
  const linked = join(root, 'linked');
  await writeFile(original, 'metadata');
  await link(original, linked);
  await assert.rejects(readRegularFile(original, 1024), code('INTEGRITY_FAILURE'));
  assert.equal(await readFile(linked, 'utf8'), 'metadata');
});

test('regular reader loops over short reads instead of assuming one read completes the file', async t => {
  const root = await temporary(t);
  const path = join(root, 'source');
  const bytes = Buffer.from('synthetic metadata');
  await writeFile(path, bytes);
  const nativeOpen = filesystem.open;
  t.mock.method(filesystem, 'open', async (...args: Parameters<typeof open>) => {
    const handle = await nativeOpen(...args);
    const read = handle.read.bind(handle);
    t.mock.method(handle, 'read', async (buffer: Buffer, offset: number, length: number, position: number | null) =>
      read(buffer, offset, Math.min(length, 1), position));
    return handle;
  });
  restoreMocks(t);
  assert.deepEqual(await readRegularFile(path, bytes.length), bytes);
});

for (const mutation of ['grow', 'truncate'] as const) {
  test(`regular reader rejects ${mutation} during a read`, async t => {
    const root = await temporary(t);
    const path = join(root, 'source');
    await writeFile(path, 'metadata');
    const nativeOpen = filesystem.open;
    t.mock.method(filesystem, 'open', async (...args: Parameters<typeof open>) => {
      const handle = await nativeOpen(...args);
      const read = handle.read.bind(handle);
      let first = true;
      t.mock.method(handle, 'read', async (buffer: Buffer, offset: number, length: number, position: number | null) => {
        if (first) {
          first = false;
          if (mutation === 'grow') await appendFile(path, 'x');
          else await truncate(path, 1);
        }
        return read(buffer, offset, length, position);
      });
      return handle;
    });
    restoreMocks(t);
    await assert.rejects(readRegularFile(path, 1024), code('INTEGRITY_FAILURE'));
  });
}

test('regular reader compares BigInt file identity before opening and after reading', async t => {
  const root = await temporary(t);
  const path = join(root, 'source');
  const replacement = join(root, 'replacement');
  await writeFile(path, 'metadata');
  await writeFile(replacement, 'metadata');
  const nativeOpen = filesystem.open;
  let replaced = false;
  t.mock.method(filesystem, 'open', async (...args: Parameters<typeof open>) => {
    if (!replaced) { replaced = true; await rename(path, join(root, 'old')); await rename(replacement, path); }
    return nativeOpen(...args);
  });
  restoreMocks(t);
  await assert.rejects(readRegularFile(path, 1024), code('INTEGRITY_FAILURE'));
});

test('regular reader detects replacement of its pathname after opening the original file', async t => {
  const root = await temporary(t);
  const path = join(root, 'source');
  await writeFile(path, 'metadata');
  const nativeOpen = filesystem.open;
  t.mock.method(filesystem, 'open', async (...args: Parameters<typeof open>) => {
    const handle = await nativeOpen(...args);
    const read = handle.read.bind(handle);
    let replaced = false;
    t.mock.method(handle, 'read', async (buffer: Buffer, offset: number, length: number, position: number | null) => {
      const result = await read(buffer, offset, length, position);
      if (!replaced) { replaced = true; await rename(path, join(root, 'old')); await writeFile(path, 'metadata'); }
      return result;
    });
    return handle;
  });
  restoreMocks(t);
  await assert.rejects(readRegularFile(path, 1024), code('INTEGRITY_FAILURE'));
});

test('preview publication commits exact hash-named bytes then reuses without overwriting', async t => {
  const root = await temporary(t);
  const bytes = Buffer.from('{"synthetic":true}\n');
  const filename = name(bytes);
  assert.deepEqual(await publishPreviewBytes(root, filename, bytes), { reused: false });
  const first = await lstat(join(root, filename), { bigint: true });
  assert.deepEqual(await publishPreviewBytes(root, filename, bytes), { reused: true });
  const repeated = await lstat(join(root, filename), { bigint: true });
  assert.equal(repeated.ino, first.ino);
  assert.equal(repeated.nlink, 1n);
  assert.deepEqual(await readFile(join(root, filename)), bytes);
  assert.deepEqual(await readdir(root), [filename]);
});

test('preview publication snapshots caller bytes before awaiting filesystem operations', async t => {
  const root = await temporary(t);
  const bytes = Buffer.from('synthetic metadata');
  const original = Buffer.from(bytes);
  const filename = name(bytes);
  const pending = publishPreviewBytes(root, filename, bytes);
  bytes.fill(0);
  assert.deepEqual(await pending, { reused: false });
  assert.deepEqual(await readFile(join(root, filename)), original);
});

test('invalid names, path traversal, mismatched hashes and per-object bounds fail before directory creation', async t => {
  const root = await temporary(t);
  const directory = join(root, 'must-not-create');
  const bytes = Buffer.from('metadata');
  for (const filename of ['../escape.json', '/absolute', 'C:\\private', 'catalog-latest.json', 'a'.repeat(64) + '.sqlite']) {
    await assert.rejects(publishPreviewBytes(directory, filename, bytes), code('INVALID_INPUT'));
  }
  await assert.rejects(publishPreviewBytes(directory, `catalog-${'a'.repeat(64)}.json`, bytes), code('INTEGRITY_FAILURE'));
  const oversized = Buffer.alloc(65537);
  await assert.rejects(publishPreviewBytes(directory, name(oversized), oversized), code('RESOURCE_LIMIT'));
  const largeShard = Buffer.alloc(2 * 1024 * 1024 + 1);
  await assert.rejects(publishPreviewBytes(directory, name(largeShard, false), largeShard), code('RESOURCE_LIMIT'));
  assert.deepEqual(await readdir(root), []);
});

test('corrupt existing preview and unknown user entries remain untouched', async t => {
  const root = await temporary(t);
  const bytes = Buffer.from('metadata');
  const filename = name(bytes);
  await writeFile(join(root, filename), 'corrupt user content');
  await assert.rejects(publishPreviewBytes(root, filename, bytes), code('INTEGRITY_FAILURE'));
  assert.equal(await readFile(join(root, filename), 'utf8'), 'corrupt user content');
  await unlink(join(root, filename));
  await writeFile(join(root, 'private-user-file.txt'), 'preserve');
  await assert.rejects(publishPreviewBytes(root, filename, bytes), code('INTEGRITY_FAILURE'));
  assert.equal(await readFile(join(root, 'private-user-file.txt'), 'utf8'), 'preserve');
  assert.deepEqual(await readdir(root), ['private-user-file.txt']);
});

test('linked preview entries are rejected without changing their targets', async t => {
  const root = await temporary(t);
  const directory = join(root, 'preview');
  await mkdir(directory);
  const bytes = Buffer.from('metadata');
  const original = join(root, 'outside');
  await writeFile(original, bytes);
  await link(original, join(directory, name(bytes)));
  await assert.rejects(publishPreviewBytes(directory, name(bytes), bytes), code('INTEGRITY_FAILURE'));
  assert.deepEqual(await readFile(original), bytes);
  assert.deepEqual(await readdir(directory), [name(bytes)]);
});

test('interrupted staging write leaves no partial final, staging file, lock or private error path', async t => {
  const root = await temporary(t);
  const bytes = Buffer.from('synthetic metadata');
  const nativeOpen = filesystem.open;
  t.mock.method(filesystem, 'open', async (...args: Parameters<typeof open>) => {
    const [path, flags] = args;
    const handle = await nativeOpen(...args);
    if (String(path).endsWith('.part') && flags === 'wx') {
      t.mock.method(handle, 'writeFile', async () => {
        await handle.write(Buffer.from('partial'));
        throw new Error(`synthetic interrupted write at ${root}`);
      });
    }
    return handle;
  });
  restoreMocks(t);
  await assert.rejects(publishPreviewBytes(root, name(bytes), bytes), (error: unknown) =>
    error instanceof WinbinError && error.code === 'INTEGRITY_FAILURE' && !error.message.includes(root));
  assert.deepEqual(await readdir(root), []);
});

test('short successful staging writes cannot publish unverified partial final bytes', async t => {
  const root = await temporary(t);
  const bytes = Buffer.from('synthetic metadata');
  const nativeOpen = filesystem.open;
  t.mock.method(filesystem, 'open', async (...args: Parameters<typeof open>) => {
    const [path, flags] = args;
    const handle = await nativeOpen(...args);
    if (String(path).endsWith('.part') && flags === 'wx') t.mock.method(handle, 'writeFile', async () => { await handle.write(Buffer.from('partial')); });
    return handle;
  });
  restoreMocks(t);
  await assert.rejects(publishPreviewBytes(root, name(bytes), bytes), code('INTEGRITY_FAILURE'));
  assert.deepEqual(await readdir(root), []);
});

test('atomic final-name collision preserves foreign bytes rather than replacing them', async t => {
  const root = await temporary(t);
  const bytes = Buffer.from('synthetic metadata');
  const filename = name(bytes);
  t.mock.method(filesystem, 'link', async (_source: Parameters<typeof link>[0], target: Parameters<typeof link>[1]) => {
    await writeFile(target, 'foreign content', { flag: 'wx' });
    throw Object.assign(new Error('exists'), { code: 'EEXIST' });
  });
  restoreMocks(t);
  await assert.rejects(publishPreviewBytes(root, filename, bytes), code('INTEGRITY_FAILURE'));
  assert.equal(await readFile(join(root, filename), 'utf8'), 'foreign content');
  assert.deepEqual(await readdir(root), [filename]);
});

test('busy and concurrent publisher locks never get removed by another invocation', async t => {
  const root = await temporary(t);
  const bytes = Buffer.from('synthetic metadata');
  await writeFile(join(root, '.preview.lock'), 'other owner');
  await assert.rejects(publishPreviewBytes(root, name(bytes), bytes), code('RESOURCE_LIMIT'));
  assert.equal(await readFile(join(root, '.preview.lock'), 'utf8'), 'other owner');
  await unlink(join(root, '.preview.lock'));
  const nativeOpen = filesystem.open;
  t.mock.method(filesystem, 'open', async (...args: Parameters<typeof open>) => {
    const [path, flags] = args;
    const handle = await nativeOpen(...args);
    if (String(path).endsWith('.part') && flags === 'wx') {
      const write = handle.writeFile.bind(handle);
      t.mock.method(handle, 'writeFile', async (data: Buffer) => {
        await assert.rejects(publishPreviewBytes(root, name(bytes), bytes), code('RESOURCE_LIMIT'));
        return write(data);
      });
    }
    return handle;
  });
  restoreMocks(t);
  assert.deepEqual(await publishPreviewBytes(root, name(bytes), bytes), { reused: false });
  assert.deepEqual(await readdir(root), [name(bytes)]);
});

test('managed preview count is capped at 32 objects before staging a new object', async t => {
  const root = await temporary(t);
  for (let index = 0; index < 32; index++) await writeFile(join(root, `catalog-${index.toString(16).padStart(64, '0')}.json`), 'x');
  const bytes = Buffer.from('synthetic metadata');
  await assert.rejects(publishPreviewBytes(root, name(bytes), bytes), code('RESOURCE_LIMIT'));
  assert.equal((await readdir(root)).length, 32);
  assert.equal((await readdir(root)).includes('.preview.lock'), false);
});

test('foreign replacement lock remains intact and cleanup failure stays visible', async t => {
  const root = await temporary(t);
  const bytes = Buffer.from('synthetic metadata');
  const nativeOpen = filesystem.open;
  t.mock.method(filesystem, 'open', async (...args: Parameters<typeof open>) => {
    const [path, flags] = args;
    const handle = await nativeOpen(...args);
    if (String(path).endsWith('.part') && flags === 'wx') {
      t.mock.method(handle, 'writeFile', async () => {
        await unlink(join(root, '.preview.lock'));
        await writeFile(join(root, '.preview.lock'), 'foreign owner');
        throw new Error('synthetic interrupted staging');
      });
    }
    return handle;
  });
  restoreMocks(t);
  await assert.rejects(publishPreviewBytes(root, name(bytes), bytes), (error: unknown) =>
    error instanceof WinbinError && error.code === 'INTEGRITY_FAILURE' && error.message.includes('Cleanup requires manual inspection'));
  assert.equal(await readFile(join(root, '.preview.lock'), 'utf8'), 'foreign owner');
  assert.deepEqual(await readdir(root), ['.preview.lock']);
});

test('managed byte quota admits exact 64 MiB reuse and rejects any extra object', async t => {
  const root = await temporary(t);
  const bytes = Buffer.alloc(2 * 1024 * 1024);
  const reusedName = name(bytes, false);
  const names = [reusedName, ...Array.from({ length: 31 }, (_, index) => `${index.toString(16).padStart(64, '0')}.sqlite.gz`)];
  for (const filename of names) {
    const file = await open(join(root, filename), 'wx');
    try { await file.truncate(bytes.length); } finally { await file.close(); }
  }
  assert.deepEqual(await publishPreviewBytes(root, reusedName, bytes), { reused: true });
  const extra = Buffer.from('new metadata');
  await assert.rejects(publishPreviewBytes(root, name(extra), extra), code('RESOURCE_LIMIT'));
  assert.equal((await readdir(root)).length, 32);
});
