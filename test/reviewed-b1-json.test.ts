import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, realpathSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const sha = 'a'.repeat(64);
const reconstructed = { kb: 'KB1234567', componentVersion: '1.2.3.4', bytes: 100,
  sha256: sha, architecture: 'amd64', manifestDigestMatch: true };
const reconstruction = {
  schemaVersion: 1, evidenceKind: 'actual bounded offline PA31 component reconstruction',
  component: { name: 'test', architecture: 'amd64', language: 'neutral', publicKeyToken: '0123456789abcdef', filename: 'test.dll' },
  receipt: { dispatchSha256: sha, resultSha256: sha }, code: { workerSha256: sha }, forward: { outerSha256: sha },
  outputs: { baseline: reconstructed, descendant: reconstructed },
  actual: { appliedTransforms: 2, materializedBinaryBytes: 0, payloadExecution: false },
};

test('reviewed B1 admission commands reject digest-matching malformed UTF-8 before reading other inputs', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'winbin-b1-json-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ledger = join(root, 'construction.sqlite'), unavailable = join(root, 'unavailable.json');
  const input = join(root, 'reviewed.json'), association = join(root, 'association.json');
  function malformed(value: object) {
    const bytes = Buffer.from(JSON.stringify({ ...value, note: 'invalid-utf8-marker' }));
    bytes[bytes.indexOf('invalid-utf8-marker')] = 0xff;
    writeFileSync(input, bytes);
    return digest(bytes);
  }

  const baselineUpdate = '12345678-1234-4234-8234-123456789abc';
  const catalogDigest = malformed({ schemaVersion: 1, updateId: baselineUpdate, files: [{ sha256: Buffer.from(sha, 'hex').toString('base64') }],
    classification: 'declared', payloadDownloaded: false, upstreamCodeEvaluated: false });
  const associationBytes = Buffer.from(JSON.stringify({
    schemaVersion: 1, pairId: sha, product: 'Windows Server', branch: '24H2', architecture: 'x64',
    sourceRevision: 'a'.repeat(40), detailSha256: sha, evidenceSha256: sha,
    baseline: { updateId: baselineUpdate, outerSha256: sha, captureSha256: sha, manifestSha256: catalogDigest },
    descendant: { updateId: '12345678-1234-4234-8234-123456789abd', outerSha256: 'b'.repeat(64), captureSha256: 'b'.repeat(64), manifestSha256: 'b'.repeat(64) },
  }));
  writeFileSync(association, associationBytes);

  function refuse(script: string, args: string[]) {
    const run = spawnSync(process.execPath, [join('dist', 'scripts', script + '.js'), ...args],
      { encoding: 'utf8', timeout: 5000, maxBuffer: 16384 });
    assert.equal(run.error, undefined);
    assert.equal(run.status, 1);
    assert.equal(run.stdout, '');
    assert.match(run.stderr, /Reviewed evidence is not valid UTF-8/);
    assert.match(run.stderr, /INVALID_INPUT/);
    assert(!run.stderr.includes(unavailable));
    assert(!existsSync(ledger));
  }
  refuse('persist-b1-catalog-association', [ledger, association, digest(associationBytes), input, unavailable]);

  const reconstructionDigest = malformed(reconstruction);
  refuse('persist-b1-reconstruction', [ledger, sha, sha, input, reconstructionDigest, unavailable, sha]);
});

