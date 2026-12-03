import { createHash } from "node:crypto";
import { isBuiltin } from "node:module";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import type { RepositoryAdapter } from "./adapter";
import { detectRepositoryAdapter } from "./adapters";
import {
  PARSER_FORMAT_VERSION,
  type DependencyEdge,
  type DirectoryExclusion,
  type FileSkip,
  type ImportKind,
  type ImportOutcome,
  type ImportResolution,
  type ParsedFile,
  type RepositoryParseResult,
  type TraversalFailure,
} from "./types";

const SOURCE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mts",
  ".cts",
  ".mjs",
  ".cjs",
]);

const EXCLUDED_DIRECTORY_NAMES = new Map([
  ["node_modules", "Installed third-party dependencies are outside repository source."],
  ["build", "Build output is excluded from repository source."],
  ["dist", "Build output is excluded from repository source."],
  ["out", "Build output is excluded from repository source."],
  ["coverage", "Generated test coverage output is excluded from repository source."],
  ["target", "Build output is excluded from repository source."],
  ["vendor", "Vendored dependencies are outside repository source."],
]);

interface SourceCandidate {
  absolutePath: string;
  relativePath: string;
  symlink: boolean;
}

interface ScanResult {
  sourceFiles: SourceCandidate[];
  configFiles: string[];
  excludedDirectories: DirectoryExclusion[];
  traversalFailures: TraversalFailure[];
}

interface CompilerSettings {
  configPath: string | null;
  options: ts.CompilerOptions;
  cache: ts.ModuleResolutionCache;
}

interface ImportCandidate {
  sourceFile: string;
  absoluteSourcePath: string;
  line: number;
  column: number;
  kind: ImportKind;
  specifier: string | null;
  expression: string | null;
}

interface ImportResolutionResult {
  resolution: ImportResolution;
  edge: DependencyEdge | null;
}

export interface ParseRepositoryOptions {
  adapter?: RepositoryAdapter;
}

