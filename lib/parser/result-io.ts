import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  PARSER_FORMAT_VERSION,
  type DependencyEdge,
  type DetectedRoute,
  type DirectoryExclusion,
  type FileRole,
  type FileSkip,
  type ImportCoverage,
  type ImportKind,
  type ImportOutcome,
  type ImportResolution,
  type ModuleKind,
  type ParsedFile,
  type RepositoryParseResult,
  type RepositoryParseSummary,
  type TraversalFailure,
} from "./types";

const IMPORT_KINDS = new Set<ImportKind>([
  "import",
  "re-export",
  "dynamic-import",
]);
const IMPORT_OUTCOMES = new Set<ImportOutcome>([
  "resolved-internal",
  "external",
  "excluded",
  "unresolved",
]);
const ROUTE_METHODS = new Set([
  "PAGE",
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
  "HEAD",
  "ALL",
]);

export async function readRepositoryParseResult(
  filePath: string,
): Promise<RepositoryParseResult> {
  const contents = await readFile(filePath, "utf8");
  const value: unknown = JSON.parse(contents);
  return parseRepositoryParseResult(value);
}

export async function writeRepositoryParseResult(
  filePath: string,
  result: RepositoryParseResult,
): Promise<RepositoryParseResult> {
  const resolvedPath = path.resolve(filePath);
  await mkdir(path.dirname(resolvedPath), { recursive: true });
  await writeFile(resolvedPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");

  const readBack = await readRepositoryParseResult(resolvedPath);

  if (JSON.stringify(readBack) !== JSON.stringify(result)) {
    throw new Error(`Parser output did not round-trip: ${resolvedPath}`);
  }

  return readBack;
}

export function parseRepositoryParseResult(
  value: unknown,
): RepositoryParseResult {
  const object = requireRecord(value, "result");
  const formatVersion = object.formatVersion;

  if (formatVersion !== 1 && formatVersion !== PARSER_FORMAT_VERSION) {
    throw new Error(
      `Unsupported parser result format version: ${String(formatVersion)}`,
    );
  }

  const files = requireArray(object.files, "result.files", parseFile);
  const result: RepositoryParseResult = {
    formatVersion,
    rootPath: requireString(object.rootPath, "result.rootPath"),
    adapter: requireString(object.adapter, "result.adapter"),
    summary: parseSummary(object.summary),
    coverage: parseCoverage(object.coverage),
    files,
    edges: requireArray(object.edges, "result.edges", parseEdge),
    fileRoles:
      formatVersion === 1 && object.fileRoles === undefined
        ? files.map((file) => ({ filePath: file.path, role: "Source files" }))
        : requireArray(object.fileRoles, "result.fileRoles", parseFileRole),
    routes:
      formatVersion === 1 && object.routes === undefined
        ? []
        : requireArray(object.routes, "result.routes", parseDetectedRoute),
    imports: requireArray(object.imports, "result.imports", parseImport),
    skips: requireArray(object.skips, "result.skips", parseSkip),
    excludedDirectories: requireArray(
      object.excludedDirectories,
      "result.excludedDirectories",
      parseDirectoryExclusion,
    ),
    traversalFailures: requireArray(
      object.traversalFailures,
      "result.traversalFailures",
      parseTraversalFailure,
    ),
    configurationIssues: requireArray(
      object.configurationIssues,
      "result.configurationIssues",
      (item, label) => requireString(item, label),
    ),
  };

  validateRelationships(result);
  return result;
}

function parseFileRole(value: unknown, label: string): FileRole {
  const role = requireRecord(value, label);
  const name = requireString(role.role, `${label}.role`);
  if (!name.trim()) {
    throw new Error(`${label}.role must not be empty.`);
  }
  return {
    filePath: requireString(role.filePath, `${label}.filePath`),
    role: name,
  };
}

function parseDetectedRoute(value: unknown, label: string): DetectedRoute {
  const route = requireRecord(value, label);
  const method = requireString(route.method, `${label}.method`);
  const routePath = requireString(route.path, `${label}.path`);
  const handlerName = route.handlerName;

  if (!ROUTE_METHODS.has(method)) {
    throw new Error(`${label}.method is not a supported route method.`);
  }
  if (!routePath.startsWith("/") || /[\r\n]/.test(routePath)) {
    throw new Error(`${label}.path must be an absolute route path.`);
  }
  if (handlerName !== null && typeof handlerName !== "string") {
    throw new Error(`${label}.handlerName must be a string or null.`);
  }

  return {
    filePath: requireString(route.filePath, `${label}.filePath`),
    method,
    path: routePath,
    handlerName,
  };
}

function parseSummary(value: unknown): RepositoryParseSummary {
  const summary = requireRecord(value, "result.summary");
  return {
    filesFound: requireCount(summary.filesFound, "summary.filesFound"),
    filesParsed: requireCount(summary.filesParsed, "summary.filesParsed"),
    filesSkipped: requireCount(summary.filesSkipped, "summary.filesSkipped"),
    distinctFolders: requireCount(
      summary.distinctFolders,
      "summary.distinctFolders",
    ),
    importsSeen: requireCount(summary.importsSeen, "summary.importsSeen"),
    edgeCount: requireCount(summary.edgeCount, "summary.edgeCount"),
    reExportsFound: requireCount(
      summary.reExportsFound,
      "summary.reExportsFound",
    ),
    reExportsResolved: requireCount(
      summary.reExportsResolved,
      "summary.reExportsResolved",
    ),
    reExportsExcluded: requireCount(
      summary.reExportsExcluded,
      "summary.reExportsExcluded",
    ),
    reExportsUnresolved: requireCount(
      summary.reExportsUnresolved,
      "summary.reExportsUnresolved",
    ),
  };
}

function parseCoverage(value: unknown): ImportCoverage {
  const coverage = requireRecord(value, "result.coverage");
  return {
    resolvedInternal: requireCount(
      coverage.resolvedInternal,
      "coverage.resolvedInternal",
    ),
    external: requireCount(coverage.external, "coverage.external"),
    excluded: requireCount(coverage.excluded, "coverage.excluded"),
    unresolved: requireCount(coverage.unresolved, "coverage.unresolved"),
  };
}

function parseFile(value: unknown, label: string): ParsedFile {
  const file = requireRecord(value, label);
  const moduleKind = file.moduleKind;
  const parseStatus = file.parseStatus;
  const lineCount = file.lineCount;
  const sha256 = file.sha256;

  if (
    moduleKind !== "module" &&
    moduleKind !== "script" &&
    moduleKind !== "unknown"
  ) {
    throw new Error(`${label}.moduleKind is invalid.`);
  }
  if (parseStatus !== "parsed" && parseStatus !== "skipped") {
    throw new Error(`${label}.parseStatus is invalid.`);
  }
  if (
    lineCount !== null &&
    (!Number.isSafeInteger(lineCount) || (lineCount as number) < 0)
  ) {
    throw new Error(`${label}.lineCount must be a non-negative integer or null.`);
  }
  if (
    sha256 !== null &&
    (typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256))
  ) {
    throw new Error(`${label}.sha256 must be a SHA-256 hex digest or null.`);
  }

  return {
    path: requireString(file.path, `${label}.path`),
    folder: requireString(file.folder, `${label}.folder`),
    extension: requireString(file.extension, `${label}.extension`),
    lineCount: lineCount as number | null,
    sha256: sha256 as string | null,
    moduleKind: moduleKind as ModuleKind,
    parseStatus,
    fanIn: requireCount(file.fanIn, `${label}.fanIn`),
    fanOut: requireCount(file.fanOut, `${label}.fanOut`),
    ...(file.exports !== undefined
      ? {
          exports: requireArray(
            file.exports,
            `${label}.exports`,
            (item, itemLabel) => requireString(item, itemLabel),
          ),
        }
      : {}),
  };
}

