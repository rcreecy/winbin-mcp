import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parserWorkerEnvironment } from '../src/worker-environment.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { inspectHistoricalPackage, inspectHistoricalPackageMembers, validateHistoricalPackageDescriptor } from '../src/historical-package.js';
import type { HistoricalPackageDescriptor } from '../src/historical-package.js';
import { inspectCab } from '../src/cab.js';
import { admitHistoricalStructuralResult } from '../src/historical-structural.js';
import { reconcileHistoricalMemberSize } from '../src/historical-member-reconciliation.js';
import { WinbinError } from '../src/errors.js';

const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const code = (expected: string) => (error: unknown) => error instanceof WinbinError && error.code === expected;
// Structural fixtures only: no vendor payloads, execution or reconstructed historical assertions.
function pe(plus = true): Buffer {
  const bytes = Buffer.alloc(512); bytes.writeUInt16LE(0x5a4d, 0); bytes.writeUInt32LE(64, 0x3c);
  bytes.writeUInt32LE(0x4550, 64); bytes.writeUInt16LE(plus ? 0x8664 : 0x14c, 68); bytes.writeUInt16LE(1, 70);
  bytes.writeUInt32LE(123, 72); bytes.writeUInt16LE(plus ? 240 : 224, 84); bytes.writeUInt16LE(plus ? 0x20b : 0x10b, 88);
  bytes.writeUInt32LE(4096, 144); bytes.writeUInt32LE(16, plus ? 196 : 180);
  bytes.write('.text', plus ? 328 : 312, 'ascii'); bytes.writeUInt32LE(16, (plus ? 328 : 312) + 16);
  bytes.writeUInt32LE(400, (plus ? 328 : 312) + 20); bytes.writeUInt32LE(0x60000020, (plus ? 328 : 312) + 36);
  bytes.fill(0xa5, 400); return bytes;
}
function cab(entries: Array<{ name: string; bytes: Buffer }> = [{ name: 'selected.dll', bytes: pe() }]): Buffer {
  const table = entries.reduce((size, entry) => size + 17 + Buffer.byteLength(entry.name), 0), dataOffset = 44 + table;
  const payload = Buffer.concat(entries.map(entry => entry.bytes)), bytes = Buffer.alloc(dataOffset + 8 + payload.length);
  bytes.write('MSCF'); bytes.writeUInt32LE(bytes.length, 8); bytes.writeUInt32LE(44, 16); bytes[24] = 3; bytes[25] = 1;
  bytes.writeUInt16LE(1, 26); bytes.writeUInt16LE(entries.length, 28); bytes.writeUInt32LE(dataOffset, 36); bytes.writeUInt16LE(1, 40);
  let cursor = 44, offset = 0;
  for (const entry of entries) {
    bytes.writeUInt32LE(entry.bytes.length, cursor); bytes.writeUInt32LE(offset, cursor + 4); bytes.write(entry.name, cursor + 16);
    cursor += 17 + Buffer.byteLength(entry.name); offset += entry.bytes.length;
  }
  bytes.writeUInt16LE(payload.length, dataOffset + 4); bytes.writeUInt16LE(payload.length, dataOffset + 6); payload.copy(bytes, dataOffset + 8); return bytes;
}
function descriptor(bytes: Buffer): HistoricalPackageDescriptor {
  return { schemaVersion: 1, packageId: null, updateId: null, revision: null,
    sourceUrl: 'https://catalog.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/11111111-1111-1111-1111-111111111111/public/synthetic.cab',
    sha256: digest(bytes), size: bytes.length };
}

