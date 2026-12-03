import type { DependencyEdge, RepositoryParseResult } from "@/lib/parser/types";

export const DEFAULT_GRAPH_WALK_DEPTH = 2;
export const LONG_FILE_LINE_THRESHOLD = 500;

export type GraphWalkDirection = "dependencies" | "dependents";

export interface GraphWalkItem {
  path: string;
  depth: number;
}

export interface RepositoryInsightFile {
  path: string;
  count: number;
}

export interface RepositoryInsights {
  filesNothingImports: RepositoryInsightFile[];
  importCycles: string[][];
  unusualImportCounts: RepositoryInsightFile[];
  longFiles: RepositoryInsightFile[];
}

interface DirectedGraph {
  paths: string[];
  outgoing: Map<string, Set<string>>;
  incoming: Map<string, Set<string>>;
}

export function walkDependencyGraph(
  edges: readonly DependencyEdge[],
  startPath: string,
  direction: GraphWalkDirection,
  maxDepth = DEFAULT_GRAPH_WALK_DEPTH,
): GraphWalkItem[] {
  if (!Number.isInteger(maxDepth) || maxDepth < 0) {
    throw new RangeError("maxDepth must be a non-negative integer.");
  }
  if (maxDepth === 0) {
    return [];
  }

  const adjacency = new Map<string, Set<string>>();
  for (const edge of edges) {
    const from = direction === "dependencies" ? edge.sourceFile : edge.targetFile;
    const to = direction === "dependencies" ? edge.targetFile : edge.sourceFile;
    const neighbors = adjacency.get(from) ?? new Set<string>();
    neighbors.add(to);
    adjacency.set(from, neighbors);
    if (!adjacency.has(to)) {
      adjacency.set(to, new Set());
    }
  }

  const queue: Array<{ path: string; depth: number }> = [
    { path: startPath, depth: 0 },
  ];
  const visited = new Set([startPath]);
  const items: GraphWalkItem[] = [];

  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const current = queue[cursor];
    if (current.depth === maxDepth) {
      continue;
    }
    const neighbors = [...(adjacency.get(current.path) ?? [])].sort();
    for (const path of neighbors) {
      if (visited.has(path)) {
        continue;
      }
      visited.add(path);
      const depth = current.depth + 1;
      items.push({ path, depth });
      queue.push({ path, depth });
    }
  }

  return items;
}

export function buildRepositoryInsights(
  result: RepositoryParseResult,
): RepositoryInsights {
  const graph = createDirectedGraph(
    result.files.map((file) => file.path),
    result.edges,
  );
  const incomingCounts = new Map(
    graph.paths.map((path) => [path, graph.incoming.get(path)?.size ?? 0]),
  );
  const outgoingCounts = new Map(
    graph.paths.map((path) => [path, graph.outgoing.get(path)?.size ?? 0]),
  );
  const frameworkEntryPoints = new Set(
    (result.fileRoles ?? [])
      .filter((role) => role.role !== "Source files")
      .map((role) => role.filePath),
  );

  return {
    filesNothingImports: result.files
      .filter(
        (file) =>
          incomingCounts.get(file.path) === 0 &&
          !frameworkEntryPoints.has(file.path) &&
          !isConventionEntryPoint(file.path),
      )
      .map((file) => ({
        path: file.path,
        count: outgoingCounts.get(file.path) ?? 0,
      }))
      .sort(
        (left, right) =>
          right.count - left.count || left.path.localeCompare(right.path),
      ),
    importCycles: findCycles(graph),
    unusualImportCounts: findUnusualImportCounts(incomingCounts),
    longFiles: result.files
      .filter(
        (file) =>
          file.lineCount !== null &&
          file.lineCount > LONG_FILE_LINE_THRESHOLD,
      )
      .map((file) => ({ path: file.path, count: file.lineCount ?? 0 }))
      .sort(
        (left, right) =>
          right.count - left.count || left.path.localeCompare(right.path),
      ),
  };
}

export function isConventionEntryPoint(path: string): boolean {
  const normalizedPath = path.replaceAll("\\", "/").toLowerCase();
  const segments = normalizedPath.split("/");
  const fileName = segments.at(-1) ?? "";
  const stem = fileName.replace(/\.[^.]+$/, "");
  const conventionStems = new Set([
    "page",
    "route",
    "layout",
    "middleware",
    "proxy",
    "instrumentation",
  ]);

  return (
    conventionStems.has(stem) ||
    segments.some((segment) =>
      ["pages", "routes", "config"].includes(segment),
    ) ||
    /(^|[.-])config([.-]|$)/.test(fileName) ||
    /^(tsconfig|jsconfig)(\.|$)/.test(fileName) ||
    fileName.startsWith(".eslintrc") ||
    fileName.startsWith(".prettierrc") ||
    [
      "package.json",
      "package-lock.json",
      "pnpm-lock.yaml",
      "yarn.lock",
      "bun.lockb",
    ].includes(fileName)
  );
}