export async function parseRepository(
  rootPath: string,
  options: ParseRepositoryOptions = {},
): Promise<RepositoryParseResult> {
  const resolvedRootPath = await realpath(path.resolve(rootPath));
  const rootStats = await stat(resolvedRootPath);

  if (!rootStats.isDirectory()) {
    throw new Error(`Repository root is not a directory: ${resolvedRootPath}`);
  }

  const detection = options.adapter
    ? { adapter: options.adapter, issues: [] }
    : await detectRepositoryAdapter(resolvedRootPath);
  const adapter = detection.adapter;
  const sourceRoots = adapter.getSourceRoots(resolvedRootPath);

  if (sourceRoots.length === 0) {
    throw new Error(`Adapter "${adapter.name}" did not select any source roots.`);
  }

  for (const sourceRoot of sourceRoots) {
    if (!isWithinRoot(resolvedRootPath, sourceRoot)) {
      throw new Error(
        `Adapter "${adapter.name}" selected a source root outside the repository.`,
      );
    }
  }

  const scan = await scanRepository(resolvedRootPath, sourceRoots);
  const settings = createCompilerSettings(resolvedRootPath, scan.configFiles);
  const files: ParsedFile[] = [];
  const skips: FileSkip[] = [];
  const importCandidates: ImportCandidate[] = [];
  const sourceFilesByPath = new Map<string, ts.SourceFile>();

  for (const candidate of scan.sourceFiles) {
    if (candidate.symlink) {
      const skip: FileSkip = {
        path: candidate.relativePath,
        reason: "symlink-not-followed",
        details: "Symbolic-link source files are not followed to avoid duplicate or external nodes.",
      };
      skips.push(skip);
      files.push(createSkippedFile(candidate.relativePath));
      continue;
    }

    let content: Buffer;

    try {
      content = await readFile(candidate.absolutePath);
    } catch (error) {
      const skip: FileSkip = {
        path: candidate.relativePath,
        reason: "read-error",
        details: errorMessage(error),
      };
      skips.push(skip);
      files.push(createSkippedFile(candidate.relativePath));
      continue;
    }

    const text = content.toString("utf8");
    const sourceFile = ts.createSourceFile(
      candidate.absolutePath,
      text,
      ts.ScriptTarget.Latest,
      true,
      scriptKindFor(candidate.absolutePath),
    );
    sourceFilesByPath.set(candidate.relativePath, sourceFile);
    const parseErrors = ts.transpileModule(text, {
      fileName: /\.d\.(?:ts|mts|cts)$/i.test(candidate.absolutePath)
        ? candidate.absolutePath.replace(/\.d\.(?:ts|mts|cts)$/i, ".ts")
        : candidate.absolutePath,
      reportDiagnostics: true,
    }).diagnostics?.filter(
      (diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error,
    ) ?? [];
    const parseStatus = parseErrors.length === 0 ? "parsed" : "skipped";
    const commonJsExports = collectCommonJsExports(sourceFile);

    files.push({
      path: candidate.relativePath,
      folder: pathToPosix(path.dirname(candidate.relativePath)),
      extension: path.extname(candidate.relativePath).toLowerCase(),
      lineCount: countLines(text),
      sha256: createHash("sha256").update(content).digest("hex"),
      moduleKind: ts.isExternalModule(sourceFile) ? "module" : "script",
      parseStatus,
      fanIn: 0,
      fanOut: 0,
      ...(commonJsExports.length > 0 ? { exports: commonJsExports } : {}),
    });

    if (parseErrors.length > 0) {
      skips.push({
        path: candidate.relativePath,
        reason: "parse-error",
        details: parseErrors
          .map((diagnostic: ts.Diagnostic) =>
            ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
          )
          .join("; "),
      });
    }

    importCandidates.push(
      ...collectImports(sourceFile, candidate.relativePath, candidate.absolutePath),
    );
  }

  const fileByCanonicalPath = new Map(
    files.map((file) => [
      canonicalPath(path.resolve(resolvedRootPath, file.path)),
      file,
    ]),
  );
  const importResults = importCandidates.map((candidate) =>
    resolveImportCandidate(
      candidate,
      resolvedRootPath,
      fileByCanonicalPath,
      settings,
      scan.excludedDirectories,
    ),
  );
  const imports = importResults.map(({ resolution }) => resolution);
  const edges = deduplicateEdges(
    importResults.flatMap(({ edge }) => (edge ? [edge] : [])),
  );

  addFanCounts(files, edges);
  const fileRoles = files
    .flatMap((file) => {
      const sourceFile = sourceFilesByPath.get(file.path) ?? null;
      const assignedRoles = adapter.getFileRoles?.(file.path, sourceFile) ?? [];
      const roles =
        assignedRoles.length > 0 ? [...new Set(assignedRoles)] : ["Source files"];
      return roles.map((role) => ({ filePath: file.path, role }));
    })
    .sort(
      (left, right) =>
        left.filePath.localeCompare(right.filePath) ||
        left.role.localeCompare(right.role),
    );
  const routes = files
    .flatMap((file) => {
      const sourceFile = sourceFilesByPath.get(file.path);
      if (!sourceFile || file.parseStatus !== "parsed") {
        return [];
      }
      return adapter.getRoutes?.(file.path, sourceFile) ?? [];
    })
    .sort(
      (left, right) =>
        left.path.localeCompare(right.path) ||
        left.method.localeCompare(right.method) ||
        left.filePath.localeCompare(right.filePath) ||
        (left.handlerName ?? "").localeCompare(right.handlerName ?? ""),
    );

  const coverage = countCoverage(imports);
  const reExports = imports.filter((entry) => entry.kind === "re-export");
  const summary = {
    filesFound: files.length,
    filesParsed: files.filter((file) => file.parseStatus === "parsed").length,
    filesSkipped: skips.length,
    distinctFolders: new Set(files.map((file) => file.folder)).size,
    importsSeen: imports.length,
    edgeCount: edges.length,
    reExportsFound: reExports.length,
    reExportsResolved: reExports.filter(
      (entry) =>
        entry.outcome === "resolved-internal" || entry.outcome === "external",
    ).length,
    reExportsExcluded: reExports.filter((entry) => entry.outcome === "excluded")
      .length,
    reExportsUnresolved: reExports.filter(
      (entry) => entry.outcome === "unresolved",
    ).length,
  };

  return {
    formatVersion: PARSER_FORMAT_VERSION,
    rootPath: resolvedRootPath,
    adapter: adapter.name,
    summary,
    coverage,
    files: files.sort((left, right) => left.path.localeCompare(right.path)),
    edges,
    fileRoles,
    routes,
    imports,
    skips: skips.sort((left, right) => left.path.localeCompare(right.path)),
    excludedDirectories: scan.excludedDirectories.sort((left, right) =>
      left.path.localeCompare(right.path),
    ),
    traversalFailures: scan.traversalFailures.sort((left, right) =>
      left.path.localeCompare(right.path),
    ),
    configurationIssues: [...detection.issues, ...settings.issues],
  };
}

async function scanRepository(
  rootPath: string,
  sourceRoots: readonly string[],
): Promise<ScanResult> {
  const sourceFiles: SourceCandidate[] = [];
  const configFiles = new Set<string>();
  const excludedDirectories: DirectoryExclusion[] = [];
  const traversalFailures: TraversalFailure[] = [];

  async function walk(directory: string): Promise<void> {
    let entries;

    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      traversalFailures.push({
        path: relativePath(rootPath, directory),
        reason: errorMessage(error),
      });
      return;
    }

    entries.sort((left, right) => left.name.localeCompare(right.name));

    for (const entry of entries) {
      const absolutePath = path.join(directory, entry.name);
      const relative = relativePath(rootPath, absolutePath);

      if (entry.isSymbolicLink()) {
        if (isSourceFile(absolutePath)) {
          sourceFiles.push({
            absolutePath,
            relativePath: relative,
            symlink: true,
          });
        } else {
          excludedDirectories.push({
            path: relative,
            reason: "Symbolic links are not followed to avoid cycles and external paths.",
          });
        }
        continue;
      }

      if (entry.isDirectory()) {
        const exclusion = excludedDirectoryReason(entry.name);

        if (exclusion) {
          excludedDirectories.push({ path: relative, reason: exclusion });
        } else {
          await walk(absolutePath);
        }
        continue;
      }

      if (!entry.isFile()) {
        continue;
      }

      if (entry.name === "tsconfig.json" || entry.name === "jsconfig.json") {
        configFiles.add(absolutePath);
      }

      if (isSourceFile(absolutePath)) {
        sourceFiles.push({
          absolutePath,
          relativePath: relative,
          symlink: false,
        });
      }
    }
  }

  for (const sourceRoot of sourceRoots) {
    await walk(path.resolve(sourceRoot));
  }

  return {
    sourceFiles,
    configFiles: [...configFiles].sort(),
    excludedDirectories,
    traversalFailures,
  };
}