function parseEdge(value: unknown, label: string): DependencyEdge {
  const edge = requireRecord(value, label);
  const kind = requireImportKind(edge.kind, `${label}.kind`);

  return {
    sourceFile: requireString(edge.sourceFile, `${label}.sourceFile`),
    targetFile: requireString(edge.targetFile, `${label}.targetFile`),
    kind,
    specifiers: requireArray(edge.specifiers, `${label}.specifiers`, (item, itemLabel) =>
      requireString(item, itemLabel),
    ),
  };
}

function parseImport(value: unknown, label: string): ImportResolution {
  const entry = requireRecord(value, label);
  const specifier = entry.specifier;
  const expression = entry.expression;
  const targetFile = entry.targetFile;
  const reason = entry.reason;
  const details = entry.details;

  if (specifier !== null && typeof specifier !== "string") {
    throw new Error(`${label}.specifier must be a string or null.`);
  }
  if (expression !== null && typeof expression !== "string") {
    throw new Error(`${label}.expression must be a string or null.`);
  }
  if (targetFile !== null && typeof targetFile !== "string") {
    throw new Error(`${label}.targetFile must be a string or null.`);
  }
  if (reason !== null && typeof reason !== "string") {
    throw new Error(`${label}.reason must be a string or null.`);
  }
  if (details !== null && typeof details !== "string") {
    throw new Error(`${label}.details must be a string or null.`);
  }

  return {
    sourceFile: requireString(entry.sourceFile, `${label}.sourceFile`),
    line: requirePositiveCount(entry.line, `${label}.line`),
    column: requirePositiveCount(entry.column, `${label}.column`),
    kind: requireImportKind(entry.kind, `${label}.kind`),
    specifier,
    expression,
    outcome: requireImportOutcome(entry.outcome, `${label}.outcome`),
    targetFile,
    reason,
    details,
    attemptedPaths: requireArray(
      entry.attemptedPaths,
      `${label}.attemptedPaths`,
      (item, itemLabel) => requireString(item, itemLabel),
    ),
  };
}

