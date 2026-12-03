import path from "node:path";
import ts from "typescript";
import type { RepositoryAdapter } from "../adapter";
import type { DetectedRoute } from "../types";

const ROUTE_DECORATORS: Readonly<Record<string, string>> = {
  Get: "GET",
  Post: "POST",
  Put: "PUT",
  Patch: "PATCH",
  Delete: "DELETE",
  Options: "OPTIONS",
  Head: "HEAD",
  All: "ALL",
};

const ROLE_SUFFIXES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\.controller(?:\.(?:spec|test))?$/i, "Controllers"],
  [/\.service(?:\.(?:spec|test))?$/i, "Services"],
  [/\.module(?:\.(?:spec|test))?$/i, "Modules"],
  [/\.entity(?:\.(?:spec|test))?$/i, "Entities"],
];

export const nestAdapter: RepositoryAdapter & {
  matches: (
    manifest: Record<string, unknown>,
    entries: ReadonlySet<string>,
  ) => boolean;
} = {
  name: "NestJS",
  matches(manifest, entries) {
    return hasDependency(manifest, "@nestjs/core") || entries.has("nest-cli.json");
  },
  getSourceRoots: (repositoryRoot) => [repositoryRoot],
  getFileRoles(filePath) {
    const stem = path.posix.basename(filePath).replace(/\.[^.]+$/, "");
    const role = ROLE_SUFFIXES.find(([pattern]) => pattern.test(stem))?.[1];
    return role ? [role] : ["Source files"];
  },
  getRoutes(filePath, sourceFile): readonly DetectedRoute[] {
    if (
      !sourceFile ||
      !ROLE_SUFFIXES[0][0].test(
        path.posix.basename(filePath).replace(/\.[^.]+$/, ""),
      )
    ) {
      return [];
    }

    const importedDecorators = getNestDecoratorImports(sourceFile);
    const routes: DetectedRoute[] = [];

    for (const statement of sourceFile.statements) {
      if (!ts.isClassDeclaration(statement) || !statement.name) {
        continue;
      }

      const controllerDecorator = decoratorsOf(statement).find(
        (decorator) =>
          getDecoratorName(decorator, importedDecorators) === "Controller",
      );
      if (!controllerDecorator) {
        continue;
      }
      const controllerPath = literalDecoratorPath(controllerDecorator);
      if (controllerPath === null) {
        continue;
      }

      for (const member of statement.members) {
        if (!ts.isMethodDeclaration(member)) {
          continue;
        }
        const handlerName = getPropertyName(member.name);
        if (!handlerName) {
          continue;
        }

        for (const decorator of decoratorsOf(member)) {
          const decoratorName = getDecoratorName(
            decorator,
            importedDecorators,
          );
          const method = decoratorName
            ? ROUTE_DECORATORS[decoratorName]
            : undefined;
          if (!method) {
            continue;
          }
          const methodPath = literalDecoratorPath(decorator);
          if (methodPath === null) {
            continue;
          }

          routes.push({
            filePath,
            method,
            path: joinRoutePaths(controllerPath, methodPath),
            handlerName,
          });
        }
      }
    }

    return deduplicateRoutes(routes);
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

function getNestDecoratorImports(
  sourceFile: ts.SourceFile,
): { named: Map<string, string>; namespaces: Set<string> } {
  const named = new Map<string, string>();
  const namespaces = new Set<string>();

  for (const statement of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== "@nestjs/common" ||
      statement.importClause?.isTypeOnly ||
      !statement.importClause?.namedBindings
    ) {
      continue;
    }

    const bindings = statement.importClause.namedBindings;
    if (ts.isNamespaceImport(bindings)) {
      namespaces.add(bindings.name.text);
    } else {
      for (const element of bindings.elements) {
        if (element.isTypeOnly) {
          continue;
        }
        const importedName = element.propertyName?.text ?? element.name.text;
        named.set(element.name.text, importedName);
      }
    }
  }

  return { named, namespaces };
}

function decoratorsOf(node: ts.Node): readonly ts.Decorator[] {
  return ts.canHaveDecorators(node) ? (ts.getDecorators(node) ?? []) : [];
}

function getDecoratorName(
  decorator: ts.Decorator,
  imported: ReturnType<typeof getNestDecoratorImports>,
): string | null {
  const expression = ts.isCallExpression(decorator.expression)
    ? decorator.expression.expression
    : decorator.expression;

  if (ts.isIdentifier(expression)) {
    return imported.named.get(expression.text) ?? null;
  }
  if (
    ts.isPropertyAccessExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    imported.namespaces.has(expression.expression.text)
  ) {
    return expression.name.text;
  }
  return null;
}

function literalDecoratorPath(decorator: ts.Decorator): string | null {
  if (!ts.isCallExpression(decorator.expression)) {
    return "";
  }
  const argument = decorator.expression.arguments[0];
  if (!argument) {
    return "";
  }
  if (ts.isStringLiteralLike(argument)) {
    return argument.text;
  }
  if (ts.isObjectLiteralExpression(argument)) {
    if (argument.properties.length !== 1) {
      return null;
    }
    const pathProperty = argument.properties.find(
      (property) =>
        ts.isPropertyAssignment(property) &&
        ts.isIdentifier(property.name) &&
        property.name.text === "path",
    );
    if (
      pathProperty &&
      ts.isPropertyAssignment(pathProperty) &&
      ts.isStringLiteralLike(pathProperty.initializer)
    ) {
      return pathProperty.initializer.text;
    }
  }
  return null;
}

function getPropertyName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) {
    return name.text;
  }
  return null;
}

function joinRoutePaths(controllerPath: string, methodPath: string): string {
  const combined = [controllerPath, methodPath]
    .map((segment) => segment.replace(/^\/+|\/+$/g, ""))
    .filter(Boolean)
    .join("/");
  return combined ? `/${combined}` : "/";
}

function deduplicateRoutes(routes: readonly DetectedRoute[]): DetectedRoute[] {
  const unique = new Map<string, DetectedRoute>();
  for (const route of routes) {
    unique.set(
      JSON.stringify([
        route.filePath,
        route.method,
        route.path,
        route.handlerName,
      ]),
      route,
    );
  }
  return [...unique.values()].sort(
    (left, right) =>
      left.path.localeCompare(right.path) ||
      left.method.localeCompare(right.method) ||
      (left.handlerName ?? "").localeCompare(right.handlerName ?? ""),
  );
}
