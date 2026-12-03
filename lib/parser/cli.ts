import { resolve } from "node:path";
import { parseRepository } from "./repository-parser";
import {
  readRepositoryParseResult,
  writeRepositoryParseResult,
} from "./result-io";
import type { ImportResolution, RepositoryParseResult } from "./types";

interface CliOptions {
  rootPath: string;
  outputPath: string | null;
  verifyPath: string | null;
  help: boolean;
}

async function main(args: string[]): Promise<void> {
  const options = parseArguments(args);

  if (options.help) {
    printHelp();
    return;
  }

  if (options.verifyPath) {
    const result = await readRepositoryParseResult(resolve(options.verifyPath));
    printSummary(result);
    console.log(`Typed output verified: ${resolve(options.verifyPath)}`);
    return;
  }

  const result = await parseRepository(options.rootPath);
  printSummary(result);

  if (options.outputPath) {
    const outputPath = resolve(options.outputPath);
    await writeRepositoryParseResult(outputPath, result);
    console.log(`Typed output written and read back successfully: ${outputPath}`);
  }
}

function parseArguments(args: string[]): CliOptions {
  const options: CliOptions = {
    rootPath: process.cwd(),
    outputPath: null,
    verifyPath: null,
    help: false,
  };

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];

    if (argument === "--help" || argument === "-h") {
      options.help = true;
    } else if (argument === "--root") {
      options.rootPath = requireArgumentValue(args, index, argument);
      index += 1;
    } else if (argument === "--out") {
      options.outputPath = requireArgumentValue(args, index, argument);
      index += 1;
    } else if (argument === "--verify") {
      options.verifyPath = requireArgumentValue(args, index, argument);
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }

  if (options.outputPath && options.verifyPath) {
    throw new Error("--out and --verify cannot be used together.");
  }

  return options;
}

function requireArgumentValue(
  args: string[],
  index: number,
  option: string,
): string {
  const value = args[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`${option} requires a value.`);
  }
  return value;
}

function printSummary(result: RepositoryParseResult): void {
  const { summary, coverage } = result;
  console.log(`Repository: ${result.rootPath}`);
  console.log(`Adapter: ${result.adapter}`);
  console.log(
    `Framework roles: ${result.fileRoles.length}; exact routes: ${result.routes.length}`,
  );
  console.log(
    `Files: found ${summary.filesFound}, parsed ${summary.filesParsed}, skipped ${summary.filesSkipped}`,
  );
  console.log(`Distinct folders: ${summary.distinctFolders}`);
  console.log(
    `Imports: ${summary.importsSeen}; internal edges after deduplication: ${summary.edgeCount}`,
  );
  console.log(
    `Coverage: internal ${coverage.resolvedInternal}, external ${coverage.external}, excluded ${coverage.excluded}, unresolved ${coverage.unresolved}`,
  );
  console.log(
    `Re-exports: found ${summary.reExportsFound}, resolved ${summary.reExportsResolved}, excluded ${summary.reExportsExcluded}, unresolved ${summary.reExportsUnresolved}`,
  );

  printSkips(result);
  printDirectoryExclusions(result);
  printUnresolvedImports(result.imports);
}

function printSkips(result: RepositoryParseResult): void {
  console.log("Skipped files:");

  if (result.skips.length === 0) {
    console.log("  none");
    return;
  }

  for (const skip of result.skips) {
    console.log(`  ${skip.path} — ${skip.reason}: ${skip.details}`);
  }
}

function printDirectoryExclusions(result: RepositoryParseResult): void {
  console.log(`Excluded paths: ${result.excludedDirectories.length}`);
  for (const exclusion of result.excludedDirectories) {
    console.log(`  ${exclusion.path} — ${exclusion.reason}`);
  }

  if (result.traversalFailures.length > 0) {
    console.log("Traversal failures:");
    for (const failure of result.traversalFailures) {
      console.log(`  ${failure.path} — ${failure.reason}`);
    }
  }

  if (result.configurationIssues.length > 0) {
    console.log("Configuration issues:");
    for (const issue of result.configurationIssues) {
      console.log(`  ${issue}`);
    }
  }
}

function printUnresolvedImports(imports: ImportResolution[]): void {
  const unresolved = imports.filter((entry) => entry.outcome === "unresolved");
  console.log(`Unresolved imports: ${unresolved.length}`);

  for (const entry of unresolved) {
    const specifier = entry.specifier ?? entry.expression ?? "<dynamic expression>";
    console.log(
      `  ${entry.sourceFile}:${entry.line}:${entry.column} ${specifier} — ${entry.reason}: ${entry.details}`,
    );
    for (const attemptedPath of entry.attemptedPaths) {
      console.log(`    tried: ${attemptedPath}`);
    }
  }
}

function printHelp(): void {
  console.log(
    [
      "Repository parser",
      "",
      "Usage:",
      "  pnpm parse:repo -- [--root <directory>] [--out <file>]",
      "  pnpm parse:repo -- --verify <file>",
      "",
      "The default root is the current directory. Parsing reads local files only.",
    ].join("\n"),
  );
}

void main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(`Repository parser failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
