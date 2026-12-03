import type {
  DependencyEdge,
  ParsedFile,
  RepositoryParseResult,
} from "@/lib/parser/types";

export const MAX_FOLDER_NODES = 24;
export const MIN_FOLD_THRESHOLD = 2;
export const MAX_VISIBLE_FILES = 6;

const POSITION_JITTER = 64;
const EDGE_GUTTER = 64;
const NODE_TOP = POSITION_JITTER + EDGE_GUTTER;
const NODE_LEFT = POSITION_JITTER + EDGE_GUTTER;
const NODE_SLOT_WIDTH = 340;
const PANEL_HEADER_HEIGHT = 68;
const FILE_ROW_HEIGHT = 34;
const PANEL_PADDING = 10;
const NODE_CELL_WIDTH = NODE_SLOT_WIDTH + 140;
const NODE_CELL_HEIGHT =
  PANEL_HEADER_HEIGHT + MAX_VISIBLE_FILES * FILE_ROW_HEIGHT + 140;

export interface CanvasNodePosition {
  x: number;
  y: number;
}

export interface CanvasFileRow {
  id: string;
  file: ParsedFile;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CanvasFolderNode {
  id: string;
  path: string;
  label: string;
  files: ParsedFile[];
  fileRows: CanvasFileRow[];
  fanIn: number;
  fanOut: number;
  x: number;
  y: number;
  width: number;
  height: number;
  expanded: boolean;
}

export interface CanvasVisual {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CanvasConnection {
  id: string;
  sourceId: string;
  targetId: string;
  edgeCount: number;
  fileEdges: DependencyEdge[];
}

export interface RepositoryCanvasModel {
  nodes: CanvasFolderNode[];
  visuals: CanvasVisual[];
  connections: CanvasConnection[];
  width: number;
  height: number;
  foldThreshold: number;
}

export function foldRepositoryFiles(
  files: readonly ParsedFile[],
  maxNodeCount = MAX_FOLDER_NODES,
): { nodes: Array<{ path: string; files: ParsedFile[] }>; threshold: number } {
  const parsedFiles = [...files].sort((left, right) =>
    left.path.localeCompare(right.path),
  );
  const folders = new Set<string>(["."]);

  for (const file of parsedFiles) {
    const parts = file.folder === "." ? [] : file.folder.split("/");
    for (let index = 1; index <= parts.length; index += 1) {
      folders.add(parts.slice(0, index).join("/"));
    }
  }

  const folderDepth = (folder: string) =>
    folder === "." ? 0 : folder.split("/").length;
  const parentFolder = (folder: string) => {
    if (folder === ".") {
      return null;
    }
    const separator = folder.lastIndexOf("/");
    return separator === -1 ? "." : folder.slice(0, separator);
  };
  const depths = [...new Set([...folders].map(folderDepth))].sort(
    (left, right) => right - left,
  );

  function foldAtThreshold(threshold: number) {
    const fileGroups = new Map(
      [...folders].map((folder) => [folder, [] as ParsedFile[]]),
    );
    for (const file of parsedFiles) {
      fileGroups.get(file.folder)?.push(file);
    }
    const activeFolders = new Set(folders);

    for (const depth of depths) {
      const mergingFolders = [...activeFolders].filter(
        (folder) =>
          folder !== "." &&
          folderDepth(folder) === depth &&
          (fileGroups.get(folder)?.length ?? 0) < threshold,
      );

      for (const folder of mergingFolders) {
        const parent = parentFolder(folder);
        const children = fileGroups.get(folder) ?? [];
        if (parent) {
          fileGroups.get(parent)?.push(...children);
        }
        fileGroups.set(folder, []);
        activeFolders.delete(folder);
      }
    }

    return [...activeFolders]
      .map((folder) => ({
        path: folder,
        files: fileGroups.get(folder) ?? [],
      }))
      .filter((node) => node.files.length > 0)
      .sort((left, right) => left.path.localeCompare(right.path));
  }

  for (
    let threshold = MIN_FOLD_THRESHOLD;
    threshold <= Math.max(parsedFiles.length, MIN_FOLD_THRESHOLD);
    threshold += 1
  ) {
    const nodes = foldAtThreshold(threshold);
    if (nodes.length <= maxNodeCount || threshold === parsedFiles.length) {
      return { nodes, threshold };
    }
  }

  return {
    nodes: foldAtThreshold(parsedFiles.length),
    threshold: parsedFiles.length,
  };
}

export function buildRepositoryCanvasModel(
  result: RepositoryParseResult,
  expandedFolders: ReadonlySet<string>,
  repositoryName: string,
  scrollOffsets: ReadonlyMap<string, number> = new Map(),
  nodePositions: ReadonlyMap<string, CanvasNodePosition> = new Map(),
): RepositoryCanvasModel {
  const folded = foldRepositoryFiles(result.files);
  const labels = uniqueFolderLabels(
    folded.nodes.map((node) => node.path),
    repositoryName,
  );
  const fileByPath = new Map(
    result.files.map((file) => [file.path, file] as const),
  );
  const groupedNodes: CanvasFolderNode[] = folded.nodes.map((group) => {
    const memberPaths = new Set(group.files.map((file) => file.path));
    const incoming = new Set<string>();
    const outgoing = new Set<string>();

    for (const edge of result.edges) {
      const sourceInside = memberPaths.has(edge.sourceFile);
      const targetInside = memberPaths.has(edge.targetFile);
      if (targetInside && !sourceInside) {
        incoming.add(edge.sourceFile);
      }
      if (sourceInside && !targetInside) {
        outgoing.add(edge.targetFile);
      }
    }

    const expanded = expandedFolders.has(group.path);
    const label = labels.get(group.path) ?? group.path;
    const width = expanded
      ? NODE_SLOT_WIDTH
      : Math.max(164, Math.min(330, 88 + label.length * 8));
    const height = expanded
      ? PANEL_HEADER_HEIGHT +
        Math.min(group.files.length, MAX_VISIBLE_FILES) * FILE_ROW_HEIGHT
      : 86 + Math.min(42, Math.log2(incoming.size + 1) * 9);

    return {
      id: folderVisualId(group.path),
      path: group.path,
      label,
      files: group.files,
      fileRows: [],
      fanIn: incoming.size,
      fanOut: outgoing.size,
      x: 0,
      y: 0,
      width,
      height,
      expanded,
    };
  });

  groupedNodes.sort(
    (left, right) =>
      right.fanIn + right.fanOut - (left.fanIn + left.fanOut) ||
      left.path.localeCompare(right.path),
  );

  const columnCount = Math.ceil(Math.sqrt(groupedNodes.length));
  groupedNodes.forEach((node, index) => {
    const savedPosition = nodePositions.get(node.path);
    const jitter = positionJitter(node.path);
    node.x =
      savedPosition?.x ??
      NODE_LEFT +
        (index % columnCount) * NODE_CELL_WIDTH +
        jitter.x;
    node.y =
      savedPosition?.y ??
      NODE_TOP +
        Math.floor(index / columnCount) * NODE_CELL_HEIGHT +
        jitter.y;
  });

  const visuals: CanvasVisual[] = [];
  const visualByFile = new Map<string, string>();

  for (const node of groupedNodes) {
    visuals.push({
      id: node.id,
      x: node.x,
      y: node.y,
      width: node.width,
      height: node.height,
    });

    if (!node.expanded) {
      for (const file of node.files) {
        visualByFile.set(file.path, node.id);
      }
      continue;
    }

    const scrollTop = Math.min(
      Math.max(0, scrollOffsets.get(node.path) ?? 0),
      Math.max(
        0,
        node.files.length * FILE_ROW_HEIGHT -
          Math.min(node.files.length, MAX_VISIBLE_FILES) * FILE_ROW_HEIGHT,
      ),
    );
    const bodyTop = node.y + PANEL_HEADER_HEIGHT;
    const bodyBottom = node.y + node.height;
    for (const [index, file] of node.files.entries()) {
      const row = {
        id: fileVisualId(file.path),
        file,
        x: node.x + PANEL_PADDING,
        y: bodyTop + index * FILE_ROW_HEIGHT - scrollTop,
        width: node.width - PANEL_PADDING * 2,
        height: FILE_ROW_HEIGHT,
      };
      node.fileRows.push(row);
      visualByFile.set(file.path, row.id);
      if (row.y < bodyBottom && row.y + row.height > bodyTop) {
        visuals.push(row);
      }
    }
  }

  const visualById = new Map(visuals.map((visual) => [visual.id, visual]));
  const connectionMap = new Map<string, CanvasConnection>();
  for (const edge of result.edges) {
    if (!fileByPath.has(edge.sourceFile) || !fileByPath.has(edge.targetFile)) {
      continue;
    }
    const sourceId = visualByFile.get(edge.sourceFile);
    const targetId = visualByFile.get(edge.targetFile);
    if (
      !sourceId ||
      !targetId ||
      !visualById.has(sourceId) ||
      !visualById.has(targetId)
    ) {
      continue;
    }
    const id = JSON.stringify([sourceId, targetId]);
    const connection = connectionMap.get(id);
    if (connection) {
      connection.edgeCount += 1;
      connection.fileEdges.push(edge);
    } else {
      connectionMap.set(id, {
        id,
        sourceId,
        targetId,
        edgeCount: 1,
        fileEdges: [edge],
      });
    }
  }

  const width = Math.max(
    1080,
    ...groupedNodes.map((node) => node.x + node.width + NODE_LEFT),
  );
  const height = Math.max(
    700,
    ...groupedNodes.map((node) => node.y + node.height + NODE_TOP),
  );

  return {
    nodes: groupedNodes,
    visuals,
    connections: [...connectionMap.values()],
    width,
    height,
    foldThreshold: folded.threshold,
  };
}

function positionJitter(path: string): CanvasNodePosition {
  let hash = 2166136261;
  for (const character of path) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0;
  }
  return {
    x: (hash % (POSITION_JITTER * 2 + 1)) - POSITION_JITTER,
    y:
      ((hash >>> 8) % (POSITION_JITTER * 2 + 1)) - POSITION_JITTER,
  };
}

export function folderVisualId(folder: string): string {
  return `folder:${folder}`;
}

export function fileVisualId(file: string): string {
  return `file:${file}`;
}

function uniqueFolderLabels(
  folders: readonly string[],
  repositoryName: string,
): Map<string, string> {
  const labels = new Map<string, string>();
  const partsByFolder = new Map(
    folders.map((folder) => [
      folder,
      folder === "." ? [repositoryName] : folder.split("/").reverse(),
    ]),
  );

  for (const folder of folders) {
    const parts = partsByFolder.get(folder) ?? [folder];
    let uniqueLabel = folder === "." ? `${repositoryName} (root)` : folder;

    for (let depth = 1; depth <= parts.length; depth += 1) {
      const candidate = parts.slice(0, depth).reverse().join("/");
      const conflicts = folders.some(
        (otherFolder) =>
          otherFolder !== folder &&
          (partsByFolder.get(otherFolder) ?? [])
            .slice(0, depth)
            .reverse()
            .join("/") === candidate,
      );
      if (!conflicts) {
        uniqueLabel = candidate;
        break;
      }
    }

    if (folder === "." && labels.has(uniqueLabel)) {
      uniqueLabel = `${repositoryName} (root)`;
    }
    labels.set(folder, uniqueLabel);
  }

  return labels;
}
