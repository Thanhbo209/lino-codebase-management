import ts from "typescript";
import type { RepositoryAdapter } from "../adapter";

const nextjsAdapterName = "Next.js";

const HTTP_METHODS = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
  "HEAD",
]);

export const nextAdapter: RepositoryAdapter & {
  matches: (
    manifest: Record<string, unknown>,
    entries: ReadonlySet<string>,
  ) => boolean;
} = {
  name: nextjsAdapterName,
  matches(manifest, entries) {
    return (
      hasDependency(manifest, "next") ||
      [...entries].some((entry) => /^next\.config\./i.test(entry))
    );
  },
  getSourceRoots: (repositoryRoot) => [repositoryRoot],
  getFileRoles(filePath, sourceFile) {
    const roles: string[] = [];

    if (isNextPageFile(filePath)) {
      roles.push("Page routes");
    }
    if (isNextApiFile(filePath)) {
      roles.push("API endpoints");
    }
    if (sourceFile && containsServerAction(sourceFile)) {
      roles.push("Server actions");
    }

    return roles.length > 0 ? roles : ["Source files"];
  },
  getRoutes(filePath, sourceFile) {
    const pageRoute = nextPageRoute(filePath);
    if (pageRoute) {
      return [
        {
          filePath,
          method: "PAGE",
          path: pageRoute,
          handlerName: null,
        },
      ];
    }

    const apiRoute = nextAppRoute(filePath);
    if (!apiRoute || !sourceFile) {
      return [];
    }

    return exportedHttpMethods(sourceFile).map((method) => ({
      filePath,
      method,
      path: apiRoute,
      handlerName: method,
    }));
  },
};

function hasDependency(
  manifest: Record<string, unknown>,
  name: string,
): boolean {
  return ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]
    .some((section) => {
      const dependencies = manifest[section];
      return (
        typeof dependencies === "object" &&
        dependencies !== null &&
        !Array.isArray(dependencies) &&
        name in dependencies
      );
    });
}

function pathSegments(filePath: string): string[] {
  return filePath.replaceAll("\\", "/").split("/");
}

function routeRoot(
  filePath: string,
  expectedRoot: "app" | "pages",
): { index: number; segments: string[] } | null {
  const segments = pathSegments(filePath);
  const index = segments.findIndex((segment) => segment === expectedRoot);
  if (index < 0) {
    return null;
  }
  return { index, segments };
}

function sourceFileStem(filePath: string): string {
  return (pathSegments(filePath).at(-1) ?? "").replace(/\.[^.]+$/, "");
}

function isNextPageFile(filePath: string): boolean {
  return nextPageRoute(filePath) !== null;
}

function isNextApiFile(filePath: string): boolean {
  const segments = pathSegments(filePath);
  const appRoot = routeRoot(filePath, "app");
  const pagesRoot = routeRoot(filePath, "pages");
  return (
    (appRoot !== null && nextAppRoute(filePath) !== null) ||
    (pagesRoot !== null &&
      pagesRoot.segments[pagesRoot.index + 1] === "api" &&
      segments.length > pagesRoot.index + 2)
  );
}

function nextPageRoute(filePath: string): string | null {
  const stem = sourceFileStem(filePath);
  const appRoot = routeRoot(filePath, "app");
  if (appRoot) {
    if (stem !== "page") {
      return null;
    }
    return routePath(
      appRoot.segments.slice(appRoot.index + 1, -1),
      true,
    );
  }

  const pagesRoot = routeRoot(filePath, "pages");
  if (
    !pagesRoot ||
    ["_app", "_document", "_error", "404", "500"].includes(stem) ||
    pagesRoot.segments.slice(pagesRoot.index + 1).includes("api")
  ) {
    return null;
  }

  const segments = pagesRoot.segments.slice(pagesRoot.index + 1, -1);
  if (stem !== "index") {
    segments.push(stem);
  }
  return routePath(segments, false);
}

function nextAppRoute(filePath: string): string | null {
  const appRoot = routeRoot(filePath, "app");
  if (!appRoot || sourceFileStem(filePath) !== "route") {
    return null;
  }
  return routePath(appRoot.segments.slice(appRoot.index + 1, -1), true);
}

function routePath(segments: string[], stripGroups: boolean): string | null {
  if (
    stripGroups &&
    segments.some(
      (segment) =>
        segment.startsWith("_") ||
        segment.startsWith("@") ||
        /^\(\.{1,2}\)/.test(segment),
    )
  ) {
    return null;
  }
  const routeSegments = stripGroups
    ? segments.filter(
        (segment) =>
          !(
            segment.startsWith("(") &&
            segment.endsWith(")") &&
            !/^\(\.{1,2}\)/.test(segment)
          ),
      )
    : segments;
  return routeSegments.length === 0 ? "/" : `/${routeSegments.join("/")}`;
}

function exportedHttpMethods(sourceFile: ts.SourceFile): string[] {
  const methods = new Set<string>();

  for (const statement of sourceFile.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name &&
      hasExportModifier(statement)
    ) {
      addHttpMethod(statement.name.text, methods);
    } else if (
      ts.isVariableStatement(statement) &&
      hasExportModifier(statement)
    ) {
      for (const declaration of statement.declarationList.declarations) {
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.initializer &&
          (ts.isArrowFunction(declaration.initializer) ||
            ts.isFunctionExpression(declaration.initializer))
        ) {
          addHttpMethod(declaration.name.text, methods);
        }
      }
    } else if (
      ts.isExportDeclaration(statement) &&
      !statement.isTypeOnly &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const element of statement.exportClause.elements) {
        if (!element.isTypeOnly) {
          addHttpMethod(element.name.text, methods);
        }
      }
    }
  }

  return [...methods].sort();
}

function addHttpMethod(name: string, methods: Set<string>): void {
  const method = name.toUpperCase();
  if (HTTP_METHODS.has(method)) {
    methods.add(method);
  }
}

function hasExportModifier(node: ts.Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node)?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
    ) ??
      false)
  );
}

function containsServerAction(sourceFile: ts.SourceFile): boolean {
  if (hasUseServerDirective(sourceFile.statements)) {
    return true;
  }

  let found = false;
  function visit(node: ts.Node): void {
    if (found) {
      return;
    }
    const body = functionBody(node);
    if (body && hasUseServerDirective(body.statements)) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  }
  ts.forEachChild(sourceFile, visit);
  return found;
}

function functionBody(node: ts.Node): ts.Block | null {
  if (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node)
  ) {
    return node.body && ts.isBlock(node.body) ? node.body : null;
  }
  return null;
}

function hasUseServerDirective(
  statements: readonly ts.Statement[],
): boolean {
  const first = statements[0];
  return (
    first !== undefined &&
    ts.isExpressionStatement(first) &&
    ts.isStringLiteral(first.expression) &&
    first.expression.text === "use server"
  );
}
