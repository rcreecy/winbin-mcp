#!/usr/bin/env node
import { resolve } from 'node:path';
import { openCore } from './core.js';
import { WinbinError } from './errors.js';

try {
  const args = process.argv.slice(2);
  if (args.length < 1 || args.length > 2 || (args[1]?.length ?? 0) > 8192) {
    throw new WinbinError('INVALID_INPUT', 'Usage: cli.js <tool|seed|citation> [JSON object]');
  }
  const core = await openCore(resolve(process.env.WINBIN_DATA_DIR ?? '.local/m1'));
  try {
    if (args[0] === 'citation') {
      if (args.length !== 1) throw new WinbinError('INVALID_INPUT', 'Citation takes no arguments');
      console.log(JSON.stringify({ ok: true, result: core.citation() }));
    } else if (args[0] === 'seed') {
      if (args.length !== 1) throw new WinbinError('INVALID_INPUT', 'Seed takes no arguments');
      console.log(JSON.stringify({ ok: true, result: await core.seed() }));
    } else {
      let input: unknown;
      try { input = JSON.parse(args[1] ?? '{}'); }
      catch { throw new WinbinError('INVALID_INPUT', 'Input must be JSON'); }
      const result = await core.execute(args[0]!, input);
      console.log(JSON.stringify(result));
      if (!result.ok) process.exitCode = 1;
    }
  } finally { core.index.close(); }
} catch (error) {
  const safe = error instanceof WinbinError ? error : new WinbinError('INTERNAL', 'Local command failed');
  console.log(JSON.stringify({ ok: false, error: safe.toJSON() }));
  process.exitCode = 1;
}
