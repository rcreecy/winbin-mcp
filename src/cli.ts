#!/usr/bin/env node
import { resolve } from 'node:path';
import { openCore } from './core.js';
import { WinbinError } from './errors.js';

try {
  const args = process.argv.slice(2);
  if (args.length < 1 || args.length > 2 || (args[1]?.length ?? 0) > 8192) {
    throw new WinbinError('INVALID_INPUT', 'Usage: cli.js <tool|seed|citation> [JSON object]');
  }
  const command = args[0]!;
  let input: unknown;
  if (command === 'citation' || command === 'seed') {
    if (args.length !== 1) throw new WinbinError('INVALID_INPUT', command === 'citation' ? 'Citation takes no arguments' : 'Seed takes no arguments');
  } else {
    try { input = JSON.parse(args[1] ?? '{}'); }
    catch { throw new WinbinError('INVALID_INPUT', 'Input must be JSON'); }
  }
  const core = await openCore(resolve(process.env.WINBIN_DATA_DIR ?? '.local/m1'));
  try {
    if (command === 'citation') {
      console.log(JSON.stringify({ ok: true, result: core.citation() }));
    } else if (command === 'seed') {
      console.log(JSON.stringify({ ok: true, result: await core.seed() }));
    } else {
      const result = await core.execute(command, input);
      console.log(JSON.stringify(result));
      if (!result.ok) process.exitCode = 1;
    }
  } finally { core.close(); }
} catch (error) {
  const safe = error instanceof WinbinError ? error : new WinbinError('INTERNAL', 'Local command failed');
  console.log(JSON.stringify({ ok: false, error: safe.toJSON() }));
  process.exitCode = 1;
}
