import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { lstat, open, opendir, rename, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, parse, resolve } from 'node:path';
import { z } from 'zod';
import { safeRoot } from './acquisition.js';
import { WinbinError } from './errors.js';
import { historicalCustodyPart } from './historical-streaming-custody.js';
import { verifyHistoricalFile } from './historical-streaming-identity.js';
import { acquireHistoricalWorkspaceLock, historicalWorkspaceLockName } from './historical-workspace-lock.js';

const sha = z.string().regex(/^[a-f0-9]{64}$/u);
const instant = z.iso.datetime({ precision: 3 });
const identitySchema = z.object({ sha256: sha, bytes: z.number().int().min(1).max(2 * 1024 ** 3) }).strict();
const scopeSchema = z.object({ schemaVersion: z.literal(1), policyId: z.string().regex(/^[a-z0-9-]{1,64}$/u) }).strict();
const directorySchema = scopeSchema.extend({ rootSha256: sha }).strict();
const policySchema = scopeSchema.extend({
  root: z.string().min(1).max(1024),
  artifactClass: z.literal('temporary-research-input'),
  principal: z.string().regex(/^(?:uid:[0-9]{1,10}|sid:S-[0-9-]{3,90})$/u),
  operations: z.tuple([z.literal('initialize'), z.literal('register'), z.literal('dispose')]),
  notBefore: instant, expiresAt: instant,
  retentionSeconds: z.number().int().min(0).max(30 * 86400),
  maxPerRun: z.number().int().min(1).max(8),
  deniedDigests: z.array(sha).max(64),
  holds: z.array(z.object({ sha256: sha, until: instant }).strict()).max(64),
}).strict();
const registrationSchema = scopeSchema.extend({
  identity: identitySchema, registeredAt: instant, eligibleAt: instant, policySha256: sha,
}).strict();
const attemptSchema = scopeSchema.extend({ registrationSha256: sha, startedAt: instant, policySha256: sha }).strict();
const receiptSchema = attemptSchema.extend({ attemptSha256: sha, verifiedAbsentAt: instant, outcome: z.literal('disposed') }).strict();

const marker = '.managed-custody.json';
const maxEntries = 256;
const checkBytes = 48 * 1024;
const exceptionOutcome = z.enum(['interrupted', 'externally-missing', 'unregistered', 'refused', 'denied']);
const checkSchema = directorySchema.extend({
  runId: z.uuid(), policySha256: sha, startedAt: instant, finishedAt: instant,
  lastSuccessfulCheckAt: instant.nullable(), outcome: z.enum(['checked', 'exceptions']),
  exceptions: z.array(z.object({ sha256: sha, outcome: exceptionOutcome, code: z.string().regex(/^[A-Z_]{1,32}$/u).optional() }).strict()).max(maxEntries),
}).strict();
// This separately denied legacy operation cannot be adopted by a standing policy.
const deniedLegacy = '98468e49abc8be5413e304f08a21e26558d7dd5ecf56a3863f874dce62bca1a3';
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const now = () => new Date().toISOString();

function refuse(message: string): never { throw new WinbinError('OFFLINE', message); }
function integrity(message: string): never { throw new WinbinError('INTEGRITY_FAILURE', message); }
const present = (path: string) => lstat(path, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
  if (error.code !== 'ENOENT') throw error;
  return undefined;
});

/** Read a small immutable control record without following its leaf or trusting its pre-open length. */
export async function readCustodyControl(path: string, maximumBytes = 8192) {
  const file = await present(path);
  if (!file?.isFile() || file.nlink !== 1n || file.ino === 0n || file.size > BigInt(maximumBytes)) {
    return integrity('Custody control record is absent, unsafe or oversized.');
  }
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const matches = (value: BigIntStats | undefined) => value?.isFile() && value.nlink === 1n && value.ino === file.ino &&
      value.dev === file.dev && value.size === file.size && value.mtimeNs === file.mtimeNs && value.ctimeNs === file.ctimeNs;
    if (!matches(await handle.stat({ bigint: true }))) return integrity('Custody control record changed while opening.');
    const buffer = Buffer.alloc(Number(file.size) + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (BigInt(offset) !== file.size || !matches(await handle.stat({ bigint: true })) || !matches(await present(path))) {
      return integrity('Custody control record changed while reading.');
    }
    return buffer.subarray(0, offset);
  } finally { await handle.close(); }
}

