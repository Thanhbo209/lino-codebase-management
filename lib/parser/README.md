# Repository parser

The parser scans a directory on disk and writes a versioned JSON contract for
file metadata, dependency edges, import-resolution coverage, and skips. It uses
the TypeScript compiler API and Node.js only; parsing does not fetch, clone, or
write to a database.

The dashboard analysis pipeline separately fetches a public GitHub archive,
passes its source files to this parser, and stores the validated result with the
analysis record. It does not request or store a GitHub token.

Run it from the repository root:

```powershell
pnpm parse:repo -- --root E:\path\to\repository --out .\parser-result.json
pnpm parse:repo -- --verify .\parser-result.json
pnpm test:parser
```

The fallback adapter scans the selected repository root and contains no
framework-specific behavior. Source files are retained based on their location,
not size. Generated/dependency and hidden directories are reported as excluded.
Every import is represented as internal, external, excluded, or unresolved;
unresolved imports include a reason and a diagnostic explanation.

`formatVersion` in `types.ts` versions the output contract. Consumers
should validate serialized data with `readRepositoryParseResult` before use.