function createDirectedGraph(
  filePaths: readonly string[],
  edges: readonly DependencyEdge[],
): DirectedGraph {
  const paths = [...new Set(filePaths)].sort();
  const pathSet = new Set(paths);
  const outgoing = new Map(paths.map((path) => [path, new Set<string>()]));
  const incoming = new Map(paths.map((path) => [path, new Set<string>()]));

  for (const edge of edges) {
    if (!pathSet.has(edge.sourceFile) || !pathSet.has(edge.targetFile)) {
      continue;
    }
    outgoing.get(edge.sourceFile)?.add(edge.targetFile);
    incoming.get(edge.targetFile)?.add(edge.sourceFile);
  }

  return { paths, outgoing, incoming };
}

function findCycles(graph: DirectedGraph): string[][] {
  const visited = new Set<string>();
  const finishOrder: string[] = [];

  for (const root of graph.paths) {
    if (visited.has(root)) {
      continue;
    }
    visited.add(root);
    const stack: Array<{ path: string; neighbors: string[]; next: number }> = [
      {
        path: root,
        neighbors: [...(graph.outgoing.get(root) ?? [])].sort(),
        next: 0,
      },
    ];

    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      if (frame.next >= frame.neighbors.length) {
        finishOrder.push(frame.path);
        stack.pop();
        continue;
      }

      const neighbor = frame.neighbors[frame.next];
      frame.next += 1;
      if (visited.has(neighbor)) {
        continue;
      }
      visited.add(neighbor);
      stack.push({
        path: neighbor,
        neighbors: [...(graph.outgoing.get(neighbor) ?? [])].sort(),
        next: 0,
      });
    }
  }

  const assigned = new Set<string>();
  const cycles: string[][] = [];
  for (let index = finishOrder.length - 1; index >= 0; index -= 1) {
    const root = finishOrder[index];
    if (assigned.has(root)) {
      continue;
    }
    const component: string[] = [];
    const stack = [root];
    assigned.add(root);

    while (stack.length > 0) {
      const path = stack.pop();
      if (path === undefined) {
        continue;
      }
      component.push(path);
      const neighbors = [...(graph.incoming.get(path) ?? [])].sort().reverse();
      for (const neighbor of neighbors) {
        if (!assigned.has(neighbor)) {
          assigned.add(neighbor);
          stack.push(neighbor);
        }
      }
    }

    const cycle = findCycleInComponent(component, graph.outgoing);
    if (cycle) {
      cycles.push(cycle);
    }
  }

  return cycles.sort(
    (left, right) => left[0].localeCompare(right[0]) || left.length - right.length,
  );
}

function findCycleInComponent(
  component: readonly string[],
  outgoing: ReadonlyMap<string, ReadonlySet<string>>,
): string[] | null {
  const members = new Set(component);
  const start = [...component].sort()[0];
  if (outgoing.get(start)?.has(start)) {
    return [start];
  }

  for (const firstStep of [...(outgoing.get(start) ?? [])]
    .filter((path) => members.has(path))
    .sort()) {
    const previous = new Map<string, string | null>([[firstStep, null]]);
    const queue = [firstStep];
    let cursor = 0;

    while (cursor < queue.length && !previous.has(start)) {
      const path = queue[cursor];
      cursor += 1;
      const neighbors = [...(outgoing.get(path) ?? [])]
        .filter((neighbor) => members.has(neighbor))
        .sort();
      for (const neighbor of neighbors) {
        if (previous.has(neighbor)) {
          continue;
        }
        previous.set(neighbor, path);
        queue.push(neighbor);
      }
    }

    if (!previous.has(start)) {
      continue;
    }
    const returnPath: string[] = [];
    let current: string | null = start;
    while (current !== null) {
      returnPath.push(current);
      current = previous.get(current) ?? null;
    }
    return [start, ...returnPath.reverse().slice(0, -1)];
  }

  return null;
}

function findUnusualImportCounts(
  incomingCounts: ReadonlyMap<string, number>,
): RepositoryInsightFile[] {
  const sortedCounts = [...incomingCounts.values()].sort(
    (left, right) => left - right,
  );
  if (sortedCounts.length === 0) {
    return [];
  }

  const lowerQuartile = quantile(sortedCounts, 0.25);
  const upperQuartile = quantile(sortedCounts, 0.75);
  const minimumUnusualCount = Math.max(
    10,
    Math.ceil(upperQuartile + 1.5 * (upperQuartile - lowerQuartile)),
  );

  return [...incomingCounts]
    .filter(
      ([, count]) => count >= minimumUnusualCount && count > upperQuartile,
    )
    .map(([path, count]) => ({ path, count }))
    .sort(
      (left, right) =>
        right.count - left.count || left.path.localeCompare(right.path),
    );
}

function quantile(sortedValues: readonly number[], proportion: number): number {
  const position = (sortedValues.length - 1) * proportion;
  const lowerIndex = Math.floor(position);
  const upperIndex = Math.ceil(position);
  const lowerValue = sortedValues[lowerIndex] ?? 0;
  const upperValue = sortedValues[upperIndex] ?? lowerValue;
  return lowerValue + (upperValue - lowerValue) * (position - lowerIndex);
}
