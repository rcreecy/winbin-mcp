import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, realpath, rm, lstat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { encodeCatalog } from '../src/catalog.js';
import type { Catalog } from '../src/catalog.js';
import { verifyCatalogOffline, verifyUnpublishedCatalogOffline, trustedRootSha256 } from '../src/provenance.js';
import type { ProvenanceExecutor } from '../src/provenance.js';
import { WinbinError } from '../src/errors.js';

const roots = await readFile(new URL('../../trust/github-2026-12-02.jsonl', import.meta.url));
const version = 'gh version 2.101.0 (2026-09-15)\nhttps://github.com/cli/cli/releases/tag/v2.101.0\n';
const identity = 'https://github.com/rcreecy/winbin-mcp/.github/workflows/publish-data.yml@refs/heads/main';
const bundle = Buffer.from('{}\n');
const invocation = 'https://github.com/rcreecy/winbin-mcp/actions/runs/123/attempts/1';

// Synthetic release IDs, source revisions, shard descriptors and verifier outputs test policy only.
// No positive fixture below is a genuine Sigstore signature or publication/cryptographic acceptance proof.
function catalog(): Catalog {
  return { schemaVersion: 1, generation: 1, minimumClientVersion: '0.0.0', sourceCompletedAt: '2026-12-02T12:00:00.000Z',
    generator: { revision: 'a'.repeat(40), sourceRevision: 'b'.repeat(40), nodeVersion: 'v24.15.0', sqliteVersion: '3.51.3', zlibVersion: '1.3.1-e00f703' },
    coverage: { scope: 'windows-11-24h2-x64', state: 'processed_partial', packages: 1, observations: 1, globalDenominator: null, sourceFreshness: 'unknown' },
    shards: [{ id: 'windows-11-24h2-x64', snapshotId: `local:${'c'.repeat(64)}`, compression: 'gzip', file: `${'d'.repeat(64)}.sqlite.gz`,
      compressed: { sha256: 'd'.repeat(64), size: 1024 }, uncompressed: { sha256: 'e'.repeat(64), size: 8192 } }],
    publication: { state: 'published', repository: 'rcreecy/winbin-mcp', repositoryId: '1480954989',
      release: { id: '123', tag: 'data-1', immutable: true },
      workflow: { path: '.github/workflows/publish-data.yml', ref: 'refs/heads/main', sha: 'a'.repeat(40) }, assetId: '456' } };
}
function output(bytes = encodeCatalog(catalog())) {
  return { attestation: {}, verificationResult: {
    signature: { certificate: { sourceRepositoryIdentifier: '1480954989', sourceRepositoryURI: 'https://github.com/rcreecy/winbin-mcp',
      subjectAlternativeName: identity, issuer: 'https://token.actions.githubusercontent.com', sourceRepositoryRef: 'refs/heads/main',
      sourceRepositoryDigest: 'a'.repeat(40), buildSignerURI: identity, buildSignerDigest: 'a'.repeat(40), runnerEnvironment: 'github-hosted', runInvocationURI: invocation } },
    statement: { _type: 'https://in-toto.io/Statement/v1', predicateType: 'https://slsa.dev/provenance/v1',
      subject: [{ name: 'catalog.json', digest: { sha256: createHash('sha256').update(bytes).digest('hex') } }] },
  } };
}
function fake(values: unknown, cliVersion = version): ProvenanceExecutor {
  return async (_command, args) => ({ stdout: Buffer.from(args[0] === '--version' ? cliVersion : JSON.stringify(values)) });
}
function error(code: string) { return (value: unknown) => value instanceof WinbinError && value.code === code; }
async function temporary(run: (root: string) => Promise<void>): Promise<void> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'winbin-provenance-')));
  try { await run(root); }
  finally {
    const parent = await realpath(tmpdir()); const target = resolve(root);
    assert.equal(dirname(target), parent); assert.ok(basename(target).startsWith('winbin-provenance-'));
    await rm(target, { recursive: true });
  }
}

test('reviewed public root fixture matches the software trust pin exactly', () => {
  assert.equal(roots.length, 34634);
  assert.equal(createHash('sha256').update(roots).digest('hex'), trustedRootSha256);
  assert.equal(roots.toString('utf8').trimEnd().split('\n').length, 2);
});

