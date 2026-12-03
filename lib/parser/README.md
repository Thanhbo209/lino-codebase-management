# Repository parser

The parser scans a directory on disk and writes a versioned JSON contract for
file metadata, dependency edges, framework roles, exact routes,
import-resolution coverage, and skips. It uses the TypeScript compiler API and
Node.js only; parsing does not fetch, clone, or write to a database.

The dashboard analysis pipeline separately fetches a public GitHub archive,
passes its source files and JSON configuration to this parser, and stores the
validated result with the analysis record. Local `tsconfig` inheritance targets
are retained so inherited path aliases remain available during import
resolution. Archives without TypeScript or JavaScript source files are rejected.
The pipeline does not request or store a GitHub token.

Run it from the repository root:

```powershell
pnpm parse:repo -- --root E:\path\to\repository --out .\parser-result.json
pnpm parse:repo -- --verify .\parser-result.json
pnpm test:parser
```

Framework detection checks Next.js, NestJS, then React, using the first match;
repositories matching none use the generic adapter. Next.js roles and page/API
routes come from file conventions, with API methods taken only from exported
HTTP handlers. NestJS roles use filename suffixes, and controller routes are
emitted only when controller and method decorators provide literal paths.
React receives component, hook, context, and provider roles. Unmatched files
keep the generic `Source files` role. Generated/dependency and hidden
directories are reported as excluded. Every import is represented as internal,
external, excluded, or unresolved; unresolved imports include a reason and a
diagnostic explanation.

`formatVersion` in `types.ts` versions the output contract. Version 1 results
remain readable with generic roles and no routes. Consumers should validate
serialized data with `readRepositoryParseResult` before use.