test('reconstruction and Catalog admission check Windows paths before filesystem lookup', { skip: process.platform !== 'win32' }, t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'winbin-b1-reconstruction-path-')));
  const validInput = join(root, 'reviewed.json');
  t.after(() => {
    rmSync(validInput, { force: true });
    rmdirSync(root);
  });
  const ledger = join(root, 'ledger.sqlite');
  const missingDevicePath = '\\\\?\\' + join(root, 'absent.json');
  const bytes = Buffer.from(JSON.stringify(reconstruction));
  writeFileSync(validInput, bytes);
  const checks = [
    ['persist-b1-reconstruction.js', ledger, sha, sha, missingDevicePath, sha, validInput, sha],
    ['persist-b1-reconstruction.js', ledger, sha, sha, validInput, digest(bytes), missingDevicePath, sha],
    ['persist-b1-catalog-association.js', ledger, missingDevicePath, sha, validInput, validInput],
    ['persist-b1-catalog-association.js', missingDevicePath, validInput, sha, validInput, validInput],
  ];
  for (const [script, ...args] of checks) {
    const run = spawnSync(process.execPath, [join('dist', 'scripts', script!), ...args],
      { encoding: 'utf8', timeout: 5000, maxBuffer: 16384 });
    assert.equal(run.error, undefined);
    assert.equal(run.status, 1);
    assert.equal(run.stdout, '');
    assert.match(run.stderr, /Offline historical verification requires a drive-qualified Windows file/);
    assert.match(run.stderr, /INVALID_INPUT/);
    assert.doesNotMatch(run.stderr, /ENOENT|absent\.json/);
    assert(!existsSync(ledger));
  }
});

test('Catalog admission leaves missing reviewed input and ledger directories absent', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'winbin-b1-existing-input-')));
  const receiptPath = join(root, 'association.json');
  const baselinePath = join(root, 'baseline.json');
  const descendantPath = join(root, 'descendant.json');
  const absentParent = join(root, 'missing');
  t.after(() => {
    for (const path of [receiptPath, baselinePath, descendantPath]) rmSync(path, { force: true });
    rmdirSync(root);
  });

  const baselineId = '12345678-1234-4234-8234-123456789abc';
  const descendantId = '12345678-1234-4234-8234-123456789abd';
  const descendantSha = 'b'.repeat(64);
  const declaration = (updateId: string, digests: string[]) => Buffer.from(JSON.stringify({
    schemaVersion: 1, classification: 'declared', updateId, payloadDownloaded: false, upstreamCodeEvaluated: false,
    files: digests.map(value => ({ sha256: Buffer.from(value, 'hex').toString('base64') })),
  }));
  const baseline = declaration(baselineId, [sha]);
  const descendant = declaration(descendantId, [sha, descendantSha]);
  const receipt = Buffer.from(JSON.stringify({
    schemaVersion: 1, pairId: sha, product: 'Windows Server', branch: '24H2', architecture: 'x64',
    sourceRevision: 'a'.repeat(40), detailSha256: sha, evidenceSha256: sha,
    baseline: { updateId: baselineId, outerSha256: sha, captureSha256: sha, manifestSha256: digest(baseline) },
    descendant: { updateId: descendantId, outerSha256: descendantSha, captureSha256: descendantSha, manifestSha256: digest(descendant) },
  }));
  writeFileSync(receiptPath, receipt);
  writeFileSync(baselinePath, baseline);
  writeFileSync(descendantPath, descendant);

  const ledger = join(root, 'ledger.sqlite');
  const receiptDigest = digest(receipt);
  for (const args of [
    [ledger, join(absentParent, 'association.json'), receiptDigest, baselinePath, descendantPath],
    [ledger, receiptPath, receiptDigest, join(absentParent, 'baseline.json'), descendantPath],
    [ledger, receiptPath, receiptDigest, baselinePath, join(absentParent, 'descendant.json')],
    [join(absentParent, 'ledger.sqlite'), receiptPath, receiptDigest, baselinePath, descendantPath],
  ]) {
    const run = spawnSync(process.execPath, [join('dist', 'scripts', 'persist-b1-catalog-association.js'), ...args],
      { encoding: 'utf8', timeout: 5000, maxBuffer: 16384 });
    assert.equal(run.error, undefined);
    assert.equal(run.status, 1);
    assert.equal(run.stdout, '');
    assert.match(run.stderr, /An existing input directory is required/);
    assert.match(run.stderr, /SNAPSHOT_UNAVAILABLE/);
    assert(!existsSync(absentParent));
    assert(!existsSync(ledger));
  }
});
