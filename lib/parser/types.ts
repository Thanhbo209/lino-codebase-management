export const PARSER_FORMAT_VERSION = 2 as const;
export type ParserFormatVersion = 1 | typeof PARSER_FORMAT_VERSION;

export type ImportKind = "import" | "re-export" | "dynamic-import";
export type ImportOutcome =
  | "resolved-internal"
  | "external"
  | "excluded"
  | "unresolved";
export type FileParseStatus = "parsed" | "skipped";
export type ModuleKind = "module" | "script" | "unknown";

export interface ParsedFile {
  path: string;
  folder: string;
  extension: string;
  lineCount: number | null;
  sha256: string | null;
  moduleKind: ModuleKind;
  parseStatus: FileParseStatus;
  fanIn: number;
  fanOut: number;
  exports?: string[];
}

export interface FileSkip {
  path: string;
  reason: "read-error" | "parse-error" | "symlink-not-followed";
  details: string;
}

export interface DirectoryExclusion {
  path: string;
  reason: string;
}

export interface TraversalFailure {
  path: string;
  reason: string;
}

export interface ImportResolution {
  sourceFile: string;
  line: number;
  column: number;
  kind: ImportKind;
  specifier: string | null;
  expression: string | null;
  outcome: ImportOutcome;
  targetFile: string | null;
  reason: string | null;
  details: string | null;
  attemptedPaths: string[];
}

export interface DependencyEdge {
  sourceFile: string;
  targetFile: string;
  kind: ImportKind;
  specifiers: string[];
}

export interface FileRole {
  filePath: string;
  role: string;
}

export interface DetectedRoute {
  filePath: string;
  method: string;
  path: string;
  handlerName: string | null;
}

export interface RepositoryParseSummary {
  filesFound: number;
  filesParsed: number;
  filesSkipped: number;
  distinctFolders: number;
  importsSeen: number;
  edgeCount: number;
  reExportsFound: number;
  reExportsResolved: number;
  reExportsExcluded: number;
  reExportsUnresolved: number;
}

export interface ImportCoverage {
  resolvedInternal: number;
  external: number;
  excluded: number;
  unresolved: number;
}

export interface RepositoryParseResult {
  formatVersion: ParserFormatVersion;
  rootPath: string;
  adapter: string;
  summary: RepositoryParseSummary;
  coverage: ImportCoverage;
  files: ParsedFile[];
  edges: DependencyEdge[];
  fileRoles: FileRole[];
  routes: DetectedRoute[];
  imports: ImportResolution[];
  skips: FileSkip[];
  excludedDirectories: DirectoryExclusion[];
  traversalFailures: TraversalFailure[];
  configurationIssues: string[];
}
