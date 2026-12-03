import assert from "node:assert/strict";
import { test } from "node:test";
import canvasModel from "../../.canvas-build/lib/canvas/repository-canvas-model.js";
import canvasGeometry from "../../.canvas-build/lib/canvas/repository-canvas-geometry.js";
import repositoryDetails from "../../.canvas-build/lib/canvas/repository-detail-model.js";
import graphAnalysis from "../../.canvas-build/lib/canvas/repository-graph-analysis.js";

const { buildRepositoryCanvasModel, foldRepositoryFiles } = canvasModel;
const { createConnectionColors } = canvasGeometry;
const { buildRepositoryDetailModel, countFileTypes } = repositoryDetails;
const {
  buildRepositoryInsights,
  isConventionEntryPoint,
  walkDependencyGraph,
} = graphAnalysis;

const files = Array.from({ length: 15 * 8 }, (_, index) =>
  parsedFile(
    `src/folder-${Math.floor(index / 8)}/file-${index % 8}.ts`,
  ),
);
const edges = files.map((file, index) => {
  const folderStart = Math.floor(index / 8) * 8;
  const nextIndex = folderStart + ((index - folderStart + 1) % 8);
  return dependency(file.path, files[nextIndex].path);
});
const result = {
  formatVersion: 2,
  rootPath: "/fixture",
  adapter: "fallback",
  summary: {
    filesFound: files.length,
    filesParsed: files.length,
    filesSkipped: 0,
    distinctFolders: 15,
    importsSeen: edges.length,
    edgeCount: edges.length,
    reExportsFound: 0,
    reExportsResolved: 0,
    reExportsExcluded: 0,
    reExportsUnresolved: 0,
  },
  coverage: {
    resolvedInternal: edges.length,
    external: 0,
    excluded: 0,
    unresolved: 0,
  },
  files,
  edges,
  fileRoles: files.map((file) => ({
    filePath: file.path,
    role: "Source files",
  })),
  routes: [],
  imports: [],
  skips: [],
  excludedDirectories: [],
  traversalFailures: [],
  configurationIssues: [],
};

test("folds repository files into readable multi-file folder nodes", () => {
  const folded = foldRepositoryFiles(result.files);
  const fileToFolder = new Map(
    folded.nodes.flatMap((node) =>
      node.files.map((file) => [file.path, node.path]),
    ),
  );

  assert.ok(folded.nodes.length < 24);
  assert.equal(folded.threshold, 2);
  assert.equal(folded.nodes.length, 15);
  assert.ok(folded.nodes.every((node) => node.files.length > 1));
  assert.ok(result.summary.filesFound / folded.nodes.length >= 8);
  assert.ok(result.summary.filesFound / folded.nodes.length <= 18);
  assert.equal(
    folded.nodes.reduce((total, node) => total + node.files.length, 0),
    result.summary.filesFound,
  );
  assert.ok(
    result.edges.every(
      (edge) =>
        fileToFolder.has(edge.sourceFile) &&
        fileToFolder.has(edge.targetFile),
    ),
  );
});

test("produces unique labels and keeps all folded and expanded edge endpoints visible", () => {
  const initial = buildRepositoryCanvasModel(result, new Set(), "H3");
  const openCandidate = initial.nodes.find((node) => node.files.length > 6);
  assert.ok(openCandidate);

  const expanded = buildRepositoryCanvasModel(
    result,
    new Set([openCandidate.path]),
    "H3",
  );
  const visibleIds = new Set(expanded.visuals.map((visual) => visual.id));

  assert.equal(
    new Set(initial.nodes.map((node) => node.label)).size,
    initial.nodes.length,
  );
  assert.ok(
    initial.connections.every(
      (edge) =>
        folderNodeExists(initial.nodes, edge.sourceId) &&
        folderNodeExists(initial.nodes, edge.targetId),
    ),
  );
  assert.ok(
    expanded.connections.every(
      (edge) => visibleIds.has(edge.sourceId) && visibleIds.has(edge.targetId),
    ),
  );
  assert.ok(openCandidate.files.length > 6);
  const expandedNode = expanded.nodes.find(
    (node) => node.path === openCandidate.path,
  );
  assert.ok(expandedNode?.expanded);
  assert.equal(expandedNode.fileRows.length, openCandidate.files.length);
  assert.ok(expandedNode.height < 68 + openCandidate.files.length * 34);

  const scrolled = buildRepositoryCanvasModel(
    result,
    new Set([openCandidate.path]),
    "H3",
    new Map([[openCandidate.path, 34]]),
  );
  const scrolledNode = scrolled.nodes.find(
    (node) => node.path === openCandidate.path,
  );
  assert.ok(scrolledNode);
  assert.equal(scrolledNode.fileRows.length, openCandidate.files.length);
  assert.equal(scrolledNode.height, expandedNode.height);

  const scrolledFileIds = new Set(
    scrolled.visuals
      .filter((visual) => visual.id.startsWith("file:"))
      .map((visual) => visual.id),
  );
  const scrolledVisualIds = new Set(
    scrolled.visuals.map((visual) => visual.id),
  );
  assert.equal(scrolledFileIds.size, 6);
  assert.ok(scrolledFileIds.has(scrolledNode.fileRows[1].id));
  assert.ok(!scrolledFileIds.has(scrolledNode.fileRows[0].id));
  assert.ok(
    scrolled.connections.every(
      (edge) =>
        scrolledVisualIds.has(edge.sourceId) &&
        scrolledVisualIds.has(edge.targetId),
    ),
  );
});

