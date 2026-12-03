import path from "node:path";
import ts from "typescript";
import type { RepositoryAdapter } from "../adapter";

export const reactAdapter: RepositoryAdapter & {
  matches: (
    manifest: Record<string, unknown>,
    entries: ReadonlySet<string>,
  ) => boolean;
} = {
  name: "React",
  matches(manifest) {
    return hasDependency(manifest, "react");
  },
  getSourceRoots: (repositoryRoot) => [repositoryRoot],
  getFileRoles(filePath, sourceFile) {
    const normalizedPath = filePath.replaceAll("\\", "/").toLowerCase();
    const fileName = path.posix.basename(normalizedPath);

    if (
      /^use[-A-Z]/.test(path.posix.basename(filePath)) ||
      normalizedPath.split("/").includes("hooks")
    ) {
      return ["Hooks"];
    }
    if (normalizedPath.split("/").includes("contexts") || /context/.test(fileName)) {
      return ["Contexts"];
    }
    if (normalizedPath.split("/").includes("providers") || /provider/.test(fileName)) {
      return ["Providers"];
    }
    if (
      /\.(?:jsx|tsx)$/i.test(filePath) ||
      (sourceFile !== null && containsJsx(sourceFile))
    ) {
      return ["Components"];
    }
    return ["Source files"];
  },
  getRoutes: () => [],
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

function containsJsx(sourceFile: ts.SourceFile): boolean {
  let found = false;
  function visit(node: ts.Node): void {
    if (
      ts.isJsxElement(node) ||
      ts.isJsxSelfClosingElement(node) ||
      ts.isJsxFragment(node)
    ) {
      found = true;
      return;
    }
    if (!found) {
      ts.forEachChild(node, visit);
    }
  }
  visit(sourceFile);
  return found;
}