for (const plus of [false, true]) test(`historical package verifies raw constraints and observes selected ${plus ? 'PE32+' : 'PE32'} only`, () => {
  const artifact = pe(plus), bytes = cab([{ name: 'folder/Selected.dll', bytes: artifact }, { name: 'deferred.txt', bytes: Buffer.from('deferred') }]);
  const result = inspectHistoricalPackage(bytes, descriptor(bytes), 'selected.dll');
  assert.equal(result.input.actualSha256, digest(bytes)); assert.deepEqual(result.input.checks, { rawSha256: 'verified', rawSize: 'verified' });
  assert.equal(result.input.descriptor.packageId, null); assert.equal(result.selected.filename, 'Selected.dll');
  assert.equal(result.selected.rawSha256, digest(artifact)); assert.equal(result.selected.rawBytes, artifact.length);
  assert.equal(result.selected.pe!.format, plus ? 'PE32+' : 'PE32'); assert.equal(result.selected.pe!.sizeOfImage, 4096);
  assert.equal(result.selected.pe!.timestamp, 123); assert.equal(result.selected.status, 'observed-pe');
  assert.deepEqual(result.inventory, { files: 2, folders: 1, declaredExpandedBytes: artifact.length + 8, unselectedFiles: 1, classification: 'inventory-only' });
  for (const phase of Object.values(result.metrics)) for (const value of Object.values(phase)) assert.ok(Number.isFinite(value) && value >= 0);
  assert.ok(result.limitations.includes('future_extractors_may_require_reacquisition'));
});

test('raw digest verification precedes CAB envelope interpretation; trailer stays explicitly unresolved', () => {
  const body = cab(), bytes = Buffer.concat([body, Buffer.from('unparsed synthetic trailer')]), expected = descriptor(bytes);
  const result = inspectHistoricalPackage(bytes, expected, 'selected.dll');
  assert.equal(result.envelope.bodyBytes, body.length); assert.equal(result.envelope.unresolvedTrailerBytes, bytes.length - body.length);
  assert.ok(result.limitations.includes('trailer_unparsed')); assert.throws(() => inspectCab(bytes), code('INTEGRITY_FAILURE'));
  const changed = Buffer.from(bytes); changed[changed.length - 1] = changed[changed.length - 1]! ^ 1;
  assert.throws(() => inspectHistoricalPackage(changed, expected, 'selected.dll'), code('INTEGRITY_FAILURE'));
});

test('attempt metrics and source aliases do not redefine the content/config extraction key', () => {
  const bytes = cab(), first = inspectHistoricalPackage(bytes, descriptor(bytes), 'selected.dll');
  const second = inspectHistoricalPackage(bytes, { ...descriptor(bytes), packageId: 'observed-package', updateId: '11111111-1111-1111-1111-111111111111', revision: '2' }, 'SELECTED.DLL');
  assert.equal(first.extractionKey, second.extractionKey); assert.equal(first.profile.configurationSha256, second.profile.configurationSha256);
  assert.notDeepEqual(first.input.descriptor, second.input.descriptor);
  assert.equal(JSON.stringify(first).includes('metrics_are_attempt_observations_not_content_identity'), true);
});

test('descriptor rejects missing/unknown fields, unsafe locations and resource-bound changes', () => {
  const bytes = cab(), base = descriptor(bytes);
  for (const bad of [{ ...base, extra: true }, { ...base, packageId: '../private' }, { ...base, updateId: '' }, { ...base, updateId: 'not-a-uuid' }, { ...base, sha256: 'F'.repeat(64) },
    { ...base, size: 0 }, { ...base, revision: 'x'.repeat(129) }, { ...base, sourceUrl: base.sourceUrl + '?secret=value' },
    { ...base, sourceUrl: base.sourceUrl.replace('catalog.sf.dl.delivery.mp.microsoft.com', 'foreign.invalid') },
    { ...base, sourceUrl: base.sourceUrl.replace('https:', 'http:') }, { ...base, sourceUrl: base.sourceUrl.replace('https://', 'https://user:password@') }]) {
    assert.throws(() => validateHistoricalPackageDescriptor(bad), code('INVALID_INPUT'));
  }
  const missing = { ...base } as Partial<HistoricalPackageDescriptor>; delete missing.revision;
  assert.throws(() => validateHistoricalPackageDescriptor(missing), code('INVALID_INPUT'));
  assert.throws(() => validateHistoricalPackageDescriptor({ ...base, schemaVersion: 2 }), code('INCOMPATIBLE_SCHEMA'));
  assert.throws(() => validateHistoricalPackageDescriptor({ ...base, size: 64 * 1024 * 1024 + 1 }), code('RESOURCE_LIMIT'));
});

