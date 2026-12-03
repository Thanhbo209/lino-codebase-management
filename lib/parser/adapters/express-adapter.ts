import path from "node:path";
import type { RepositoryAdapter } from "../adapter";

const DIRECTORY_ROLES: Readonly<Record<string, string>> = {
  route: "Routes",
  routes: "Routes",
  router: "Routes",
  routers: "Routes",
  controller: "Controllers",
  controllers: "Controllers",
  middleware: "Middleware",
  middlewares: "Middleware",
  model: "Models",
  models: "Models",
  service: "Services",
  services: "Services",
};

export const expressAdapter: RepositoryAdapter & {
  matches: (
    manifest: Record<string, unknown>,
    entries: ReadonlySet<string>,
  ) => boolean;
} = {
  name: "Express",
  matches(manifest) {
    return hasDependency(manifest, "express");
  },
  getSourceRoots: (repositoryRoot) => [repositoryRoot],
  getFileRoles(filePath) {
    const normalizedDir = path.posix
      .dirname(filePath.replaceAll("\\", "/"))
      .toLowerCase();
    if (normalizedDir === ".") {
      return ["Source files"];
    }

    const segments = normalizedDir.split("/");
    for (let index = segments.length - 1; index >= 0; index -= 1) {
      const role = DIRECTORY_ROLES[segments[index]];
      if (role) {
        return [role];
      }
    }

    return ["Source files"];
  },
  getRoutes: () => [],
};

function hasDependency(
  manifest: Record<string, unknown>,
  name: string,
): boolean {
  return [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ].some((section) => {
    const dependencies = manifest[section];
    return (
      typeof dependencies === "object" &&
      dependencies !== null &&
      !Array.isArray(dependencies) &&
      name in dependencies
    );
  });
}
