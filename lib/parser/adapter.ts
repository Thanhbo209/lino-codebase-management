export interface RepositoryAdapter {
  readonly name: string;
  getSourceRoots(repositoryRoot: string): readonly string[];
}

export const fallbackAdapter: RepositoryAdapter = {
  name: "fallback",
  getSourceRoots: (repositoryRoot) => [repositoryRoot],
};