function parseSkip(value: unknown, label: string): FileSkip {
  const skip = requireRecord(value, label);
  const reason = skip.reason;

  if (
    reason !== "read-error" &&
    reason !== "parse-error" &&
    reason !== "symlink-not-followed"
  ) {
    throw new Error(`${label}.reason is invalid.`);
  }

  return {
    path: requireString(skip.path, `${label}.path`),
    reason,
    details: requireString(skip.details, `${label}.details`),
  };
}

function parseDirectoryExclusion(
  value: unknown,
  label: string,
): DirectoryExclusion {
  const exclusion = requireRecord(value, label);
  return {
    path: requireString(exclusion.path, `${label}.path`),
    reason: requireString(exclusion.reason, `${label}.reason`),
  };
}

function parseTraversalFailure(
  value: unknown,
  label: string,
): TraversalFailure {
  const failure = requireRecord(value, label);
  return {
    path: requireString(failure.path, `${label}.path`),
    reason: requireString(failure.reason, `${label}.reason`),
  };
}

function validateRelationships(result: RepositoryParseResult): void {
  const fileByPath = new Map(result.files.map((file) => [file.path, file]));

  if (
    result.summary.filesFound !== result.files.length ||
    result.summary.filesParsed +
      result.summary.filesSkipped !==
      result.summary.filesFound
  ) {
    throw new Error("File counts do not match the output file list.");
  }
  if (
    result.summary.filesParsed !==
    result.files.filter((file) => file.parseStatus === "parsed").length
  ) {
    throw new Error("filesParsed does not match file parse statuses.");
  }
  if (
    result.summary.filesSkipped !== result.skips.length ||
    result.skips.some((skip) => fileByPath.get(skip.path)?.parseStatus !== "skipped")
  ) {
    throw new Error("Every skipped file must have exactly one skip reason.");
  }
  if (
    result.summary.distinctFolders !==
    new Set(result.files.map((file) => file.folder)).size
  ) {
    throw new Error("distinctFolders does not match file folder values.");
  }
  if (result.summary.edgeCount !== result.edges.length) {
    throw new Error("edgeCount does not match the edge list.");
  }
  if (result.summary.importsSeen !== result.imports.length) {
    throw new Error("importsSeen does not match the import list.");
  }
  const uniqueRoles = new Set<string>();
  for (const role of result.fileRoles) {
    if (!fileByPath.has(role.filePath)) {
      throw new Error("Every file role must refer to an existing file.");
    }
    const key = JSON.stringify([role.filePath, role.role]);
    if (uniqueRoles.has(key)) {
      throw new Error("The file role list contains duplicate assignments.");
    }
    uniqueRoles.add(key);
  }
  for (const route of result.routes) {
    if (!fileByPath.has(route.filePath)) {
      throw new Error("Every route must refer to an existing file.");
    }
  }
  if (
    result.coverage.resolvedInternal +
      result.coverage.external +
      result.coverage.excluded +
      result.coverage.unresolved !==
    result.imports.length
  ) {
    throw new Error("Import coverage does not account for every import.");
  }

  const reExports = result.imports.filter(
    (entry) => entry.kind === "re-export",
  );
  const reExportCounts = {
    found: reExports.length,
    resolved: reExports.filter(
      (entry) =>
        entry.outcome === "resolved-internal" || entry.outcome === "external",
    ).length,
    excluded: reExports.filter((entry) => entry.outcome === "excluded").length,
    unresolved: reExports.filter((entry) => entry.outcome === "unresolved").length,
  };

  if (
    result.summary.reExportsFound !== reExportCounts.found ||
    result.summary.reExportsResolved !== reExportCounts.resolved ||
    result.summary.reExportsExcluded !== reExportCounts.excluded ||
    result.summary.reExportsUnresolved !== reExportCounts.unresolved
  ) {
    throw new Error("Re-export counts do not match the import records.");
  }

  const uniqueEdges = new Set<string>();
  const incoming = new Map<string, Set<string>>();
  const outgoing = new Map<string, Set<string>>();

  for (const edge of result.edges) {
    if (!fileByPath.has(edge.sourceFile) || !fileByPath.has(edge.targetFile)) {
      throw new Error("Every dependency edge must refer to existing file nodes.");
    }

    const key = JSON.stringify([edge.sourceFile, edge.targetFile, edge.kind]);
    if (uniqueEdges.has(key)) {
      throw new Error("The edge list contains duplicate file connections.");
    }
    uniqueEdges.add(key);

    const incomingSources = incoming.get(edge.targetFile) ?? new Set<string>();
    incomingSources.add(edge.sourceFile);
    incoming.set(edge.targetFile, incomingSources);

    const outgoingTargets = outgoing.get(edge.sourceFile) ?? new Set<string>();
    outgoingTargets.add(edge.targetFile);
    outgoing.set(edge.sourceFile, outgoingTargets);
  }

  for (const file of result.files) {
    if (file.folder !== folderOf(file.path)) {
      throw new Error(`Folder metadata does not match ${file.path}.`);
    }
    if (
      file.fanIn !== (incoming.get(file.path)?.size ?? 0) ||
      file.fanOut !== (outgoing.get(file.path)?.size ?? 0)
    ) {
      throw new Error(`Fan-in or fan-out does not match the edge list for ${file.path}.`);
    }
  }

  for (const entry of result.imports) {
    if (!fileByPath.has(entry.sourceFile)) {
      throw new Error("Every import record must refer to an existing source file.");
    }
    if (
      entry.outcome === "resolved-internal" &&
      (!entry.targetFile || !fileByPath.has(entry.targetFile))
    ) {
      throw new Error("Every resolved internal import must target a file node.");
    }
    if (entry.outcome !== "resolved-internal" && entry.reason === null) {
      throw new Error("Every non-internal import outcome must include a reason.");
    }
  }
}

