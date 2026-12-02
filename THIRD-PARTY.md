# Third-party dependencies

Source licensing for winbin-mcp remains pending maintainer approval. Dependency licenses do not grant a license to this project's source or to Microsoft artifacts.

Runtime dependencies are pinned in package-lock.json: official `@modelcontextprotocol/server` 2.4.0 (Apache-2.0 metadata; upstream notes existing MIT code), Zod 4.6.7 (MIT), and their transitive dependencies. Development uses official `@modelcontextprotocol/client` 2.4.0, TypeScript 5.9.3 (Apache-2.0), @types/node 24.13.2 (MIT), ESLint 10.16.0 (MIT), @eslint/js 10.0.1 (MIT), and typescript-eslint 8.74.0 (MIT), plus locked transitive dependencies. Original notices remain in installed package LICENSE files. No dependency source was copied into the repository. Install uses `npm ci --ignore-scripts`.

Node 24's built-in SQLite and compression APIs avoid additional runtime native addons. SQLite release-candidate API stability and cross-platform verification remain release risks. npm audit reported zero known vulnerabilities during installation; this is not a complete security, provenance or licensing audit. A full transitive notice and dependency review remains required by M6 before distribution.

Microsoft package and symbol files are acquired only into ignored local state and never executed or redistributed. Independently derived metadata publication rights remain unresolved. See docs/development/RESEARCH.md, README.md and SECURITY.md.
