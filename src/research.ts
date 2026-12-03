import { readFileSync } from 'node:fs';

// Compiled entry points run under dist/src. Distributions must preserve these
// root metadata files; package.json remains the sole software version source.
export const software = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  name: string; version: string; license: string;
};
const citation = JSON.parse(readFileSync(new URL('../../CITATION.cff', import.meta.url), 'utf8')) as {
  title: string; authors: { 'family-names': string; 'given-names': string }[];
  'repository-code': string; license: string;
};
export const researchContextUri = 'winbin://research-context';

/** Citation context supplements existing evidence; it never confers data rights. */
export function researchContext(snapshotId: string) {
  return {
    schemaVersion: 1,
    project: { title: citation.title, authors: citation.authors, repository: citation['repository-code'] },
    software: { name: software.name, version: software.version, license: software.license,
      release: null, persistentIdentifier: null },
    catalog: { release: null, snapshotId, license: null, targetDatabaseLicense: 'ODC-By-1.0',
      publicationRights: 'unverified', persistentIdentifier: null },
    citation,
    references: {
      policy: `${citation['repository-code']}/blob/main/docs/RESEARCH-ATTRIBUTION.md`,
      licensing: `${citation['repository-code']}/blob/main/docs/METADATA-LICENSING.md`,
      records: 'Use result snapshotId, candidate.id and observations[].sourceId/recordId; retain fieldEvidence and acquisition verification checks.',
    },
  };
}