function requireRecord(
  value: unknown,
  label: string,
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function requireArray<T>(
  value: unknown,
  label: string,
  parseItem: (item: unknown, label: string) => T,
): T[] {
  if (!Array.isArray(value)) {
    throw new Error(`${label} must be an array.`);
  }
  return value.map((item, index) => parseItem(item, `${label}[${index}]`));
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new Error(`${label} must be a string.`);
  }
  return value;
}

function requireCount(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new Error(`${label} must be a non-negative integer.`);
  }
  return value as number;
}

function requirePositiveCount(value: unknown, label: string): number {
  const count = requireCount(value, label);
  if (count < 1) {
    throw new Error(`${label} must be greater than zero.`);
  }
  return count;
}

function requireImportKind(value: unknown, label: string): ImportKind {
  if (typeof value !== "string" || !IMPORT_KINDS.has(value as ImportKind)) {
    throw new Error(`${label} is not a supported import kind.`);
  }
  return value as ImportKind;
}

function requireImportOutcome(value: unknown, label: string): ImportOutcome {
  if (
    typeof value !== "string" ||
    !IMPORT_OUTCOMES.has(value as ImportOutcome)
  ) {
    throw new Error(`${label} is not a supported import outcome.`);
  }
  return value as ImportOutcome;
}

function folderOf(filePath: string): string {
  const folder = path.posix.dirname(filePath);
  return folder === "" ? "." : folder;
}