test('unpublished build receipts remain distinct and never relax the published-catalog gate', () => temporary(async root => {
  const draft = catalog();
  draft.publication = { state: 'unpublished', repository: 'rcreecy/winbin-mcp', repositoryId: '1480954989', release: null, workflow: null, assetId: null };
  const bytes = encodeCatalog(draft);
  const receipt = await verifyUnpublishedCatalogOffline(bytes, bundle, roots, root, invocation, fake([output(bytes)]));
  assert.equal(receipt.profile, 'experimental-unpublished-build');
  assert.equal(receipt.productionSyncAuthorized, false);
  assert.equal(receipt.catalogSha256, createHash('sha256').update(bytes).digest('hex'));
  await assert.rejects(verifyCatalogOffline(bytes, bundle, roots, root, fake([output(bytes)])), error('UNSUPPORTED'));
  let calls = 0;
  await assert.rejects(verifyUnpublishedCatalogOffline(encodeCatalog(catalog()), bundle, roots, root, invocation,
    async () => { calls++; throw new Error('must not execute'); }), error('UNSUPPORTED'));
  assert.equal(calls, 0);
  const changed = output(bytes); changed.verificationResult.signature.certificate.sourceRepositoryIdentifier = '1';
  await assert.rejects(verifyUnpublishedCatalogOffline(bytes, bundle, roots, root, invocation, fake([changed])), error('INTEGRITY_FAILURE'));
  const wrongRoot = Buffer.from(roots); wrongRoot[0] = 0;
  await assert.rejects(verifyUnpublishedCatalogOffline(bytes, bundle, wrongRoot, root, invocation, fake([output(bytes)])), error('INTEGRITY_FAILURE'));
  for (const wrong of [invocation.replace('/123/', '/124/'), invocation.replace('/attempts/1', '/attempts/2')]) {
    await assert.rejects(verifyUnpublishedCatalogOffline(bytes, bundle, roots, root, wrong, fake([output(bytes)])), error('INTEGRITY_FAILURE'));
  }
  await assert.rejects(verifyUnpublishedCatalogOffline(bytes, bundle, roots, root, 'https://other.example/run', fake([output(bytes)])), error('INVALID_INPUT'));
  assert.deepEqual(await readdir(root), []);
}));