test('expected size and digest mismatches fail rather than adopting parser output', () => {
  const bytes = cab();
  assert.throws(() => inspectHistoricalPackage(bytes, { ...descriptor(bytes), size: bytes.length + 1 }, 'selected.dll'), code('INTEGRITY_FAILURE'));
  assert.throws(() => inspectHistoricalPackage(bytes, { ...descriptor(bytes), sha256: '0'.repeat(64) }, 'selected.dll'), code('INTEGRITY_FAILURE'));
});

test('selection is a safe unique inventory basename with explicit missing/ambiguous outcomes', () => {
  const bytes = cab();
  for (const filename of ['../selected.dll', '/selected.dll', 'folder/selected.dll', 'C:\\selected.dll', '*.dll', '.', '..']) {
    assert.throws(() => inspectHistoricalPackage(bytes, descriptor(bytes), filename), code('INVALID_INPUT'));
  }
  assert.throws(() => inspectHistoricalPackage(bytes, descriptor(bytes), 'missing.dll'), code('NO_MATCH'));
  const ambiguous = cab([{ name: 'a/selected.dll', bytes: pe() }, { name: 'b/selected.dll', bytes: pe() }]);
  assert.throws(() => inspectHistoricalPackage(ambiguous, descriptor(ambiguous), 'selected.dll'), code('AMBIGUOUS'));
});

test('malformed envelopes and unsafe/unsupported CAB constructs remain fail closed', () => {
  for (const length of [0, 35, 0xffffffff]) {
    const bytes = cab(); bytes.writeUInt32LE(length, 8);
    assert.throws(() => inspectHistoricalPackage(bytes, descriptor(bytes), 'selected.dll'), code('INTEGRITY_FAILURE'));
  }
  const unsafe = cab([{ name: '../selected.dll', bytes: pe() }]);
  assert.throws(() => inspectHistoricalPackage(unsafe, descriptor(unsafe), 'selected.dll'), code('INTEGRITY_FAILURE'));
  const unsupported = cab(); unsupported.writeUInt16LE(3, 42);
  assert.throws(() => inspectHistoricalPackage(unsupported, descriptor(unsupported), 'selected.dll'), code('UNSUPPORTED'));
});

test('unsupported selected content is classified explicitly while malformed PE is rejected', () => {
  const text = cab([{ name: 'selected.dll', bytes: Buffer.from('Not a PE') }]);
  const result = inspectHistoricalPackage(text, descriptor(text), 'selected.dll');
  assert.equal(result.selected.status, 'unsupported-format'); assert.equal(result.selected.pe, null); assert.equal(result.selected.rawBytes, 8);
  const artifact = pe(); artifact.writeUInt16LE(0x107, 88); const unsupported = cab([{ name: 'selected.dll', bytes: artifact }]);
  assert.equal(inspectHistoricalPackage(unsupported, descriptor(unsupported), 'selected.dll').selected.status, 'unsupported-format');
  const malformed = cab([{ name: 'selected.dll', bytes: Buffer.from('MZbroken') }]);
  assert.throws(() => inspectHistoricalPackage(malformed, descriptor(malformed), 'selected.dll'), code('INTEGRITY_FAILURE'));
});