test("keeps connections for partly visible rows while scrolling a folder", () => {
  const files = Array.from({ length: 8 }, (_, index) =>
    parsedFile(`src/feature/file-${index}.ts`),
  );
  const edges = files.slice(0, -1).map((file, index) =>
    dependency(file.path, files[index + 1].path),
  );
  const fixture = { ...result, files, edges };
  const scrolled = buildRepositoryCanvasModel(
    fixture,
    new Set(["src/feature"]),
    "Fixture",
    new Map([["src/feature", 17]]),
  );
  const node = scrolled.nodes.find(
    (candidate) => candidate.path === "src/feature",
  );
  assert.ok(node);

  const bodyTop = node.y + 68;
  const bodyBottom = node.y + node.height;
  const visibleRows = node.fileRows.filter(
    (row) => row.y < bodyBottom && row.y + row.height > bodyTop,
  );
  const visibleIds = new Set(scrolled.visuals.map((visual) => visual.id));

  assert.equal(visibleRows.length, 7);
  assert.ok(visibleRows.every((row) => visibleIds.has(row.id)));
  assert.ok(
    scrolled.connections.some(
      (connection) =>
        connection.sourceId === node.fileRows[0].id ||
        connection.targetId === node.fileRows[0].id,
    ),
  );
});

test("uses deterministic folding and canvas layout for the same parser output", () => {
  const first = buildRepositoryCanvasModel(result, new Set(), "H3");
  const second = buildRepositoryCanvasModel(result, new Set(), "H3");
  assert.deepEqual(first, second);
  assert.ok(first.nodes.every((node) => node.x >= 64 && node.y >= 64));
  assert.ok(
    new Set(first.nodes.map((node) => node.x)).size > first.nodes.length / 2,
  );
  assert.ok(
    new Set(first.nodes.map((node) => node.y)).size > first.nodes.length / 2,
  );

  const colors = createConnectionColors(first.connections);
  assert.equal(colors.size, first.connections.length);
  assert.ok(new Set(colors.values()).size <= 5);
  const colorBySource = new Map();
  for (const connection of first.connections) {
    const sourceColor = colorBySource.get(connection.sourceId);
    if (sourceColor) {
      assert.equal(colors.get(connection.id), sourceColor);
    } else {
      colorBySource.set(connection.sourceId, colors.get(connection.id));
    }
  }
  assert.deepEqual(
    [...colors],
    [...createConnectionColors(first.connections)],
  );
  const groupedColors = createConnectionColors([
    {
      id: "source-one-a",
      sourceId: "source-1",
      targetId: "target-a",
      edgeCount: 1,
      fileEdges: [],
    },
    {
      id: "source-one-b",
      sourceId: "source-1",
      targetId: "target-b",
      edgeCount: 1,
      fileEdges: [],
    },
    {
      id: "source-two",
      sourceId: "source-2",
      targetId: "target-a",
      edgeCount: 1,
      fileEdges: [],
    },
  ]);
  assert.equal(groupedColors.get("source-one-a"), groupedColors.get("source-one-b"));
  assert.notEqual(groupedColors.get("source-one-a"), groupedColors.get("source-two"));

  const movedPath = first.nodes[0].path;
  const movedPosition = { x: 1800, y: 1200 };
  const repositioned = buildRepositoryCanvasModel(
    result,
    new Set(),
    "H3",
    new Map(),
    new Map([[movedPath, movedPosition]]),
  );
  const movedNode = repositioned.nodes.find((node) => node.path === movedPath);
  assert.equal(movedNode?.x, movedPosition.x);
  assert.equal(movedNode?.y, movedPosition.y);
  assert.ok(repositioned.width >= movedPosition.x + (movedNode?.width ?? 0));
  assert.ok(repositioned.height >= movedPosition.y + (movedNode?.height ?? 0));

  const allExpanded = buildRepositoryCanvasModel(
    result,
    new Set(first.nodes.map((node) => node.path)),
    "H3",
  );
  for (let left = 0; left < allExpanded.nodes.length; left += 1) {
    for (let right = left + 1; right < allExpanded.nodes.length; right += 1) {
      const firstNode = allExpanded.nodes[left];
      const secondNode = allExpanded.nodes[right];
      const overlaps =
        firstNode.x < secondNode.x + secondNode.width &&
        firstNode.x + firstNode.width > secondNode.x &&
        firstNode.y < secondNode.y + secondNode.height &&
        firstNode.y + firstNode.height > secondNode.y;
      assert.equal(overlaps, false);
    }
  }
});

