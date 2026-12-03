import type {
  CanvasConnection,
  CanvasFolderNode,
  CanvasVisual,
} from "./repository-canvas-model";

export type CanvasSelection =
  | { type: "folder"; path: string }
  | { type: "file"; path: string }
  | null;

export function getFocus(
  selection: CanvasSelection,
  nodes: readonly CanvasFolderNode[],
  connections: readonly CanvasConnection[],
): { activeVisuals: Set<string>; activeConnections: Set<string> } {
  const activeVisuals = new Set<string>();
  const activeConnections = new Set<string>();
  if (!selection) {
    return { activeVisuals, activeConnections };
  }

  const selectedNode =
    selection.type === "folder"
      ? nodes.find((node) => node.path === selection.path)
      : nodes.find((node) =>
          node.files.some((file) => file.path === selection.path),
        );
  const selectedFiles =
    selection.type === "folder"
      ? new Set(selectedNode?.files.map((file) => file.path) ?? [])
      : new Set([selection.path]);

  if (selectedNode) {
    activeVisuals.add(selectedNode.id);
    if (selectedNode.expanded) {
      for (const row of selectedNode.fileRows) {
        if (selection.type === "folder" || row.file.path === selection.path) {
          activeVisuals.add(row.id);
        }
      }
    }
  }

  for (const connection of connections) {
    const touchesSelection = connection.fileEdges.some(
      (edge) =>
        selectedFiles.has(edge.sourceFile) ||
        selectedFiles.has(edge.targetFile),
    );
    if (touchesSelection) {
      activeConnections.add(connection.id);
      activeVisuals.add(connection.sourceId);
      activeVisuals.add(connection.targetId);
    }
  }

  return { activeVisuals, activeConnections };
}

export function connectionPath(
  source: CanvasVisual,
  target: CanvasVisual,
  nodes: readonly CanvasFolderNode[],
): string {
  const terminals = connectionTerminals(source, target, nodes);
  if (!terminals) {
    const startX = source.x + source.width - 4;
    const startY = source.y + source.height * 0.35;
    const endY = source.y + source.height * 0.68;
    return `M ${startX} ${startY} C ${startX + 48} ${startY}, ${startX + 48} ${endY}, ${startX} ${endY}`;
  }

  const sourcePanel = rowPanelFor(source.id, nodes);
  const targetPanel = rowPanelFor(target.id, nodes);
  if (sourcePanel && sourcePanel === targetPanel) {
    const outerX = sourcePanel.x - 12;
    return `M ${terminals.startX} ${terminals.startY} C ${outerX} ${terminals.startY}, ${outerX} ${terminals.startY}, ${outerX} ${terminals.startY} L ${outerX} ${terminals.endY} C ${outerX} ${terminals.endY}, ${outerX} ${terminals.endY}, ${terminals.endX} ${terminals.endY}`;
  }

  const sourceCenterX = source.x + source.width / 2;
  const sourceCenterY = source.y + source.height / 2;
  const targetCenterX = target.x + target.width / 2;
  const targetCenterY = target.y + target.height / 2;

  if (
    Math.abs(targetCenterX - sourceCenterX) >=
    Math.abs(targetCenterY - sourceCenterY)
  ) {
    const sourceOnRight = targetCenterX > sourceCenterX;
    const sourceX = terminals.startX;
    const targetX = terminals.endX;
    const bend = Math.max(32, Math.abs(targetX - sourceX) * 0.42);
    const direction = sourceOnRight ? 1 : -1;
    return `M ${sourceX} ${terminals.startY} C ${sourceX + bend * direction} ${terminals.startY}, ${targetX - bend * direction} ${terminals.endY}, ${targetX} ${terminals.endY}`;
  }

  const sourceIsAbove = targetCenterY > sourceCenterY;
  const sourceY = terminals.startY;
  const targetY = terminals.endY;
  const bend = Math.max(30, Math.abs(targetY - sourceY) * 0.42);
  const direction = sourceIsAbove ? 1 : -1;
  return `M ${terminals.startX} ${sourceY} C ${terminals.startX} ${sourceY + bend * direction}, ${terminals.endX} ${targetY - bend * direction}, ${terminals.endX} ${targetY}`;
}

export function connectionTerminals(
  source: CanvasVisual,
  target: CanvasVisual,
  nodes: readonly CanvasFolderNode[],
): { startX: number; startY: number; endX: number; endY: number } | null {
  const sourcePanel = rowPanelFor(source.id, nodes);
  const targetPanel = rowPanelFor(target.id, nodes);

  if (source.id === target.id) {
    if (!sourcePanel) {
      return null;
    }
    const centerY = source.y + source.height / 2;
    return {
      startX: source.x + 4,
      startY: centerY - 4,
      endX: source.x + 4,
      endY: centerY + 4,
    };
  }

  if (sourcePanel && sourcePanel === targetPanel) {
    return {
      startX: source.x + 4,
      startY: source.y + source.height / 2,
      endX: target.x + 4,
      endY: target.y + target.height / 2,
    };
  }

  const sourceCenterX = source.x + source.width / 2;
  const sourceCenterY = source.y + source.height / 2;
  const targetCenterX = target.x + target.width / 2;
  const targetCenterY = target.y + target.height / 2;

  if (
    Math.abs(targetCenterX - sourceCenterX) >=
    Math.abs(targetCenterY - sourceCenterY)
  ) {
    const sourceOnRight = targetCenterX > sourceCenterX;
    return {
      startX: sourceOnRight ? source.x + source.width : source.x,
      startY: sourceCenterY,
      endX: sourceOnRight ? target.x : target.x + target.width,
      endY: targetCenterY,
    };
  }

  const sourceIsAbove = targetCenterY > sourceCenterY;
  return {
    startX: sourceCenterX,
    startY: sourceIsAbove ? source.y + source.height : source.y,
    endX: targetCenterX,
    endY: sourceIsAbove ? target.y : target.y + target.height,
  };
}

export function isRowVisual(visualId: string): boolean {
  return visualId.startsWith("file:");
}

const CONNECTION_COLOR_PALETTE = [
  "hsl(204 34% 62%)",
  "hsl(190 32% 58%)",
  "hsl(218 30% 67%)",
  "hsl(176 28% 57%)",
  "hsl(230 26% 64%)",
] as const;

export function createConnectionColors(
  connections: readonly CanvasConnection[],
): ReadonlyMap<string, string> {
  return new Map(
    connections.map((connection) => [
      connection.id,
      CONNECTION_COLOR_PALETTE[colorIndex(connection.sourceId)],
    ]),
  );
}

function colorIndex(sourceId: string): number {
  let hash = 0;
  for (const character of sourceId) {
    hash = (Math.imul(hash, 31) + character.charCodeAt(0)) >>> 0;
  }
  return hash % CONNECTION_COLOR_PALETTE.length;
}

function rowPanelFor(
  visualId: string,
  nodes: readonly CanvasFolderNode[],
): CanvasFolderNode | undefined {
  if (!isRowVisual(visualId)) {
    return undefined;
  }
  return nodes.find((node) => node.fileRows.some((row) => row.id === visualId));
}