test('structural profile enumerates eligible members, hashes sections, preserves duplicate membership and classifies malformed input', () => {
  const artifact = pe(), bytes = cab([{ name: 'a.dll', bytes: artifact }, { name: 'b.exe', bytes: artifact },
    { name: 'bad.dll', bytes: Buffer.from('MZbroken') }, { name: 'note.txt', bytes: Buffer.from('not eligible') }]);
  const result = inspectHistoricalPackageMembers(bytes, descriptor(bytes));
  assert.equal(result.profile.id, 'cab-structural-v1'); assert.equal(result.inventory.files, 4); assert.equal(result.inventory.eligibleMembers, 3);
  assert.equal(result.inventory.malformedMembers, 1); assert.equal(result.inventory.uniqueContent, 2); assert.equal(result.inventory.coverage, 'partial');
  assert.equal(result.members[0]!.status, 'observed-pe'); assert.equal(result.members[0]!.pe!.sections[0]!.name, '.text');
  assert.equal(result.members[0]!.pe!.sections[0]!.rawSize, 16); assert.equal(result.members[0]!.pe!.sections[0]!.rawSha256, digest(Buffer.alloc(16, 0xa5)));
  assert.equal(result.members[1]!.duplicateOf, 'a.dll'); assert.equal(result.members[2]!.status, 'malformed');
  assert.ok(result.limitations.includes('imports_exports_debug_version_load_configuration_deferred'));
  assert.equal(admitHistoricalStructuralResult(result, descriptor(bytes)).members.length, 3);
  assert.throws(() => admitHistoricalStructuralResult({ ...result, input: { ...result.input, actualSha256: '0'.repeat(64) } }, descriptor(bytes)), code('INTEGRITY_FAILURE'));
});

test('structural admission binds member bytes, PE identity, section extents and duplicate references', () => {
  const artifact = pe(), bytes = cab([{ name: 'a.dll', bytes: artifact }, { name: 'b.exe', bytes: artifact }]), base = inspectHistoricalPackageMembers(bytes, descriptor(bytes));
  assert.throws(() => admitHistoricalStructuralResult({ ...base, members: [{ ...base.members[0]!, rawBytes: base.members[0]!.rawBytes + 1 }, base.members[1]!] }, descriptor(bytes)), code('INTEGRITY_FAILURE'));
  assert.throws(() => admitHistoricalStructuralResult({ ...base, members: [{ ...base.members[0]!, pe: { ...base.members[0]!.pe!, base: { ...base.members[0]!.pe!.base, sha256: '0'.repeat(64) } } }, base.members[1]!] }, descriptor(bytes)), code('INTEGRITY_FAILURE'));
  assert.throws(() => admitHistoricalStructuralResult({ ...base, members: [{ ...base.members[0]!, pe: { ...base.members[0]!.pe!, sections: [{ ...base.members[0]!.pe!.sections[0]!, rawOffset: base.members[0]!.rawBytes } ] } }, base.members[1]!] }, descriptor(bytes)), code('INTEGRITY_FAILURE'));
  assert.throws(() => admitHistoricalStructuralResult({ ...base, members: [{ ...base.members[0]!, duplicateOf: 'missing.dll' }, base.members[1]!] }, descriptor(bytes)), code('INTEGRITY_FAILURE'));
});

test('structural profile preserves explicit partial coverage when no eligible members exist', () => {
  const bytes = cab([{ name: 'note.txt', bytes: Buffer.from('not eligible') }]), result = inspectHistoricalPackageMembers(bytes, descriptor(bytes));
  assert.equal(result.inventory.eligibleMembers, 0); assert.equal(result.inventory.coverage, 'partial'); assert.deepEqual(result.members, []);
  assert.equal(admitHistoricalStructuralResult(result, descriptor(bytes)).inventory.eligibleMembers, 0);
});

test('versioned structural intelligence profile preserves absent groups without weakening v1', () => {
  const bytes = cab([{ name: 'a.dll', bytes: pe() }]), result = inspectHistoricalPackageMembers(bytes, descriptor(bytes), true);
  assert.equal(result.profile.id, 'cab-structural-v2'); assert.equal(result.members[0]!.pe!.profile, 'pe-structure-v2');
  assert.equal(result.members[0]!.pe!.imports.status, 'absent'); assert.equal(result.members[0]!.pe!.delayImports.status, 'absent'); assert.equal(result.members[0]!.pe!.exports.status, 'absent');
  assert.equal(admitHistoricalStructuralResult(result, descriptor(bytes)).profile.id, 'cab-structural-v2');
});

