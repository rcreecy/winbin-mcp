import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { safeRoot } from './acquisition.js';
import { WinbinError } from './errors.js';
import type { planHistoricalAcquisition } from './historical-acquisition-policy.js';

const maxDbBytes = 8 * 1024 * 1024;
const fields = ['packages', 'requests', 'transferBytes', 'retainedBytes', 'wallMs'] as const;
const reservationTable = `CREATE TABLE reservations (
  policy_id TEXT NOT NULL, plan_sha256 TEXT NOT NULL, policy_sha256 TEXT NOT NULL,
  packages INTEGER NOT NULL, requests INTEGER NOT NULL, transferBytes INTEGER NOT NULL,
  retainedBytes INTEGER NOT NULL, wallMs INTEGER NOT NULL,
  PRIMARY KEY (policy_id, plan_sha256)
) STRICT`;
const inputTable = `CREATE TABLE inputs (
  policy_id TEXT NOT NULL, plan_sha256 TEXT NOT NULL, input_sha256 TEXT NOT NULL, locator_sha256 TEXT NOT NULL,
  PRIMARY KEY (policy_id, input_sha256), UNIQUE (policy_id, locator_sha256),
  FOREIGN KEY (policy_id, plan_sha256) REFERENCES reservations(policy_id, plan_sha256)
) STRICT`;
const schema = [{ name: 'inputs', sql: inputTable }, { name: 'reservations', sql: reservationTable }];
type Plan = ReturnType<typeof planHistoricalAcquisition>;

function integrity(message: string): never { throw new WinbinError('INTEGRITY_FAILURE', message); }

function checkFiles(path: string, readOnly = false): void {
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    const file = lstatSync(path + suffix, { throwIfNoEntry: false });
    if (!file) continue;
    if (!file.isFile() || file.nlink !== 1 || file.size > maxDbBytes * 2 || suffix === '-wal' || suffix === '-shm' ||
        (readOnly && suffix !== '')) {
      integrity('Unsafe acquisition reservation database or sidecar.');
    }
  }
}

function installOrCheck(db: DatabaseSync, initialize = true): void {
  const installed = db.prepare("SELECT name, sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY name").all();
  const version = db.prepare('PRAGMA user_version').get()?.user_version;
  if (initialize && !installed.length && version === 0) {
    db.exec(`${reservationTable}; ${inputTable}; PRAGMA user_version=1;`);
    return;
  }
  if (version !== 1 || installed.length !== schema.length ||
      schema.some((entry, index) => entry.name !== installed[index]?.name || entry.sql !== installed[index]?.sql)) {
    throw new WinbinError('INCOMPATIBLE_SCHEMA', 'Acquisition reservation schema is unsupported.');
  }
}

function hasExactReservation(db: DatabaseSync, plan: Plan): boolean {
  const key = [plan.policyId, plan.planSha256] as const;
  const existing = db.prepare('SELECT * FROM reservations WHERE policy_id=? AND plan_sha256=?').get(...key);
  if (!existing) return false;
  const inputs = db.prepare('SELECT input_sha256, locator_sha256 FROM inputs WHERE policy_id=? AND plan_sha256=? ORDER BY locator_sha256').all(...key);
  if (existing.policy_sha256 !== plan.policySha256 || fields.some(name => existing[name] !== plan.reservation[name]) ||
      inputs.length !== plan.items.length || plan.items.some((item, index) => item.expectedSha256 !== inputs[index]?.input_sha256 ||
        item.locatorSha256 !== inputs[index]?.locator_sha256)) integrity('Existing acquisition reservation differs from its exact plan.');
  return true;
}

export async function requireHistoricalReservation(workspace: string, plan: Plan): Promise<string> {
  if (!lstatSync(workspace, { throwIfNoEntry: false })?.isDirectory()) {
    throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Historical acquisition reservation workspace is unavailable.');
  }
  const root = await safeRoot(workspace);
  const path = join(root, 'historical-acquisition-budget.sqlite');
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Historical acquisition reservation is unavailable.');
  if (file.size > maxDbBytes) integrity('Acquisition reservation database exceeds its readback bounds.');
  checkFiles(path, true);
  const db = new DatabaseSync(path, { readOnly: true, allowExtension: false, timeout: 2000 });
  try {
    db.exec('PRAGMA trusted_schema=OFF; BEGIN;');
    installOrCheck(db, false);
    if (!hasExactReservation(db, plan)) {
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'No exact historical acquisition reservation for this plan.');
    }
  } finally { db.close(); }
  return root;
}

/**
 * The caller computes the plan against current trusted authority immediately before this call.
 * The private workspace is operator-owned. This receipt reserves a budget and carries no worker authority.
 */
export async function reserveHistoricalAcquisition(workspace: string, plan: Plan) {
  const root = await safeRoot(workspace);
  const path = join(root, 'historical-acquisition-budget.sqlite');
  checkFiles(path);
  const db = new DatabaseSync(path, { allowExtension: false, timeout: 2000 });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;');
    const pageSize = db.prepare('PRAGMA page_size').get()?.page_size;
    const pageCount = db.prepare('PRAGMA page_count').get()?.page_count;
    if (typeof pageSize !== 'number' || typeof pageCount !== 'number' || pageSize * pageCount > maxDbBytes ||
        db.prepare('PRAGMA journal_mode').get()?.journal_mode !== 'delete') {
      integrity('Acquisition reservation storage is outside its configured bounds.');
    }
    db.exec(`PRAGMA max_page_count=${Math.floor(maxDbBytes / pageSize)}; BEGIN IMMEDIATE;`);
    try {
      if (plan.expiresAt !== null && Date.now() + plan.reservation.wallMs > Date.parse(plan.expiresAt)) {
        throw new WinbinError('OFFLINE', 'Acquisition policy expires before the reserved work can finish.');
      }
      installOrCheck(db);
      const key = [plan.policyId, plan.planSha256] as const;
      const reused = hasExactReservation(db, plan);
      if (!reused) {
        const known = db.prepare('SELECT 1 FROM inputs WHERE policy_id=? AND (input_sha256=? OR locator_sha256=?)');
        if (plan.items.some(item => known.get(plan.policyId, item.expectedSha256, item.locatorSha256))) {
          integrity('Acquisition input already has a distinct retained reservation.');
        }
        const totals = db.prepare(`SELECT ${fields.map(name => `COALESCE(SUM(${name}),0) AS ${name}`).join(',')}
          FROM reservations WHERE policy_id=?`).get(plan.policyId)!;
        const limits = { ...plan.limits, requests: plan.limits.packages * plan.limits.attemptsPerFile };
        if (fields.some(name => typeof totals[name] !== 'number' || !Number.isSafeInteger(totals[name]) ||
            (totals[name] as number) < 0 || (totals[name] as number) + plan.reservation[name] > limits[name])) {
          throw new WinbinError('RESOURCE_LIMIT', 'Historical acquisition cumulative budget is exhausted.');
        }
        db.prepare('INSERT INTO reservations VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(...key, plan.policySha256, ...fields.map(name => plan.reservation[name]));
        const insert = db.prepare('INSERT INTO inputs VALUES (?, ?, ?, ?)');
        for (const item of plan.items) insert.run(...key, item.expectedSha256, item.locatorSha256);
      }
      db.exec('COMMIT');
      return { schemaVersion: 1, mode: 'reserved-offline', plan, reused } as const;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  } finally { db.close(); }
}