test("builds local repository details with exact dependency and dependent lists", () => {
  const details = buildRepositoryDetailModel(result);
  const fileTypes = countFileTypes(result.files);
  assert.equal(details.filesFound, result.summary.filesFound);
  assert.equal(details.importsSeen, result.summary.importsSeen);
  assert.equal(details.framework, "Generic");
  assert.equal(details.routesDetected, 0);
  assert.equal(
    details.filesSkipped,
    result.summary.filesSkipped,
  );
  assert.equal(
    details.unresolvedImports,
    result.coverage.unresolved,
  );
  assert.equal(
    details.unidentifiedByConvention,
    result.summary.filesFound,
  );
  assert.equal(
    fileTypes.reduce((total, fileType) => total + fileType.count, 0),
    result.files.length,
  );
  assert.deepEqual(
    fileTypes,
    [...new Set(result.files.map((file) => file.extension || "(no extension)"))]
      .sort((left, right) => left.localeCompare(right))
      .map((type) => ({
        type,
        count: result.files.filter(
          (file) => (file.extension || "(no extension)") === type,
        ).length,
      })),
  );

  const sampleEdge = result.edges[0];
  const sampleFile = details.fileRelationships.get(sampleEdge.sourceFile);
  assert.ok(sampleFile);
  assert.deepEqual(
    sampleFile.dependencies,
    [
      ...new Set(
        result.edges
          .filter((edge) => edge.sourceFile === sampleEdge.sourceFile)
          .map((edge) => edge.targetFile),
      ),
    ].sort(),
  );
  assert.deepEqual(
    sampleFile.dependents,
    [
      ...new Set(
        result.edges
          .filter((edge) => edge.targetFile === sampleEdge.sourceFile)
          .map((edge) => edge.sourceFile),
      ),
    ].sort(),
  );
  assert.equal(
    details.unimportedFiles.length,
    result.files.filter(
      (file) => !result.edges.some((edge) => edge.targetFile === file.path),
    ).length,
  );
  assert.ok(
    details.unimportedFiles.every(
      (file, index, list) =>
        index === 0 ||
        list[index - 1].dependencyCount >= file.dependencyCount,
    ),
  );
  assert.ok(
    details.unimportedFiles.every(
      (file) =>
        file.dependencyCount ===
        details.fileRelationships.get(file.path)?.dependencies.length,
    ),
  );
  assert.ok(
    details.mostDependedOn.every(
      (file, index, list) =>
        index === 0 ||
        list[index - 1].dependentCount >= file.dependentCount,
    ),
  );
  assert.equal(
    details.mostDependedOn.length,
    result.files.filter((file) =>
      result.edges.some((edge) => edge.targetFile === file.path),
    ).length,
  );

  const withDuplicateEdge = structuredClone(result);
  withDuplicateEdge.edges.push({ ...withDuplicateEdge.edges[0] });
  const deduplicatedDetails = buildRepositoryDetailModel(withDuplicateEdge);
  assert.deepEqual(
    deduplicatedDetails.fileRelationships,
    details.fileRelationships,
  );
});

test("walks dependencies and dependents to the requested depth", () => {
  const edges = [
    dependency("a.ts", "b.ts"),
    dependency("a.ts", "d.ts"),
    dependency("b.ts", "c.ts"),
    dependency("d.ts", "c.ts"),
    dependency("c.ts", "e.ts"),
    dependency("e.ts", "a.ts"),
    dependency("a.ts", "b.ts"),
  ];

  assert.deepEqual(walkDependencyGraph(edges, "a.ts", "dependencies"), [
    { path: "b.ts", depth: 1 },
    { path: "d.ts", depth: 1 },
    { path: "c.ts", depth: 2 },
  ]);
  assert.deepEqual(walkDependencyGraph(edges, "c.ts", "dependents"), [
    { path: "b.ts", depth: 1 },
    { path: "d.ts", depth: 1 },
    { path: "a.ts", depth: 2 },
  ]);
  assert.deepEqual(
    walkDependencyGraph(edges, "a.ts", "dependencies", 1),
    [
      { path: "b.ts", depth: 1 },
      { path: "d.ts", depth: 1 },
    ],
  );
  assert.throws(
    () => walkDependencyGraph(edges, "a.ts", "dependencies", -1),
    RangeError,
  );
});