test('overflowing export ordinals remain a malformed member beside valid package evidence', () => {
  const invalid = Buffer.alloc(1024); pe().copy(invalid);
  invalid.writeUInt32LE(512, 336); invalid.writeUInt32LE(4096, 340);
  invalid.writeUInt32LE(512, 344); invalid.writeUInt32LE(512, 348);
  invalid.writeUInt32LE(4096, 200); invalid.writeUInt32LE(40, 204);
  invalid.writeUInt32LE(0xffffffff, 528); invalid.writeUInt32LE(2, 532); invalid.writeUInt32LE(0x1040, 540);
  invalid.writeUInt32LE(0x2000, 576); invalid.writeUInt32LE(0x2010, 580);
  const bytes = cab([{ name: 'bad.dll', bytes: invalid }, { name: 'good.dll', bytes: pe() }]);
  const result = inspectHistoricalPackageMembers(bytes, descriptor(bytes), true);
  assert.deepEqual(result.members.map(member => member.status), ['malformed', 'observed-pe']);
  assert.equal(result.inventory.malformedMembers, 1);
  assert.equal(admitHistoricalStructuralResult(result, descriptor(bytes)).members.length, 2);
});

test('versioned debug profile preserves absent debug groups and v2 compatibility', () => {
  const bytes = cab([{ name: 'a.dll', bytes: pe() }]), result = inspectHistoricalPackageMembers(bytes, descriptor(bytes), 'debug');
  assert.equal(result.profile.id, 'cab-structural-v3'); assert.equal(result.members[0]!.pe!.profile, 'pe-structure-v3');
  assert.equal(result.members[0]!.pe!.debug.status, 'absent');
  assert.equal(admitHistoricalStructuralResult(result, descriptor(bytes)).profile.id, 'cab-structural-v3');
});

test('versioned fixed metadata profile preserves absent version groups and v3 compatibility', () => {
  const bytes = cab([{ name: 'a.dll', bytes: pe() }]), result = inspectHistoricalPackageMembers(bytes, descriptor(bytes), 'version');
  assert.equal(result.profile.id, 'cab-structural-v4'); assert.equal(result.members[0]!.pe!.profile, 'pe-structure-v4');
  assert.equal(result.members[0]!.pe!.version.status, 'absent');
  assert.equal(admitHistoricalStructuralResult(result, descriptor(bytes)).profile.id, 'cab-structural-v4');
  const inconsistent = structuredClone(result), observed = inconsistent.members[0]!.pe;
  if (observed?.profile === 'pe-structure-v4') observed.fieldGroups.debug = 'observed';
  assert.throws(() => admitHistoricalStructuralResult(inconsistent, descriptor(bytes)), code('INTEGRITY_FAILURE'));
});

test('bounded load-configuration profile preserves absent groups without changing v4', () => {
  const bytes = cab([{ name: 'a.dll', bytes: pe() }]), result = inspectHistoricalPackageMembers(bytes, descriptor(bytes), 'load-configuration');
  assert.equal(result.profile.id, 'cab-structural-v5'); assert.equal(result.members[0]!.pe!.profile, 'pe-structure-v5');
  assert.equal(result.members[0]!.pe!.loadConfiguration.status, 'absent');
  assert.equal(admitHistoricalStructuralResult(result, descriptor(bytes)).profile.id, 'cab-structural-v5');
  const v4 = inspectHistoricalPackageMembers(bytes, descriptor(bytes), 'version');
  assert.equal(v4.profile.id, 'cab-structural-v4'); assert.equal(v4.members[0]!.pe!.profile, 'pe-structure-v4');
  const legacyStatus = structuredClone(v4); const legacyPe = legacyStatus.members[0]!.pe;
  if (legacyPe?.profile === 'pe-structure-v4') legacyPe.fieldGroups.imports = 'resource-limited' as never;
  assert.throws(() => admitHistoricalStructuralResult(legacyStatus, descriptor(bytes)), code('INTEGRITY_FAILURE'));
});

