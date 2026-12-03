import { getFrameworkLabel } from "../parser/role-taxonomy";
import type {
  DetectedRoute,
  ParsedFile,
  RepositoryParseResult,
} from "@/lib/parser/types";

export interface DependedOnFile {
  path: string;
  dependentCount: number;
}

export interface FileRelationships {
  dependencies: string[];
  dependents: string[];
}

export interface UnimportedFile {
  path: string;
  dependencyCount: number;
}

export interface RepositoryDetailModel {
  framework: string;
  filesFound: number;
  filesSkipped: number;
  importsSeen: number;
  unresolvedImports: number;
  routesDetected: number;
  routeNote: string;
  routes: DetectedRoute[];
  unidentifiedByConvention: number;
  mostDependedOn: DependedOnFile[];
  unimportedFiles: UnimportedFile[];
  fileRelationships: Map<string, FileRelationships>;
}

export function buildRepositoryDetailModel(
  result: RepositoryParseResult,
): RepositoryDetailModel {
  const specificallyClassifiedFiles = new Set(
    (result.fileRoles ?? [])
      .filter((role) => role.role !== "Source files")
      .map((role) => role.filePath),
  );
  const dependencies = new Map<string, Set<string>>();
  const dependents = new Map<string, Set<string>>();

  for (const file of result.files) {
    dependencies.set(file.path, new Set());
    dependents.set(file.path, new Set());
  }

  for (const edge of result.edges) {
    dependencies.get(edge.sourceFile)?.add(edge.targetFile);
    dependents.get(edge.targetFile)?.add(edge.sourceFile);
  }

  const fileRelationships = new Map(
    result.files.map((file) => [
      file.path,
      {
        dependencies: [...(dependencies.get(file.path) ?? [])].sort(),
        dependents: [...(dependents.get(file.path) ?? [])].sort(),
      },
    ]),
  );
  const mostDependedOn = result.files
    .map((file) => ({
      path: file.path,
      dependentCount: dependents.get(file.path)?.size ?? 0,
    }))
    .filter((file) => file.dependentCount > 0)
    .sort(
      (left, right) =>
        right.dependentCount - left.dependentCount ||
        left.path.localeCompare(right.path),
    );
  const unimportedFiles = result.files
    .filter((file) => (dependents.get(file.path)?.size ?? 0) === 0)
    .map((file) => ({
      path: file.path,
      dependencyCount: dependencies.get(file.path)?.size ?? 0,
    }))
    .sort(
      (left, right) =>
        right.dependencyCount - left.dependencyCount ||
        left.path.localeCompare(right.path),
    );

  return {
    framework: getFrameworkLabel(result.adapter),
    filesFound: result.summary.filesFound,
    filesSkipped: result.summary.filesSkipped,
    importsSeen: result.summary.importsSeen,
    unresolvedImports: result.coverage.unresolved,
    routesDetected: result.routes?.length ?? 0,
    routeNote:
      result.routes?.length > 0
        ? "Exact paths and methods extracted"
        : "No exact routes identified",
    routes: result.routes ?? [],
    unidentifiedByConvention: result.files.filter(
      (file) => !specificallyClassifiedFiles.has(file.path),
    ).length,
    mostDependedOn,
    unimportedFiles,
    fileRelationships,
  };
}

export function countFileTypes(
  files: readonly ParsedFile[],
): Array<{ type: string; count: number }> {
  const counts = new Map<string, number>();
  for (const file of files) {
    const type = file.extension || "(no extension)";
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  return [...counts]
    .map(([type, count]) => ({ type, count }))
    .sort((left, right) => left.type.localeCompare(right.type));
}
