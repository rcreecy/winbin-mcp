import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { WinbinError } from '../src/errors.js';
import { stageHistoricalPayload } from '../src/historical-streaming-custody.js';

const [mode, workspace, file, length, sha256, ...extra] = process.argv.slice(2);
try {
  if (mode !== '--offline' || !workspace || !file || !length || !/^\d{1,10}$/.test(length) || !sha256 || extra.length) {
    throw new WinbinError('INVALID_INPUT', 'Usage: stage-historical-file --offline <private-workspace> <file> <bytes> <sha256>');
  }
  const bytes = Number(length);
  const staged = await stageHistoricalPayload(workspace, { bytes, sha256 }, async function* () {
    const input = await lstat(file);
    if (!input.isFile() || input.nlink !== 1 || input.size !== bytes) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Retained source must be the expected single-link regular file.');
    }
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const current = await handle.stat();
      if (!current.isFile() || current.nlink !== 1 || current.size !== bytes || current.dev !== input.dev ||
          current.ino !== input.ino) throw new WinbinError('INTEGRITY_FAILURE', 'Retained source changed while opening.');
      yield* handle.createReadStream({ highWaterMark: 1024 ** 2, autoClose: false });
    } finally { await handle.close(); }
  });
  console.log(JSON.stringify({ schemaVersion: 1, ...staged }));
} catch (error) {
  const failure = error instanceof WinbinError ? error : new WinbinError('INTEGRITY_FAILURE', 'Unable to stage historical input safely.');
  console.error(JSON.stringify({ code: failure.code, message: failure.message }));
  process.exitCode = 1;
}