test('similarity profile captures an executable block sketch and preserves v6 fields', () => {
  const bytes = cab([{ name: 'a.dll', bytes: pe() }]), result = inspectHistoricalPackageMembers(bytes, descriptor(bytes), 'similarity');
  assert.equal(result.profile.id, 'cab-structural-v7');
  const observed = result.members[0]!.pe;
  if (observed?.profile !== 'pe-structure-v7') assert.fail('Expected similarity profile.');
  assert.equal(observed.similarity.status, 'observed');
  assert.equal(observed.similarity.entries[0]!.algorithm, 'sha256-executable-block-sketch-v1');
  assert.equal(observed.fieldGroups.similarity, 'observed');
  assert.equal(admitHistoricalStructuralResult(result, descriptor(bytes)).profile.id, 'cab-structural-v7');
});

test('checksum profile captures weak PE checksum consistency without trust claims', () => {
  const bytes = cab([{ name: 'a.dll', bytes: pe() }]), result = inspectHistoricalPackageMembers(bytes, descriptor(bytes), 'checksum');
  assert.equal(result.profile.id, 'cab-structural-v8');
  const observed = result.members[0]!.pe;
  if (observed?.profile !== 'pe-structure-v8') assert.fail('Expected checksum profile.');
  assert.equal(observed.checksum.algorithm, 'pe-checksum-v1');
  assert.equal(observed.checksum.status, 'not-provided');
  assert.equal(observed.fieldGroups.checksum, 'observed');
  assert.equal(admitHistoricalStructuralResult(result, descriptor(bytes)).profile.id, 'cab-structural-v8');
});

test('certificate admission rejects out-of-file, overlapping, gapped and oversized table spans', () => {
  const bytes = cab([{ name: 'a.dll', bytes: pe() }]);
  const result = inspectHistoricalPackageMembers(bytes, descriptor(bytes), 'signed-envelope');
  const member = result.members[0]!;
  assert.equal(member.pe?.profile, 'pe-structure-v6');
  if (member.pe?.profile !== 'pe-structure-v6') assert.fail('Expected signed-envelope profile.');
  const entry = { ordinal: 0, offset: 64, length: 8, revision: 0x200, certificateType: 2,
    rawSha256: 'a'.repeat(64), payloadSha256: 'b'.repeat(64), payloadBytes: 0 };
  member.pe.signing = { status: 'observed', entries: [entry, { ...entry, ordinal: 1, offset: 72 }], outcome: null };
  member.pe.fieldGroups.signing = 'observed';
  assert.equal(admitHistoricalStructuralResult(result, descriptor(bytes)).members.length, 1);
  for (const offsets of [[33554432, 33554432], [504, 512], [64, 64], [64, 80], [72, 64]]) {
    const changed = structuredClone(result), observed = changed.members[0]!.pe;
    if (observed?.profile !== 'pe-structure-v6') assert.fail('Expected signed-envelope profile.');
    observed.signing.entries.forEach((row, index) => { row.offset = offsets[index]!; });
    assert.throws(() => admitHistoricalStructuralResult(changed, descriptor(bytes)), code('INTEGRITY_FAILURE'));
  }
  const oversized = structuredClone(result), observed = oversized.members[0]!.pe;
  if (observed?.profile !== 'pe-structure-v6') assert.fail('Expected signed-envelope profile.');
  oversized.members[0]!.rawBytes = oversized.members[0]!.declaredBytes = 2 * 1024 * 1024;
  oversized.inventory.declaredExpandedBytes = 2 * 1024 * 1024;
  assert.equal(admitHistoricalStructuralResult(oversized, descriptor(bytes)).members.length, 1);
  observed.signing.entries[0]!.length = 1024 * 1024; observed.signing.entries[0]!.payloadBytes = 1024 * 1024 - 8;
  observed.signing.entries[1]!.offset = 64 + 1024 * 1024;
  assert.throws(() => admitHistoricalStructuralResult(oversized, descriptor(bytes)), code('INTEGRITY_FAILURE'));
});

