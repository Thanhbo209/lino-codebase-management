import type { SourceFile } from "typescript";
import type { DetectedRoute } from "./types";

export interface RepositoryAdapter {
  readonly name: string;
  getSourceRoots(repositoryRoot: string): readonly string[];
  getFileRoles?(
    filePath: string,
    sourceFile: SourceFile | null,
  ): readonly string[];
  getRoutes?(
    filePath: string,
    sourceFile: SourceFile | null,
  ): readonly DetectedRoute[];
}

export const fallbackAdapter: RepositoryAdapter = {
  name: "fallback",
  getSourceRoots: (repositoryRoot) => [repositoryRoot],
  getFileRoles: () => ["Source files"],
  getRoutes: () => [],
};