function excludedDirectoryReason(name: string): string | null {
  const normalizedName = name.toLowerCase();
  const knownReason = EXCLUDED_DIRECTORY_NAMES.get(normalizedName);

  if (knownReason) {
    return knownReason;
  }

  if (name.startsWith(".")) {
    return "Hidden tool, metadata, or generated directories are excluded by the fallback adapter.";
  }

  return null;
}

function createCompilerSettings(
  rootPath: string,
  configPaths: string[],
): { forFile(filePath: string): CompilerSettings; issues: string[] } {
  const issues: string[] = [];
  const fallbackOptions: ts.CompilerOptions = {
    allowJs: true,
    module: ts.ModuleKind.CommonJS,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    resolveJsonModule: true,
  };
  const parsedConfigs = configPaths.map((configPath) => {
    const readResult = ts.readConfigFile(configPath, ts.sys.readFile);

    if (readResult.error) {
      issues.push(
        `${relativePath(rootPath, configPath)}: ${ts.flattenDiagnosticMessageText(readResult.error.messageText, "\n")}`,
      );
      return {
        configPath,
        options: fallbackOptions,
      };
    }

    const parsed = ts.parseJsonConfigFileContent(
      readResult.config,
      ts.sys,
      path.dirname(configPath),
      undefined,
      configPath,
    );

    for (const diagnostic of parsed.errors) {
      issues.push(
        `${relativePath(rootPath, configPath)}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`,
      );
    }

    return {
      configPath,
      options: {
        ...parsed.options,
        allowJs: true,
        resolveJsonModule: true,
      },
    };
  });
  const settingsCache = new Map<string, CompilerSettings>();

  return {
    issues,
    forFile(filePath) {
      const containingConfig = parsedConfigs
        .filter(({ configPath }) =>
          isWithinRoot(path.dirname(configPath), filePath),
        )
        .sort(
          (left, right) =>
            path.dirname(right.configPath).length -
            path.dirname(left.configPath).length,
        )[0];
      const configKey = containingConfig?.configPath ?? "<fallback>";
      const cached = settingsCache.get(configKey);

      if (cached) {
        return cached;
      }

      const compilerOptions = containingConfig?.options ?? fallbackOptions;
      const settings = {
        configPath: containingConfig?.configPath ?? null,
        options: compilerOptions,
        cache: ts.createModuleResolutionCache(
          rootPath,
          canonicalPath,
          compilerOptions,
        ),
      };
      settingsCache.set(configKey, settings);
      return settings;
    },
  };
}

