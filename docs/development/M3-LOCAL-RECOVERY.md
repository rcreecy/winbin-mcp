# Local recovery evidence

The supported offline recovery drill uses a validated processed-partial checkpoint to rebuild a fresh SQLite index, then exercises the actual CLI and official stdio MCP entry points against that restored local data. The known-answer record resolves by exact filename and SHA-256; an absent filename returns an empty result; and a second inert synthetic identity makes filename-only resolution explicitly ambiguous. CLI structured results and MCP structured results must match for all three cases.

The negative path starts with a different existing local observation. Restore rejects the checkpoint as a local snapshot mismatch and the destination remains unchanged after reopening. This is local defensive evidence only: it does not restore hosted state, import a remote database, establish global coverage, or authorize live maintenance. Run `npm run build && node --test dist/test/local-recovery.test.js` or use `npm run check`.
