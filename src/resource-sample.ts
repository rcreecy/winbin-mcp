import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { WinbinError } from './errors.js';

const MAX_DEPTH = 4;
const MAX_DIRECTORIES = 32;
const MAX_FILES = 128;
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;

/**
 * Sample logical regular-file bytes under an existing, trusted canonical root.
 * Directory depth is relative to that root (depth zero). Count hard links per
 * pathname conservatively. Concurrent removals can be skipped; this is neither
 * an atomic filesystem snapshot nor a physical disk quota or peak measurement.
 */
export async function sampleWorkspace(root: string): Promise<{ bytes: number; files: number }> {
  if (typeof root !== 'string' || root.length === 0 || root.length > 4096 || root.includes('\0')) {
    throw new WinbinError('INVALID_INPUT', 'Invalid resource sample root');
  }
  let directories = 0;
  let files = 0;
  let bytes = 0;
  const disappeared = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';
  const limited = (): never => { throw new WinbinError('RESOURCE_LIMIT', 'Workspace sample exceeds resource limits'); };
  const walk = async (path: string, depth: number, required: boolean): Promise<void> => {
    let entry;
    try { entry = await lstat(path); }
    catch (error) {
      if (disappeared(error)) {
        if (!required) return;
        throw new WinbinError('INTEGRITY_FAILURE', 'Workspace sample root is missing');
      }
      throw new WinbinError('INTERNAL', 'Workspace metadata is unavailable');
    }
    if (entry.isSymbolicLink()) throw new WinbinError('INTEGRITY_FAILURE', 'Workspace sample contains a link');
    if (entry.isDirectory()) {
      if (depth > MAX_DEPTH || ++directories > MAX_DIRECTORIES) limited();
      let names;
      try { names = await readdir(path); }
      catch (error) {
        if (disappeared(error) && !required) return;
        throw new WinbinError('INTERNAL', 'Workspace directory is unavailable');
      }
      if (names.length > MAX_FILES) limited();
      for (const name of names.sort()) await walk(join(path, name), depth + 1, false);
      return;
    }
    if (!entry.isFile() || required) throw new WinbinError('INTEGRITY_FAILURE', 'Workspace sample requires regular files and directories');
    if (!Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > MAX_FILE_BYTES || ++files > MAX_FILES) limited();
    bytes += entry.size;
    if (bytes > MAX_TOTAL_BYTES) limited();
  };
  await walk(root, 0, true);
  return { bytes, files };
}