function collectImports(
  sourceFile: ts.SourceFile,
  relativeSourcePath: string,
  absoluteSourcePath: string,
): ImportCandidate[] {
  const imports: ImportCandidate[] = [];

  function add(
    node: ts.Node,
    kind: ImportKind,
    specifier: string | null,
    expression: string | null,
  ) {
    imports.push({
      sourceFile: relativeSourcePath,
      absoluteSourcePath,
      line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
      column:
        sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).character +
        1,
      kind,
      specifier,
      expression,
    });
  }

  function visit(node: ts.Node): void {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      add(node, "import", node.moduleSpecifier.text, null);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      add(node, "re-export", node.moduleSpecifier.text, null);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      const argument = node.arguments[0];

      if (node.arguments.length === 1 && argument && ts.isStringLiteralLike(argument)) {
        add(node, "dynamic-import", argument.text, null);
      } else {
        add(
          node,
          "dynamic-import",
          null,
          node.arguments.map((item) => item.getText(sourceFile)).join(", "),
        );
      }
    } else if (isLiteralRequireCall(node)) {
      add(node, "import", node.arguments[0].text, null);
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return imports;
}

function isLiteralRequireCall(
  node: ts.Node,
): node is ts.CallExpression & { arguments: ts.NodeArray<ts.StringLiteralLike> } {
  return (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "require" &&
    node.arguments.length === 1 &&
    ts.isStringLiteralLike(node.arguments[0])
  );
}