function decode<S extends z.ZodType>(schema: S, buffer: Buffer): z.infer<S> {
  try { return schema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer))); }
  catch { return integrity('Custody control record is malformed.'); }
}

async function writeRecord(path: string, record: unknown) {
  const bytes = Buffer.from(JSON.stringify(record) + '\n');
  const handle = await open(path, 'wx', 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
  return digest(bytes);
}

function validateAuthority(bytes: Buffer, selector: string | undefined, principal: string) {
  const policySha256 = digest(bytes);
  if (selector !== policySha256) refuse('No current standing authority for managed custody.');
  const policy = decode(policySchema, bytes);
  if (policy.principal !== principal || policy.notBefore >= policy.expiresAt ||
    now() < policy.notBefore || now() >= policy.expiresAt) refuse('Managed custody authority is out of scope or expired.');
  // Require an exact canonical path spelling and exclude filesystem roots and UNC/network forms.
  if (!isAbsolute(policy.root) || resolve(policy.root) !== policy.root ||
    parse(policy.root).root === policy.root || /^[\\/]{2}/u.test(policy.root)) {
    refuse('Managed custody requires an exact local directory.');
  }
  return { policy, policySha256 };
}

async function entries(root: string) {
  const names: string[] = [];
  for await (const item of await opendir(root)) {
    if (names.length === maxEntries) throw new WinbinError('RESOURCE_LIMIT', 'Managed custody directory exceeds the entry limit.');
    names.push(item.name);
  }
  return names.sort();
}

type Command = { mode: 'initialize' | 'run' } | { mode: 'register'; sha256: string; bytes: number };

export function historicalCustodyPrincipal(): string {
  if (process.platform !== 'win32') {
    if (!process.geteuid) return refuse('The effective custody identity is unavailable.');
    return `uid:${process.geteuid()}`;
  }
  const systemRoot = process.env.SystemRoot;
  if (!systemRoot || !/^[a-z]:\\[^\\]/iu.test(systemRoot)) return refuse('The system executable directory is unavailable.');
  const result = execFileSync(join(systemRoot, 'System32', 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], {
    encoding: 'utf8', maxBuffer: 4096, timeout: 5000, windowsHide: true,
  });
  const sid = /,"(S-[0-9-]{3,90})"\s*$/u.exec(result)?.[1];
  if (!sid) return refuse('The effective custody SID is unavailable.');
  return `sid:${sid}`;
}

/** Internal local maintenance only. The caller supplies its OS principal and current protected policy selection. */
export async function maintainHistoricalCustody(command: Command, authority: Buffer, selector: string | undefined,
  principal: string, readCurrentPolicy: () => Promise<Buffer>) {
  const { policy, policySha256 } = validateAuthority(authority, selector, principal);
  const recheck = async () => validateAuthority(await readCurrentPolicy(), selector, principal);
  const scope = { schemaVersion: 1 as const, policyId: policy.policyId };
  const permitted = (hash: string) => hash !== deniedLegacy && !policy.deniedDigests.includes(hash);
  const original = await present(policy.root);
  if (!original && command.mode !== 'initialize') refuse('Managed custody must be initialized first.');
  if (!original && !(await present(dirname(policy.root)))?.isDirectory()) refuse('Managed custody parent must already exist.');
  await recheck();
  const root = await safeRoot(policy.root);
  if (root !== policy.root) refuse('Managed custody directory was redirected.');
  const rootSha256 = digest(Buffer.from(root));
  const unlock = await acquireHistoricalWorkspaceLock(root);
  try {
    const directory = await present(root);
    if (!directory?.isDirectory() || directory.ino === 0n || (original && (directory.ino !== original.ino || directory.dev !== original.dev))) {
      return integrity('Managed custody directory identity changed.');
    }
    if (command.mode === 'initialize') {
      if ((await entries(root)).some(name => name !== historicalWorkspaceLockName)) refuse('Initialize only an empty custody directory.');
      await recheck();
      await writeRecord(join(root, marker), { ...scope, rootSha256 });
      return { ...scope, outcome: 'initialized' as const };
    }
    const registeredRoot = decode(directorySchema, await readCustodyControl(join(root, marker)));
    if (registeredRoot.policyId !== policy.policyId || registeredRoot.rootSha256 !== rootSha256) {
      refuse('Managed custody directory belongs to another policy scope.');
    }
    if (await present(join(root, historicalCustodyPart))) {
      throw new WinbinError('RESOURCE_LIMIT', 'Unfinished staging prevents custody maintenance.');
    }
    if (command.mode === 'register') {
      const identity = identitySchema.safeParse({ sha256: command.sha256, bytes: command.bytes });
      if (!identity.success) throw new WinbinError('INVALID_INPUT', 'Invalid managed custody registration identity.');
      const leaf = identity.data.sha256;
      if (!permitted(leaf)) refuse('Artifact is excluded from standing custody authority.');
      verifyHistoricalFile(join(root, leaf + '.bin'), identity.data, []);
      const path = join(root, leaf + '.registered.json');
      if (await present(path)) {
        const existing = decode(registrationSchema, await readCustodyControl(path));
        if (existing.policyId !== policy.policyId || existing.identity.sha256 !== leaf || existing.identity.bytes !== command.bytes) {
          return integrity('Existing custody registration has a different identity.');
        }
        return { ...existing, outcome: 'registered' as const };
      }
      if ((await entries(root)).length > maxEntries - 5) throw new WinbinError('RESOURCE_LIMIT', 'No space for custody records.');
      await recheck();
      const registeredAt = now();
      const registration = { ...scope, identity: identity.data, registeredAt,
        eligibleAt: new Date(Date.parse(registeredAt) + policy.retentionSeconds * 1000).toISOString(), policySha256 };
      await writeRecord(path, registration);
      return { ...registration, outcome: 'registered' as const };
    }

    const checkPath = join(root, '.custody-last-run.json');
    const pendingCheck = join(root, '.custody-last-run.pending');
    let names = await entries(root);
    const startedAt = now();
    const loadCheck = async (path: string) => {
      if (!(await present(path))) return null;
      const record = decode(checkSchema, await readCustodyControl(path, checkBytes));
      if (record.policyId !== policy.policyId || record.rootSha256 !== rootSha256 ||
        record.startedAt > record.finishedAt || record.finishedAt > startedAt ||
        (record.lastSuccessfulCheckAt !== null && record.lastSuccessfulCheckAt > record.finishedAt) ||
        (record.outcome === 'checked' && record.lastSuccessfulCheckAt !== record.finishedAt) ||
        (record.outcome === 'checked') !== (record.exceptions.length === 0)) {
        integrity('Custody run record conflicts with the current scope.');
      }
      return record;
    };
    let prior = await loadCheck(checkPath);
    const pending = await loadCheck(pendingCheck);
    if (pending) {
      if (pending.policySha256 !== policySha256 ||
        (prior && (pending.runId === prior.runId || pending.startedAt < prior.finishedAt)) ||
        (pending.outcome === 'exceptions' && pending.lastSuccessfulCheckAt !== (prior?.lastSuccessfulCheckAt ?? null))) {
        integrity('Interrupted custody run reporting requires reconciliation.');
      }
      await recheck();
      await rename(pendingCheck, checkPath);
      prior = pending;
      names = await entries(root);
    }
    const reportSlots = prior ? 1 : 2;
    if (names.length + reportSlots > maxEntries) throw new WinbinError('RESOURCE_LIMIT', 'No space for custody run evidence.');
    const results: Array<{ sha256: string; outcome: string; code?: string; verifiedAbsentAt?: string }> = [];
    let charged = 0;
    const registered = new Set(names.filter(name => /^[a-f0-9]{64}\.registered\.json$/u.test(name)).map(name => name.slice(0, 64)));
    for (const name of names) {
      if (/^[a-f0-9]{64}\.bin$/u.test(name) && !registered.has(name.slice(0, 64))) {
        results.push({ sha256: name.slice(0, 64), outcome: 'unregistered' });
        continue;
      }
      const leaf = /^([a-f0-9]{64})\.registered\.json$/u.exec(name)?.[1];
      if (!leaf) continue;
      const result = { sha256: leaf };
      try {
        if (!permitted(leaf)) { results.push({ ...result, outcome: 'denied' }); continue; }
        const registrationBytes = await readCustodyControl(join(root, name));
        const registration = decode(registrationSchema, registrationBytes);
        if (registration.policyId !== policy.policyId || registration.identity.sha256 !== leaf ||
          registration.registeredAt > registration.eligibleAt || registration.registeredAt > now()) {
          integrity('Custody registration conflicts with its directory or retention identity.');
        }
        const registrationSha256 = digest(registrationBytes);
        const payload = join(root, leaf + '.bin');
        const file = await present(payload);
        const attemptPath = join(root, leaf + '.disposition-attempt.json');
        const receiptPath = join(root, leaf + '.disposition.json');
        if (await present(receiptPath)) {
          const receipt = decode(receiptSchema, await readCustodyControl(receiptPath));
          const attemptBytes = await readCustodyControl(attemptPath);
          const attempt = decode(attemptSchema, attemptBytes);
          if (file || receipt.policyId !== policy.policyId || receipt.registrationSha256 !== registrationSha256 ||
            receipt.attemptSha256 !== digest(attemptBytes) || attempt.registrationSha256 !== registrationSha256 ||
            attempt.policyId !== receipt.policyId || attempt.startedAt !== receipt.startedAt || attempt.policySha256 !== receipt.policySha256 ||
            receipt.startedAt < registration.eligibleAt || receipt.verifiedAbsentAt < receipt.startedAt ||
            receipt.verifiedAbsentAt > now()) integrity('Custody disposition evidence conflicts with current state.');
          results.push({ ...result, outcome: 'disposed', verifiedAbsentAt: receipt.verifiedAbsentAt });
        } else if (await present(attemptPath)) {
          results.push({ ...result, outcome: 'interrupted' });
        } else if (!file) {
          results.push({ ...result, outcome: 'externally-missing' });
        } else if (registration.eligibleAt > now() || policy.holds.some(hold => hold.sha256 === leaf && hold.until > now())) {
          results.push({ ...result, outcome: 'retained' });
        } else if (charged >= policy.maxPerRun || names.length + reportSlots + (charged + 1) * 2 > maxEntries) {
          results.push({ ...result, outcome: 'deferred' });
        } else {
          charged++;
          verifyHistoricalFile(payload, registration.identity, []);
          await recheck();
          const attempt = { ...scope, registrationSha256, startedAt: now(), policySha256 };
          if (attempt.startedAt < registration.eligibleAt) refuse('Retention is currently in effect.');
          const attemptSha256 = await writeRecord(attemptPath, attempt);
          await recheck();
          const current = await present(payload);
          const currentRoot = await present(root);
          if (!current?.isFile() || current.nlink !== 1n || current.ino !== file.ino || current.dev !== file.dev ||
              current.size !== file.size || current.ctimeNs !== file.ctimeNs || current.mtimeNs !== file.mtimeNs ||
              !currentRoot?.isDirectory() || currentRoot.ino !== directory.ino || currentRoot.dev !== directory.dev) {
            integrity('Custody artifact or directory changed before disposition.');
          }
          await unlink(payload);
          if (await present(payload)) integrity('Custody artifact remains after disposition.');
          const receipt = { ...attempt, attemptSha256, verifiedAbsentAt: now(), outcome: 'disposed' as const };
          await writeRecord(receiptPath, receipt);
          results.push({ ...result, outcome: receipt.outcome, verifiedAbsentAt: receipt.verifiedAbsentAt });
        }
      } catch (error) {
        results.push({ ...result, outcome: 'refused', code: error instanceof WinbinError ? error.code : 'INTEGRITY_FAILURE' });
      }
    }
    const exceptions = results.flatMap(({ sha256, outcome, code }) => {
      const parsed = exceptionOutcome.safeParse(outcome);
      return parsed.success ? [{ sha256, outcome: parsed.data, ...(code ? { code } : {}) }] : [];
    });
    const finishedAt = now();
    if (finishedAt < startedAt) integrity('Custody run clock moved backwards.');
    const check = checkSchema.parse({
      ...scope, rootSha256, runId: randomUUID(), policySha256, startedAt, finishedAt,
      lastSuccessfulCheckAt: exceptions.length ? prior?.lastSuccessfulCheckAt ?? null : finishedAt,
      outcome: exceptions.length ? 'exceptions' : 'checked', exceptions,
    });
    await writeRecord(pendingCheck, check);
    await rename(pendingCheck, checkPath);
    return { ...scope, check, results };
  } finally { await unlock(); }
}