test('fake CLI policy contract uses fixed argv, isolated empty credentials and bounded process options', () => temporary(async root => {
  const bytes = encodeCatalog(catalog()); let calls = 0;
  const executor: ProvenanceExecutor = async (command, args, options) => {
    calls++;
    assert.equal(command, process.platform === 'win32' ? 'gh.exe' : 'gh');
    assert.equal(options.timeout, 8000); assert.equal(options.maxBuffer, 256 * 1024);
    assert.equal(options.windowsHide, true); assert.equal(options.encoding, 'buffer');
    assert.ok(typeof options.cwd === 'string');
    const directory = options.cwd as string;
    assert.equal(dirname(directory), root); assert.ok(basename(directory).startsWith('provenance-'));
    for (const forbidden of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NODE_OPTIONS', 'GIT_ASKPASS']) {
      assert.equal(Object.hasOwn(options.env!, forbidden), false);
    }
    assert.equal(options.env!.GH_HOST, 'github.com'); assert.equal(options.env!.GH_PROMPT_DISABLED, '1');
    assert.equal(options.env!.GH_NO_UPDATE_NOTIFIER, '1');
    assert.deepEqual(await readdir(options.env!.GH_CONFIG_DIR!), []);
    assert.deepEqual(await readdir(options.env!.GH_CACHE_DIR!), []);
    if (args[0] === '--version') { assert.deepEqual(args, ['--version']); return { stdout: Buffer.from(version) }; }
    assert.deepEqual(args, ['attestation', 'verify', join(directory, 'catalog.json'),
      '--hostname', 'github.com', '--repo', 'rcreecy/winbin-mcp', '--bundle', join(directory, 'bundle.jsonl'),
      '--custom-trusted-root', join(directory, 'trusted-root.jsonl'), '--cert-identity', identity,
      '--cert-oidc-issuer', 'https://token.actions.githubusercontent.com', '--source-ref', 'refs/heads/main',
      '--source-digest', 'a'.repeat(40), '--signer-digest', 'a'.repeat(40), '--predicate-type', 'https://slsa.dev/provenance/v1',
      '--digest-alg', 'sha256', '--deny-self-hosted-runners', '--format', 'json']);
    assert.deepEqual(await readFile(join(directory, 'catalog.json')), bytes);
    assert.deepEqual(await readFile(join(directory, 'bundle.jsonl')), bundle);
    assert.deepEqual(await readFile(join(directory, 'trusted-root.jsonl')), roots);
    return { stdout: Buffer.from(JSON.stringify([output(bytes)])) };
  };
  const receipt = await verifyCatalogOffline(bytes, bundle, roots, root, executor);
  assert.equal(calls, 2); assert.equal(receipt.profile, 'experimental-developer-offline');
  assert.equal(receipt.catalogSha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(receipt.trustedRootSha256, trustedRootSha256); assert.equal(receipt.sourceRevision, 'a'.repeat(40));
  assert.equal(receipt.verifiedAttestations, 1); assert.equal(receipt.productionSyncAuthorized, false);
  assert.deepEqual(await readdir(root), []);
}));

test('drafts, malformed catalogs, invalid root pin and all input size caps fail before scratch or process creation', () => temporary(async root => {
  const scratch = join(root, 'must-not-exist'); let calls = 0;
  const execute: ProvenanceExecutor = async () => { calls++; throw new Error('must not run'); };
  const draft = catalog(); draft.publication = { state: 'unpublished', repository: 'rcreecy/winbin-mcp', repositoryId: '1480954989', release: null, workflow: null, assetId: null };
  await assert.rejects(verifyCatalogOffline(encodeCatalog(draft), bundle, roots, scratch, execute), error('UNSUPPORTED'));
  await assert.rejects(verifyCatalogOffline(Buffer.from('{'), bundle, roots, scratch, execute), error('INTEGRITY_FAILURE'));
  const wrongRoot = Buffer.from(roots); wrongRoot[0] = 0;
  await assert.rejects(verifyCatalogOffline(encodeCatalog(catalog()), bundle, wrongRoot, scratch, execute), error('INTEGRITY_FAILURE'));
  for (const [catalogBytes, bundleBytes, rootBytes] of [
    [Buffer.alloc(64 * 1024 + 1), bundle, roots], [encodeCatalog(catalog()), Buffer.alloc(1024 * 1024 + 1), roots],
    [encodeCatalog(catalog()), bundle, Buffer.alloc(256 * 1024 + 1)],
  ]) await assert.rejects(verifyCatalogOffline(catalogBytes!, bundleBytes!, rootBytes!, scratch, execute), error('RESOURCE_LIMIT'));
  await assert.rejects(verifyCatalogOffline(encodeCatalog(catalog()), Buffer.alloc(0), roots, scratch, execute), error('INVALID_INPUT'));
  assert.equal(calls, 0);
  await assert.rejects(lstat(scratch), (value: unknown) => (value as NodeJS.ErrnoException).code === 'ENOENT');
}));

test('every verified row must match exact certificate policy, including numeric ID type and ref casing', () => temporary(async root => {
  const bytes = encodeCatalog(catalog());
  const changes = { sourceRepositoryIdentifier: 1480954989, sourceRepositoryURI: 'https://github.com/other/repo',
    subjectAlternativeName: `${identity}.evil`, issuer: 'https://other.example', sourceRepositoryRef: 'refs/heads/Main',
    sourceRepositoryDigest: 'b'.repeat(40), buildSignerURI: 'https://github.com/other/builder',
    buildSignerDigest: 'b'.repeat(40), runnerEnvironment: 'self-hosted' };
  for (const [key, value] of Object.entries(changes)) {
    const changed = output(); Object.assign(changed.verificationResult.signature.certificate, { [key]: value });
    await assert.rejects(verifyCatalogOffline(bytes, bundle, roots, root, fake([output(), changed])), error('INTEGRITY_FAILURE'));
  }
  const missing = output(); delete (missing.verificationResult.signature.certificate as Record<string, unknown>).sourceRepositoryIdentifier;
  await assert.rejects(verifyCatalogOffline(bytes, bundle, roots, root, fake([missing])), error('INTEGRITY_FAILURE'));
  assert.deepEqual(await readdir(root), []);
}));

test('statement type, predicate, subject count and exact SHA-256 catalog binding fail closed', () => temporary(async root => {
  const bytes = encodeCatalog(catalog());
  const variants: Array<(value: ReturnType<typeof output>) => void> = [
    value => { value.verificationResult.statement._type = 'https://in-toto.io/Statement/v0.1'; },
    value => { value.verificationResult.statement.predicateType = 'other'; },
    value => { value.verificationResult.statement.subject = []; },
    value => { value.verificationResult.statement.subject.push(value.verificationResult.statement.subject[0]!); },
    value => { value.verificationResult.statement.subject[0]!.digest.sha256 = '0'.repeat(64); },
    value => { Object.assign(value.verificationResult.statement.subject[0]!.digest, { sha512: '0'.repeat(128) }); },
  ];
  for (const change of variants) {
    const value = output(); change(value);
    await assert.rejects(verifyCatalogOffline(bytes, bundle, roots, root, fake([value])), error('INTEGRITY_FAILURE'));
  }
  assert.deepEqual(await readdir(root), []);
}));

test('empty, malformed and excessive verifier output cannot produce receipts', () => temporary(async root => {
  const bytes = encodeCatalog(catalog());
  for (const value of [[], {}, null, [null], [{ verificationResult: {} }], Array.from({ length: 5 }, () => output())]) {
    await assert.rejects(verifyCatalogOffline(bytes, bundle, roots, root, fake(value)), error('INTEGRITY_FAILURE'));
  }
  const malformed: ProvenanceExecutor = async (_command, args) => ({ stdout: Buffer.from(args[0] === '--version' ? version : '{') });
  await assert.rejects(verifyCatalogOffline(bytes, bundle, roots, root, malformed), error('INTEGRITY_FAILURE'));
  const oversized: ProvenanceExecutor = async () => ({ stdout: Buffer.alloc(256 * 1024 + 1) });
  await assert.rejects(verifyCatalogOffline(bytes, bundle, roots, root, oversized), error('RESOURCE_LIMIT'));
  assert.deepEqual(await readdir(root), []);
}));

test('unsupported CLI versions and process failures remain safe typed errors and clean scratch files', () => temporary(async root => {
  const bytes = encodeCatalog(catalog());
  await assert.rejects(verifyCatalogOffline(bytes, bundle, roots, root, fake([output()], version.replace('2.101.0', '2.100.0'))), error('UNSUPPORTED'));
  for (const [failure, code] of [[{ code: 'ENOENT' }, 'UNSUPPORTED'], [{ killed: true }, 'RESOURCE_LIMIT'],
    [{ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }, 'RESOURCE_LIMIT'], [{ code: 1, stderr: 'secret private path' }, 'INTEGRITY_FAILURE']] as const) {
    const execute: ProvenanceExecutor = async () => { throw failure; };
    await assert.rejects(verifyCatalogOffline(bytes, bundle, roots, root, execute), (value: unknown) =>
      value instanceof WinbinError && value.code === code && !value.message.includes('secret'));
  }
  assert.deepEqual(await readdir(root), []);
}));

test('caller buffers are snapshotted before asynchronous staging and policy checks', () => temporary(async root => {
  const bytes = encodeCatalog(catalog()); const original = Buffer.from(bytes); const rootBytes = Buffer.from(roots); const bundleBytes = Buffer.from(bundle);
  const execute: ProvenanceExecutor = async (_command, args) => {
    if (args[0] === '--version') {
      bytes.fill(0); rootBytes.fill(0); bundleBytes.fill(0);
      return { stdout: Buffer.from(version) };
    }
    assert.deepEqual(await readFile(args[2]!), original);
    return { stdout: Buffer.from(JSON.stringify([output(original), output(original)])) };
  };
  const result = await verifyCatalogOffline(bytes, bundleBytes, rootBytes, root, execute);
  assert.equal(result.verifiedAttestations, 2);
  assert.equal(result.catalogSha256, createHash('sha256').update(original).digest('hex'));
  assert.deepEqual(await readdir(root), []);
}));