export function collectCommonJsExports(sourceFile: ts.SourceFile): string[] {
  const names = new Set<string>();

  function visit(node: ts.Node): void {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ) {
      collectAssignmentExports(node.left, node.right, names);
    } else if (ts.isCallExpression(node)) {
      collectCallExports(node, names);
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return [...names].sort();
}

function collectAssignmentExports(
  left: ts.Expression,
  right: ts.Expression,
  names: Set<string>,
): void {
  const target = unwrapParentheses(left);

  if (isModuleExportsReference(target)) {
    const value = unwrapExportsAssignmentChain(right);
    if (ts.isObjectLiteralExpression(value)) {
      addObjectLiteralExportNames(value, names);
    }
    return;
  }

  const exportedProperty = getExportsPropertyName(target);
  if (exportedProperty !== null) {
    names.add(exportedProperty);
  }
}

function collectCallExports(node: ts.CallExpression, names: Set<string>): void {
  if (!ts.isPropertyAccessExpression(node.expression)) {
    return;
  }
  if (
    !ts.isIdentifier(node.expression.expression) ||
    node.expression.expression.text !== "Object"
  ) {
    return;
  }

  const method = node.expression.name.text;
  const firstArg = node.arguments[0];
  if (!firstArg || !isExportsOrModuleExports(firstArg)) {
    return;
  }

  if (method === "assign") {
    for (const arg of node.arguments.slice(1)) {
      const unwrapped = unwrapParentheses(arg);
      if (ts.isObjectLiteralExpression(unwrapped)) {
        addObjectLiteralExportNames(unwrapped, names);
      }
    }
  } else if (method === "defineProperty") {
    const propertyName = node.arguments[1];
    if (propertyName && ts.isStringLiteralLike(propertyName)) {
      names.add(propertyName.text);
    }
  }
}

function unwrapParentheses(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (ts.isParenthesizedExpression(current)) {
    current = current.expression;
  }
  return current;
}

function unwrapExportsAssignmentChain(expression: ts.Expression): ts.Expression {
  let current = unwrapParentheses(expression);
  while (
    ts.isBinaryExpression(current) &&
    current.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    isExportsOrModuleExports(current.left)
  ) {
    current = unwrapParentheses(current.right);
  }
  return current;
}

function isExportsIdentifier(expression: ts.Expression): boolean {
  const unwrapped = unwrapParentheses(expression);
  return ts.isIdentifier(unwrapped) && unwrapped.text === "exports";
}

function isModuleExportsReference(expression: ts.Expression): boolean {
  const unwrapped = unwrapParentheses(expression);
  return (
    ts.isPropertyAccessExpression(unwrapped) &&
    ts.isIdentifier(unwrapped.expression) &&
    unwrapped.expression.text === "module" &&
    unwrapped.name.text === "exports"
  );
}

function isExportsOrModuleExports(expression: ts.Expression): boolean {
  return isExportsIdentifier(expression) || isModuleExportsReference(expression);
}

function getExportsPropertyName(expression: ts.Expression): string | null {
  if (ts.isPropertyAccessExpression(expression)) {
    if (isExportsOrModuleExports(expression.expression)) {
      return expression.name.text;
    }
    return null;
  }

  if (
    ts.isElementAccessExpression(expression) &&
    isExportsOrModuleExports(expression.expression) &&
    ts.isStringLiteralLike(expression.argumentExpression)
  ) {
    return expression.argumentExpression.text;
  }

  return null;
}

function addObjectLiteralExportNames(
  objectLiteral: ts.ObjectLiteralExpression,
  names: Set<string>,
): void {
  for (const property of objectLiteral.properties) {
    if (ts.isShorthandPropertyAssignment(property)) {
      names.add(property.name.text);
    } else if (
      (ts.isPropertyAssignment(property) ||
        ts.isMethodDeclaration(property) ||
        ts.isGetAccessorDeclaration(property) ||
        ts.isSetAccessorDeclaration(property)) &&
      (ts.isIdentifier(property.name) ||
        ts.isStringLiteralLike(property.name) ||
        ts.isNumericLiteral(property.name))
    ) {
      names.add(property.name.text);
    }
  }
}

function resolveImportCandidate(
  candidate: ImportCandidate,
  rootPath: string,
  fileByCanonicalPath: Map<string, ParsedFile>,
  settingsProvider: ReturnType<typeof createCompilerSettings>,
  excludedDirectories: DirectoryExclusion[],
): ImportResolutionResult {
  const sourceFile = candidate.absoluteSourcePath;
  const sourcePosition = { line: candidate.line, column: candidate.column };

  if (candidate.specifier === null) {
    return {
      resolution: {
        sourceFile: candidate.sourceFile,
        ...sourcePosition,
        kind: candidate.kind,
        specifier: null,
        expression: candidate.expression,
        outcome: "unresolved",
        targetFile: null,
        reason: "non-literal-dynamic-import",
        details: "The dynamic import expression is not a single string literal and cannot be resolved statically.",
        attemptedPaths: [],
      },
      edge: null,
    };
  }

  const specifier = candidate.specifier;

  if (isBuiltin(specifier)) {
    return makeNonInternalResolution(candidate, sourcePosition, {
      outcome: "external",
      reason: "node-builtin",
      details: "The specifier resolves to a Node.js built-in module.",
    });
  }

  if (!path.isAbsolute(specifier) && /^[a-z][a-z\d+.-]*:/i.test(specifier)) {
    return makeNonInternalResolution(candidate, sourcePosition, {
      outcome: "external",
      reason: "url-scheme",
      details: "URL-like specifiers are recorded as external and are never fetched.",
    });
  }

  if (specifier.startsWith(".") || path.isAbsolute(specifier)) {
    const directTargetPath = path.resolve(path.dirname(sourceFile), specifier);

    if (
      isWithinRoot(rootPath, directTargetPath) &&
      ts.sys.fileExists(directTargetPath) &&
      !SOURCE_EXTENSIONS.has(path.extname(directTargetPath).toLowerCase())
    ) {
      const directTarget = relativePath(rootPath, directTargetPath);
      const excludedDirectory = excludedDirectories.find(
        (directory) =>
          directTarget === directory.path ||
          directTarget.startsWith(`${directory.path}/`),
      );

      return makeNonInternalResolution(candidate, sourcePosition, {
        outcome: "excluded",
        reason: excludedDirectory ? "excluded-directory" : "unsupported-file-type",
        details: excludedDirectory
          ? `Target is under "${excludedDirectory.path}": ${excludedDirectory.reason}`
          : `The exact target "${directTarget}" is not a supported source file.`,
        targetFile: directTarget,
      });
    }
  }

  const settings = settingsProvider.forFile(sourceFile);
  const result = ts.resolveModuleName(
    specifier,
    sourceFile,
    settings.options,
    ts.sys,
    settings.cache,
  );
  const resolvedFileName = result.resolvedModule?.resolvedFileName;

  if (!resolvedFileName) {
    const isRelativeOrAbsolute =
      specifier.startsWith(".") || path.isAbsolute(specifier);
    return {
      resolution: {
        sourceFile: candidate.sourceFile,
        ...sourcePosition,
        kind: candidate.kind,
        specifier,
        expression: null,
        outcome: "unresolved",
        targetFile: null,
        reason: isRelativeOrAbsolute
          ? "relative-module-not-found"
          : "module-not-found",
        details:
          "TypeScript's local resolver found no matching file or installed package.",
        attemptedPaths: [],
      },
      edge: null,
    };
  }

  const absoluteTargetPath = path.resolve(resolvedFileName);
  const relativeTargetPath = relativePath(rootPath, absoluteTargetPath);

  if (!isWithinRoot(rootPath, absoluteTargetPath)) {
    return makeNonInternalResolution(candidate, sourcePosition, {
      outcome: "external",
      reason: "outside-repository",
      details: "TypeScript resolved the target outside the selected repository root.",
    });
  }

  if (relativeTargetPath.split("/").includes("node_modules")) {
    return makeNonInternalResolution(candidate, sourcePosition, {
      outcome: "external",
      reason: "installed-dependency",
      details: "TypeScript resolved the target under an installed node_modules directory.",
    });
  }

  const excludedDirectory = excludedDirectories.find(
    (directory) =>
      relativeTargetPath === directory.path ||
      relativeTargetPath.startsWith(`${directory.path}/`),
  );

  if (excludedDirectory) {
    return makeNonInternalResolution(candidate, sourcePosition, {
      outcome: "excluded",
      reason: "excluded-directory",
      details: `Target is under "${excludedDirectory.path}": ${excludedDirectory.reason}`,
      targetFile: relativeTargetPath,
    });
  }

  if (!SOURCE_EXTENSIONS.has(path.extname(absoluteTargetPath).toLowerCase())) {
    return makeNonInternalResolution(candidate, sourcePosition, {
      outcome: "excluded",
      reason: "unsupported-file-type",
      details: `Resolved target "${relativeTargetPath}" is not a supported source file.`,
      targetFile: relativeTargetPath,
    });
  }

  const targetFile = fileByCanonicalPath.get(
    canonicalPath(absoluteTargetPath),
  );

  if (!targetFile) {
    return makeNonInternalResolution(candidate, sourcePosition, {
      outcome: "excluded",
      reason: "target-not-selected",
      details: `Resolved source target "${relativeTargetPath}" was not included in the scanned source roots.`,
      targetFile: relativeTargetPath,
    });
  }

  return {
    resolution: {
      sourceFile: candidate.sourceFile,
      ...sourcePosition,
      kind: candidate.kind,
      specifier,
      expression: null,
      outcome: "resolved-internal",
      targetFile: targetFile.path,
      reason: null,
      details: null,
      attemptedPaths: [],
    },
    edge: {
      sourceFile: candidate.sourceFile,
      targetFile: targetFile.path,
      kind: candidate.kind,
      specifiers: [specifier],
    },
  };
}

function makeNonInternalResolution(
  candidate: ImportCandidate,
  position: { line: number; column: number },
  result: {
    outcome: Exclude<ImportOutcome, "resolved-internal" | "unresolved">;
    reason: string;
    details: string;
    targetFile?: string;
  },
): ImportResolutionResult {
  return {
    resolution: {
      sourceFile: candidate.sourceFile,
      ...position,
      kind: candidate.kind,
      specifier: candidate.specifier,
      expression: candidate.expression,
      outcome: result.outcome,
      targetFile: result.targetFile ?? null,
      reason: result.reason,
      details: result.details,
      attemptedPaths: [],
    },
    edge: null,
  };
}

function deduplicateEdges(edges: DependencyEdge[]): DependencyEdge[] {
  const deduplicated = new Map<string, DependencyEdge>();

  for (const edge of edges) {
    const key = JSON.stringify([
      edge.sourceFile,
      edge.targetFile,
      edge.kind,
    ]);
    const existing = deduplicated.get(key);

    if (existing) {
      existing.specifiers = [...new Set([...existing.specifiers, ...edge.specifiers])].sort();
    } else {
      deduplicated.set(key, { ...edge, specifiers: [...edge.specifiers] });
    }
  }

  return [...deduplicated.values()].sort(
    (left, right) =>
      left.sourceFile.localeCompare(right.sourceFile) ||
      left.targetFile.localeCompare(right.targetFile) ||
      left.kind.localeCompare(right.kind),
  );
}

function addFanCounts(files: ParsedFile[], edges: DependencyEdge[]): void {
  const incoming = new Map<string, Set<string>>();
  const outgoing = new Map<string, Set<string>>();

  for (const edge of edges) {
    const sourceTargets = outgoing.get(edge.sourceFile) ?? new Set<string>();
    sourceTargets.add(edge.targetFile);
    outgoing.set(edge.sourceFile, sourceTargets);

    const targetSources = incoming.get(edge.targetFile) ?? new Set<string>();
    targetSources.add(edge.sourceFile);
    incoming.set(edge.targetFile, targetSources);
  }

  for (const file of files) {
    file.fanIn = incoming.get(file.path)?.size ?? 0;
    file.fanOut = outgoing.get(file.path)?.size ?? 0;
  }
}

function countCoverage(imports: ImportResolution[]): {
  resolvedInternal: number;
  external: number;
  excluded: number;
  unresolved: number;
} {
  return {
    resolvedInternal: countOutcome(imports, "resolved-internal"),
    external: countOutcome(imports, "external"),
    excluded: countOutcome(imports, "excluded"),
    unresolved: countOutcome(imports, "unresolved"),
  };
}

function countOutcome(
  imports: ImportResolution[],
  outcome: ImportOutcome,
): number {
  return imports.filter((entry) => entry.outcome === outcome).length;
}

function createSkippedFile(
  relativeFilePath: string,
): ParsedFile {
  return {
    path: relativeFilePath,
    folder: pathToPosix(path.dirname(relativeFilePath)),
    extension: path.extname(relativeFilePath).toLowerCase(),
    lineCount: null,
    sha256: null,
    moduleKind: "unknown",
    parseStatus: "skipped",
    fanIn: 0,
    fanOut: 0,
  };
}

function scriptKindFor(filePath: string): ts.ScriptKind {
  switch (path.extname(filePath).toLowerCase()) {
    case ".tsx":
      return ts.ScriptKind.TSX;
    case ".jsx":
      return ts.ScriptKind.JSX;
    case ".js":
    case ".mjs":
    case ".cjs":
      return ts.ScriptKind.JS;
    default:
      return ts.ScriptKind.TS;
  }
}

function isSourceFile(filePath: string): boolean {
  return SOURCE_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function countLines(text: string): number {
  if (text.length === 0) {
    return 0;
  }

  const separators = text.match(/\r\n|\r|\n/g)?.length ?? 0;
  return separators + (/(?:\r\n|\r|\n)$/.test(text) ? 0 : 1);
}

function isWithinRoot(rootPath: string, candidatePath: string): boolean {
  const relative = path.relative(rootPath, path.resolve(candidatePath));
  return (
    relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  );
}

function relativePath(rootPath: string, absolutePath: string): string {
  return pathToPosix(path.relative(rootPath, absolutePath)) || ".";
}

function pathToPosix(value: string): string {
  return value.split(path.sep).join("/");
}

function canonicalPath(value: string): string {
  const normalized = path.normalize(path.resolve(value));
  return ts.sys.useCaseSensitiveFileNames ? normalized : normalized.toLowerCase();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