test('retained manifest CAB verifier requires isolation and emits only exact verified digests', async t => {
  const root = await mkdtemp(join(tmpdir(), 'winbin-assembly-cab-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const memberName = 'replacementmanifests/inert.man';
  const member = Buffer.from('<assembly/>');
  const contents = Buffer.concat([cab([{ name: memberName, bytes: member }]), Buffer.from('inert trailer')]);
  const path = join(root, 'member.cab');
  await writeFile(path, contents);
  const worker = fileURLToPath(new URL('../scripts/verify-b1-assembly-cab.js', import.meta.url));
  const compiled = fileURLToPath(new URL('../', import.meta.url));
  const args = [worker, path, String(contents.length), digest(contents), memberName, String(member.length), digest(member)];
  const options = { encoding: 'utf8' as const, timeout: 5000, maxBuffer: 4096, env: parserWorkerEnvironment(), windowsHide: true };
  const direct = spawnSync(process.execPath, args, options);
  assert.notEqual(direct.status, 0);
  assert.equal(direct.stdout, '');
  const permissions = ['--permission', `--allow-fs-read=${compiled}`, `--allow-fs-read=${path}`];
  const forbidden = spawnSync(process.execPath, ['--permission', permissions[1]!, ...args], options);
  assert.notEqual(forbidden.status, 0);
  assert.equal(forbidden.stdout, '');
  const valid = spawnSync(process.execPath, [...permissions, ...args], options);
  assert.equal(valid.status, 0, valid.stderr);
  assert.deepEqual(JSON.parse(valid.stdout), { packageSha256: digest(contents), memberSha256: digest(member), memberBytes: member.length });
  args[6] = '0'.repeat(64);
  const mismatch = spawnSync(process.execPath, [...permissions, ...args], options);
  assert.notEqual(mismatch.status, 0);
  assert.equal(mismatch.stdout, '');
});


test('retained member reconciliation preserves observed sizes and fails closed on context and relationships', () => {
  const artifact = pe();
  const entries = [{ name: 'one/selected.dll', bytes: artifact }];
  const context = { product: 'Windows 11', branch: '24H2', architecture: 'x64', kb: 'KB1234567' };
  const from = (contents: Buffer) => ({
    schemaVersion: 1, packageFile: 'synthetic.cab', descriptor: descriptor(contents),
    context: { ...context, sourceEvidenceSha256: 'b'.repeat(64), observedAt: '2026-12-12T00:00:00.000Z', build: null },
    prerequisites: { status: 'unresolved', evidenceSha256: null, ids: [] },
  });
  const bytes = cab(entries), manifest = from(bytes), report = inspectHistoricalPackageMembers(bytes, manifest.descriptor);
  const declared = { schemaVersion: 1, evidenceSha256: 'c'.repeat(64), context, filename: 'selected.dll',
    packageSha256: manifest.descriptor.sha256, representation: 'cab-member', bytes: 384 };
  const compare = (vendor: unknown) => reconcileHistoricalMemberSize(vendor, manifest, report, 'd'.repeat(64));

  const conflict = compare(declared);
  assert.equal(conflict.reconciliation, 'conflicting');
  assert.equal(conflict.comparison, 'different');
  assert.equal(conflict.deltaBytes, 128);
  assert.equal(conflict.declared.bytes, 384);
  assert.equal(conflict.observed.members[0]!.bytes, 512);
  assert.equal(conflict.observed.members[0]!.sha256, digest(artifact));
  assert.deepEqual(conflict.relationships, { contentIdentity: 'unestablished', installedApplicability: 'unestablished', continuity: 'unestablished' });

  const equal = compare({ ...declared, bytes: 512 });
  assert.equal(equal.reconciliation, 'consistent');
  assert.deepEqual(equal.relationships, conflict.relationships);
  assert.equal(compare({ ...declared, bytes: null }).reconciliation, 'missing-attribute');
  assert.equal(compare({ ...declared, filename: 'absent.dll' }).reconciliation, 'missing-attribute');
  assert.equal(compare({ ...declared, packageSha256: null, representation: 'installed-file' }).reconciliation, 'different-representation');
  assert.equal(compare({ ...declared, packageSha256: null, representation: 'unspecified' }).reconciliation, 'ambiguous-context');
  assert.equal(compare({ ...declared, context: { ...context, architecture: 'arm64' } }).deltaBytes, null);
  assert.throws(() => compare({ ...declared, relationship: 'same' }), /Unrecognized key/);
  assert.throws(() => reconcileHistoricalMemberSize(declared, { ...manifest, descriptor: { ...manifest.descriptor,
    sha256: 'e'.repeat(64) } }, report, 'd'.repeat(64)), code('INTEGRITY_FAILURE'));

  const multiple = cab([...entries, { name: 'two/selected.dll', bytes: pe(false) }]), multipleManifest = from(multiple);
  const ambiguous = reconcileHistoricalMemberSize({ ...declared, packageSha256: multipleManifest.descriptor.sha256 },
    multipleManifest, inspectHistoricalPackageMembers(multiple, multipleManifest.descriptor), 'd'.repeat(64));
  assert.equal(ambiguous.reconciliation, 'ambiguous-context');
  assert.equal(ambiguous.deltaBytes, null);
  assert.equal(ambiguous.observed.members.length, 2);
});


test('offline member reconciliation CLI binds both evidence files and emits no paths', async t => {
  const root = await mkdtemp(join(tmpdir(), 'winbin-size-reconciliation-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const packageBytes = cab();
  const expected = descriptor(packageBytes);
  const context = { product: 'Windows 11', branch: '24H2', architecture: 'x64', kb: 'KB1234567' };
  const manifest = { schemaVersion: 1, packageFile: 'synthetic.cab', descriptor: expected,
    context: { ...context, observedAt: '2026-12-12T00:00:00.000Z', sourceEvidenceSha256: 'a'.repeat(64), build: null },
    prerequisites: { status: 'none', evidenceSha256: 'b'.repeat(64), ids: [] } };
  const report = Buffer.from(JSON.stringify({ experiment: 'B0-NATIVE-JOB', result: {
    experiment: 'B0-OFFLINE', schemaVersion: 1, mode: 'structural', workerRuns: 1, reused: false,
    manifest, result: inspectHistoricalPackageMembers(packageBytes, expected),
  } }));
  const declaration = Buffer.from(JSON.stringify({ schemaVersion: 1, evidenceSha256: 'c'.repeat(64), context,
    packageSha256: null, filename: 'selected.dll', bytes: 384, representation: 'unspecified' }));
  const reportPath = join(root, 'report.json'), declarationPath = join(root, 'declared.json');
  await writeFile(reportPath, report);
  await writeFile(declarationPath, declaration);
  const script = fileURLToPath(new URL('../scripts/reconcile-historical-member-size.js', import.meta.url));
  const run = (reportDigest: string, declarationDigest: string) =>
    spawnSync(process.execPath, [script, reportPath, reportDigest, declarationPath, declarationDigest], {
      encoding: 'utf8', timeout: 5000, maxBuffer: 65536, windowsHide: true,
    });
  const valid = run(digest(report), digest(declaration));
  assert.equal(valid.status, 0, valid.stderr);
  assert.equal(JSON.parse(valid.stdout).reconciliation, 'ambiguous-context');
  assert.equal(valid.stdout.includes(root), false);
  for (const invalid of [run('0'.repeat(64), digest(declaration)), run(digest(report), '0'.repeat(64))]) {
    assert.equal(invalid.status, 1);
    assert.equal(invalid.stdout, '');
    assert.equal(invalid.stderr.includes(root), false);
  }
});