test("finds import cycles in the repository graph", () => {
  const insights = buildRepositoryInsights(result);
  assert.ok(insights.importCycles.length > 0);

  for (const cycle of insights.importCycles) {
    assert.ok(
      cycle.every((source, index) => {
        const target = cycle[(index + 1) % cycle.length];
        return result.edges.some(
          (edge) => edge.sourceFile === source && edge.targetFile === target,
        );
      }),
    );
  }
});

test("insights exclude conventional entry points and report facts from edges", () => {
  const files = [
    parsedFile("src/read-start.ts"),
    parsedFile("app/page.tsx"),
    parsedFile("src/middleware.ts"),
    parsedFile("vite.config.ts"),
    parsedFile("src/long-file.ts", 501),
    parsedFile("src/cycle-a.ts"),
    parsedFile("src/cycle-b.ts"),
    parsedFile("src/hub.ts"),
    ...Array.from({ length: 12 }, (_, index) =>
      parsedFile(`src/caller-${index}.ts`),
    ),
  ];
  const edges = [
    dependency("src/cycle-a.ts", "src/cycle-b.ts"),
    dependency("src/cycle-b.ts", "src/cycle-a.ts"),
    ...Array.from({ length: 12 }, (_, index) =>
      dependency(`src/caller-${index}.ts`, "src/hub.ts"),
    ),
  ];
  const fixture = { ...result, files, edges };
  const insights = buildRepositoryInsights(fixture);

  const readingStartPaths = insights.filesNothingImports.map(
    (file) => file.path,
  );
  assert.ok(readingStartPaths.includes("src/read-start.ts"));
  assert.ok(readingStartPaths.includes("src/long-file.ts"));
  assert.ok(
    readingStartPaths.every(
      (path) =>
        !["app/page.tsx", "src/middleware.ts", "vite.config.ts"].includes(path),
    ),
  );
  assert.deepEqual(insights.importCycles, [
    ["src/cycle-a.ts", "src/cycle-b.ts"],
  ]);
  assert.deepEqual(insights.unusualImportCounts, [
    { path: "src/hub.ts", count: 12 },
  ]);
  assert.deepEqual(insights.longFiles, [
    { path: "src/long-file.ts", count: 501 },
  ]);
  assert.equal(isConventionEntryPoint("app/(shop)/page.tsx"), true);
  assert.equal(isConventionEntryPoint("src/pages/profile.tsx"), true);
  assert.equal(isConventionEntryPoint("src/settings.config.ts"), true);
  assert.equal(isConventionEntryPoint("src/read-start.ts"), false);
});

test("insights exclude files recognized as framework roles", () => {
  const controller = parsedFile("src/cats.controller.ts");
  const fixture = {
    ...result,
    files: [controller],
    edges: [],
    fileRoles: [{ filePath: controller.path, role: "Controllers" }],
  };

  assert.deepEqual(buildRepositoryInsights(fixture).filesNothingImports, []);
});

test("cycle detection handles a deep graph without recursion", () => {
  const files = Array.from({ length: 12_000 }, (_, index) =>
    parsedFile(`src/file-${index}.ts`),
  );
  const edges = files.slice(0, -1).map((file, index) =>
    dependency(file.path, files[index + 1].path),
  );
  edges.push(dependency(files.at(-1).path, files[0].path));

  const insights = buildRepositoryInsights({ ...result, files, edges });
  assert.equal(insights.importCycles.length, 1);
  assert.equal(insights.importCycles[0].length, files.length);
});

function folderNodeExists(nodes, visualId) {
  return nodes.some((node) => node.id === visualId);
}

function dependency(sourceFile, targetFile) {
  return { sourceFile, targetFile, kind: "import", specifiers: [] };
}

function parsedFile(path, lineCount = 20) {
  const extension = path.match(/\.[^.]+$/)?.[0] ?? "";
  const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".";
  return {
    path,
    folder,
    extension,
    lineCount,
    sha256: null,
    moduleKind: "module",
    parseStatus: "parsed",
    fanIn: 0,
    fanOut: 0,
  };
}
