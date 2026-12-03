"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import Link from "next/link";
import {
  ChevronDown,
  FileCode2,
  GitBranch,
  GitFork,
  Minus,
  Plus,
  RotateCcw,
} from "lucide-react";
import type { RepositoryParseResult } from "@/lib/parser/types";
import {
  buildRepositoryCanvasModel,
  type CanvasFolderNode,
  type CanvasNodePosition,
} from "@/lib/canvas/repository-canvas-model";
import {
  connectionPath,
  connectionTerminals,
  createConnectionColors,
  getFocus,
  isRowVisual,
  type CanvasSelection as Selection,
} from "@/lib/canvas/repository-canvas-geometry";
import {
  DEFAULT_DETAILS_WIDTH,
  RepositoryDetailPane,
} from "@/components/dashboard/repository-detail-pane";
import {
  FrameworkIcon,
  getRoleDotColor,
} from "@/components/dashboard/framework-visuals";
import { RerunRepositoryAnalysisButton } from "@/components/dashboard/rerun-repository-analysis-button";
import { countFileTypes } from "@/lib/canvas/repository-detail-model";
import {
  getFrameworkLabel,
  getFrameworkRoleCategories,
} from "@/lib/parser/role-taxonomy";
import type { AllowedAiRole, ExplanationResult } from "@/lib/ai/explain";

interface RepositoryCanvasProps {
  analysisId?: string;
  backHref?: string;
  commitSha?: string | null;
  coveragePercentage?: number;
  coverageIsPartial?: boolean;
  result: RepositoryParseResult;
  repositoryName: string;
}

type CanvasInteraction =
  | {
      kind: "pan";
      pointerId: number;
      startClientX: number;
      startClientY: number;
      startScrollLeft: number;
      startScrollTop: number;
      moved: boolean;
    }
  | {
      kind: "node";
      pointerId: number;
      startClientX: number;
      startClientY: number;
      nodePath: string;
      originX: number;
      originY: number;
      scale: number;
      moved: boolean;
    };

interface ZoomAnchor {
  contentX: number;
  contentY: number;
  viewportX: number;
  viewportY: number;
}

type CategoryFilter =
  | { kind: "role"; name: string }
  | { kind: "extension"; name: string };

const MIN_CANVAS_ZOOM = 0.5;
const MAX_CANVAS_ZOOM = 2.5;

const FILE_TYPE_DOT_COLORS: Readonly<Record<string, string>> = {
  ".ts": "#a78bfa",
  ".tsx": "#e879f9",
  ".js": "#fb7185",
  ".mjs": "#fb7185",
  ".jsx": "#fb923c",
  ".mts": "#a1a1aa",
  ".cts": "#a1a1aa",
  ".cjs": "#a1a1aa",
  ".json": "#fbbf24",
  ".css": "#38bdf8",
  ".md": "#60a5fa",
  ".sql": "#f97316",
};

function getFileTypeDotColor(extension: string): string {
  return FILE_TYPE_DOT_COLORS[extension.toLowerCase()] ?? "#71717a";
}

export function RepositoryCanvas({
  analysisId,
  backHref,
  commitSha,
  coveragePercentage,
  coverageIsPartial,
  result,
  repositoryName,
}: RepositoryCanvasProps) {
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(
    () => new Set(),
  );
  const [folderScrollOffsets, setFolderScrollOffsets] = useState(
    () => new Map<string, number>(),
  );
  const [nodePositions, setNodePositions] = useState(
    () => new Map<string, CanvasNodePosition>(),
  );
  const [zoom, setZoom] = useState(1);
  const [selection, setSelection] = useState<Selection>(null);
  const [mapHoveredSelection, setMapHoveredSelection] =
    useState<Selection>(null);
  const [detailHoveredSelection, setDetailHoveredSelection] =
    useState<Selection>(null);
  const [fileTypesExpanded, setFileTypesExpanded] = useState(false);
  const [selectedCategory, setSelectedCategory] =
    useState<CategoryFilter | null>(null);
  const [detailsWidth, setDetailsWidth] = useState(DEFAULT_DETAILS_WIDTH);
  const [explanationsByTarget, setExplanationsByTarget] = useState<
    ReadonlyMap<string, ExplanationResult>
  >(() => new Map());
  const [aiRolesByPath, setAiRolesByPath] = useState<
    ReadonlyMap<string, AllowedAiRole>
  >(() => new Map());
  const viewportRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef(1);
  const zoomAnchorRef = useRef<ZoomAnchor | null>(null);
  const interactionRef = useRef<CanvasInteraction | null>(null);
  const suppressNextClickRef = useRef(false);
  const mapHoverClearTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const nodeRefs = useRef(new Map<string, SVGForeignObjectElement>());
  const previousExpandedFolders = useRef(expandedFolders);

  const model = useMemo(
    () =>
      buildRepositoryCanvasModel(
        result,
        expandedFolders,
        repositoryName,
        folderScrollOffsets,
        nodePositions,
      ),
    [expandedFolders, folderScrollOffsets, nodePositions, repositoryName, result],
  );
  const modelRef = useRef(model);
  useEffect(() => {
    modelRef.current = model;
  }, [model]);
  const fileTypeCounts = useMemo(
    () => countFileTypes(result.files),
    [result.files],
  );
  const roleCategories = useMemo(
    () => getFrameworkRoleCategories(result.adapter),
    [result.adapter],
  );
  const roleFilePaths = useMemo(
    () =>
      new Map(
        roleCategories.map((role) => [
          role,
          new Set(
            (result.fileRoles ?? [])
              .filter((assignment) => assignment.role === role)
              .map((assignment) => assignment.filePath),
          ),
        ]),
      ),
    [result.fileRoles, roleCategories],
  );
  const categoryFilePaths = useMemo(
    () => {
      if (!selectedCategory) {
        return null;
      }
      if (selectedCategory.kind === "role") {
        return roleFilePaths.get(selectedCategory.name) ?? new Set<string>();
      }
      return new Set(
        result.files
          .filter((file) => file.extension === selectedCategory.name)
          .map((file) => file.path),
      );
    },
    [result.files, roleFilePaths, selectedCategory],
  );

  const hoverSelection = detailHoveredSelection ?? mapHoveredSelection;
  const focusSelection = hoverSelection ?? selection;
  const focus = useMemo(() => {
    const selectedFocus = getFocus(selection, model.nodes, model.connections);
    if (!hoverSelection) {
      return selectedFocus;
    }
    const hoveredFocus = getFocus(
      hoverSelection,
      model.nodes,
      model.connections,
    );
    return {
      activeVisuals: new Set([
        ...selectedFocus.activeVisuals,
        ...hoveredFocus.activeVisuals,
      ]),
      activeConnections: new Set([
        ...selectedFocus.activeConnections,
        ...hoveredFocus.activeConnections,
      ]),
    };
  }, [hoverSelection, model.connections, model.nodes, selection]);
  const colorsByConnection = useMemo(
    () => createConnectionColors(model.connections),
    [model.connections],
  );
  const zoomTo = useCallback(
    (requestedZoom: number, viewportX: number, viewportY: number) => {
      const viewport = viewportRef.current;
      if (!viewport) {
        return;
      }
      const nextZoom = Math.min(
        MAX_CANVAS_ZOOM,
        Math.max(MIN_CANVAS_ZOOM, requestedZoom),
      );
      if (nextZoom === zoomRef.current) {
        return;
      }
      zoomAnchorRef.current = {
        contentX: (viewport.scrollLeft + viewportX) / zoomRef.current,
        contentY: (viewport.scrollTop + viewportY) / zoomRef.current,
        viewportX,
        viewportY,
      };
      zoomRef.current = nextZoom;
      setZoom(nextZoom);
    },
    [],
  );

  function clearMapHoverClearTimeout() {
    if (mapHoverClearTimeoutRef.current !== null) {
      clearTimeout(mapHoverClearTimeoutRef.current);
      mapHoverClearTimeoutRef.current = null;
    }
  }

  function handleMapHoverChange(nextSelection: Selection) {
    if (mapHoverClearTimeoutRef.current !== null) {
      clearTimeout(mapHoverClearTimeoutRef.current);
      mapHoverClearTimeoutRef.current = null;
    }
    if (nextSelection) {
      setMapHoveredSelection(nextSelection);
      return;
    }
    mapHoverClearTimeoutRef.current = setTimeout(() => {
      mapHoverClearTimeoutRef.current = null;
      setMapHoveredSelection(null);
    }, 1200);
  }

  function handleMapHoverActionInteraction(active: boolean) {
    if (active) {
      clearMapHoverClearTimeout();
    } else {
      handleMapHoverChange(null);
    }
  }

  function selectCanvasItem(nextSelection: Selection) {
    clearMapHoverClearTimeout();
    setMapHoveredSelection(null);
    setDetailHoveredSelection(null);
    setSelection(nextSelection);
  }

  function selectFile(path: string) {
    selectCanvasItem({ type: "file", path });
  }

  function zoomBy(factor: number) {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    zoomTo(
      zoomRef.current * factor,
      viewport.clientWidth / 2,
      viewport.clientHeight / 2,
    );
  }

  useEffect(() => {
    const viewportElement = viewportRef.current;
    if (!viewportElement) {
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || !(event.target instanceof Element)) {
        return;
      }
      suppressNextClickRef.current = false;

      const target = event.target;
      const nodeHeader = target.closest(".repository-canvas__node-header");
      const nodePath = nodeHeader
        ?.closest("[data-node-path]")
        ?.getAttribute("data-node-path");

      if (nodePath) {
        const node = modelRef.current.nodes.find(
          (candidate) => candidate.path === nodePath,
        );
        if (!node) {
          return;
        }
        interactionRef.current = {
          kind: "node",
          pointerId: event.pointerId,
          startClientX: event.clientX,
          startClientY: event.clientY,
          nodePath,
          originX: node.x,
          originY: node.y,
          scale: zoomRef.current,
          moved: false,
        };
        return;
      }

      if (target.closest(".repository-canvas__node")) {
        return;
      }

      const bounds = viewportElement.getBoundingClientRect();
      const verticalScrollbarWidth =
        viewportElement.offsetWidth - viewportElement.clientWidth;
      const horizontalScrollbarHeight =
        viewportElement.offsetHeight - viewportElement.clientHeight;
      if (
        (verticalScrollbarWidth > 0 &&
          event.clientX >= bounds.right - verticalScrollbarWidth) ||
        (horizontalScrollbarHeight > 0 &&
          event.clientY >= bounds.bottom - horizontalScrollbarHeight)
      ) {
        return;
      }

      interactionRef.current = {
        kind: "pan",
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startScrollLeft: viewportElement.scrollLeft,
        startScrollTop: viewportElement.scrollTop,
        moved: false,
      };
    };

    const handlePointerMove = (event: PointerEvent) => {
      const interaction = interactionRef.current;
      if (!interaction || interaction.pointerId !== event.pointerId) {
        return;
      }

      const deltaX = event.clientX - interaction.startClientX;
      const deltaY = event.clientY - interaction.startClientY;
      if (!interaction.moved && Math.hypot(deltaX, deltaY) < 4) {
        return;
      }

      interaction.moved = true;
      event.preventDefault();
      if (interaction.kind === "pan") {
        viewportElement.dataset.panning = "true";
        viewportElement.scrollLeft = Math.max(
          0,
          interaction.startScrollLeft - deltaX,
        );
        viewportElement.scrollTop = Math.max(
          0,
          interaction.startScrollTop - deltaY,
        );
        return;
      }

      const x = Math.max(
        0,
        Math.round(interaction.originX + deltaX / interaction.scale),
      );
      const y = Math.max(
        0,
        Math.round(interaction.originY + deltaY / interaction.scale),
      );
      setNodePositions((current) => {
        const previous = current.get(interaction.nodePath);
        if (previous?.x === x && previous.y === y) {
          return current;
        }
        const next = new Map(current);
        next.set(interaction.nodePath, { x, y });
        return next;
      });
    };

    const handlePointerEnd = (event: PointerEvent) => {
      const interaction = interactionRef.current;
      if (!interaction || interaction.pointerId !== event.pointerId) {
        return;
      }
      if (interaction.kind === "pan") {
        delete viewportElement.dataset.panning;
      }
      if (interaction.moved) {
        suppressNextClickRef.current = true;
      }
      interactionRef.current = null;
    };

    const handleClickCapture = (event: MouseEvent) => {
      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false;
        if (event.detail > 0) {
          event.preventDefault();
          event.stopPropagation();
        }
      }
    };

    viewportElement.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("pointermove", handlePointerMove, {
      passive: false,
    });
    window.addEventListener("pointerup", handlePointerEnd);
    window.addEventListener("pointercancel", handlePointerEnd);
    viewportElement.addEventListener("click", handleClickCapture, true);

    return () => {
      viewportElement.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerEnd);
      window.removeEventListener("pointercancel", handlePointerEnd);
      viewportElement.removeEventListener("click", handleClickCapture, true);
      delete viewportElement.dataset.panning;
      if (mapHoverClearTimeoutRef.current !== null) {
        clearTimeout(mapHoverClearTimeoutRef.current);
        mapHoverClearTimeoutRef.current = null;
      }
      interactionRef.current = null;
    };
  }, []);

  useEffect(() => {
    const viewportElement = viewportRef.current;
    if (!viewportElement) {
      return;
    }

    const handleWheel = (event: WheelEvent) => {
      const target = event.target;
      if (
        event.shiftKey ||
        event.deltaY === 0 ||
        (target instanceof Element &&
          target.closest(".repository-canvas__file-list"))
      ) {
        return;
      };

      event.preventDefault();
      const deltaY =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? event.deltaY * 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? event.deltaY * viewportElement.clientHeight
            : event.deltaY;
      const nextZoom = zoomRef.current * Math.exp(-deltaY * 0.001);
      const bounds = viewportElement.getBoundingClientRect();
      const viewportX = event.clientX - bounds.left;
      const viewportY = event.clientY - bounds.top;
      zoomTo(nextZoom, viewportX, viewportY);
    }

    viewportElement.addEventListener("wheel", handleWheel, { passive: false });
    return () => viewportElement.removeEventListener("wheel", handleWheel);
  }, [zoomTo]);

  useEffect(() => {
    const viewport = viewportRef.current;
    const anchor = zoomAnchorRef.current;
    if (!viewport || !anchor) {
      return;
    }

    viewport.scrollLeft = anchor.contentX * zoom - anchor.viewportX;
    viewport.scrollTop = anchor.contentY * zoom - anchor.viewportY;
    zoomAnchorRef.current = null;
  }, [zoom]);

  useEffect(() => {
    const newlyExpanded = [...expandedFolders].filter(
      (folder) => !previousExpandedFolders.current.has(folder),
    );
    previousExpandedFolders.current = expandedFolders;

    if (newlyExpanded.length > 0) {
      const folder = newlyExpanded[newlyExpanded.length - 1];
      nodeRefs.current.get(folder)?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
    }
  }, [expandedFolders]);

  function toggleFolder(folder: string) {
    setExpandedFolders((current) => {
      const next = new Set(current);
      if (next.has(folder)) {
        next.delete(folder);
      } else {
        next.add(folder);
      }
      return next;
    });
  }

  function openFolder(folder: string) {
    setExpandedFolders((current) => new Set(current).add(folder));
    selectCanvasItem({ type: "folder", path: folder });
  }

  return (
    <div
      className="grid h-[calc(100svh-4rem)] min-h-[32rem] w-full grid-cols-[15rem_minmax(0,1fr)_var(--repository-detail-width)] bg-background max-xl:grid-cols-[13rem_minmax(0,1fr)_var(--repository-detail-width)] max-lg:h-auto max-lg:min-h-[calc(100svh-4rem)] max-lg:grid-cols-[11.5rem_minmax(0,1fr)] max-md:grid-cols-1"
      style={
        {
          "--repository-detail-width": `${detailsWidth}px`,
        } as CSSProperties
      }
    >
      <aside
        aria-label={`${getFrameworkLabel(result.adapter)} repository categories`}
        className="overflow-y-auto border-r border-border bg-card/40 p-4 max-md:border-r-0 max-md:border-b"
      >
        <section aria-labelledby="repository-role-categories">
          <div className="mb-2.5 flex items-center gap-2">
            <FrameworkIcon framework={getFrameworkLabel(result.adapter)} />
            <h2
              className="truncate text-sm font-semibold uppercase tracking-[0.1em] text-muted-foreground"
              id="repository-role-categories"
            >
              {getFrameworkLabel(result.adapter)} roles
            </h2>
          </div>
          <ul aria-label="Role counts" className="space-y-1">
            {roleCategories.map((role) => {
              const isSelected =
                selectedCategory?.kind === "role" &&
                selectedCategory.name === role;
              return (
                <li className="text-sm" key={role}>
                  <button
                    aria-pressed={isSelected}
                    className={`flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left ${
                      isSelected
                        ? "bg-accent text-foreground"
                        : "text-muted-foreground hover:bg-accent/70 hover:text-foreground"
                    }`}
                    onClick={() =>
                      setSelectedCategory((current) =>
                        current?.kind === "role" && current.name === role
                          ? null
                          : { kind: "role", name: role },
                      )
                    }
                    type="button"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="size-2.5 shrink-0 rounded-full"
                        style={{
                          backgroundColor: getRoleDotColor(role),
                        }}
                      />
                      <span className="truncate">{role}</span>
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {roleFilePaths.get(role)?.size ?? 0}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section
          aria-labelledby="repository-file-types"
          className="mt-4 border-t border-border pt-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h2
              className="truncate text-sm font-semibold uppercase tracking-[0.1em] text-muted-foreground"
              id="repository-file-types"
            >
              File types
            </h2>
            <button
              aria-controls="repository-file-type-counts"
              aria-expanded={fileTypesExpanded}
              aria-label={
                fileTypesExpanded
                  ? "Collapse file type counts"
                  : "Expand file type counts"
              }
              className="inline-flex shrink-0 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
              onClick={() => setFileTypesExpanded((expanded) => !expanded)}
              type="button"
            >
              <span>{fileTypeCounts.length} types</span>
              <ChevronDown
                aria-hidden="true"
                className={`size-3.5 transition-transform ${
                  fileTypesExpanded ? "rotate-180" : ""
                }`}
              />
            </button>
          </div>
          <ul
            aria-label="File counts by extension"
            className="mt-2 space-y-1"
            hidden={!fileTypesExpanded}
            id="repository-file-type-counts"
          >
            {fileTypeCounts.map((fileType) => {
              const isSelected =
                selectedCategory?.kind === "extension" &&
                selectedCategory.name === fileType.type;
              return (
                <li className="text-sm" key={fileType.type}>
                  <button
                    aria-pressed={isSelected}
                    className={`flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left ${
                      isSelected
                        ? "bg-accent text-foreground"
                        : "text-muted-foreground hover:bg-accent/70 hover:text-foreground"
                    }`}
                    onClick={() =>
                      setSelectedCategory((current) =>
                        current?.kind === "extension" &&
                        current.name === fileType.type
                          ? null
                          : { kind: "extension", name: fileType.type },
                      )
                    }
                    type="button"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="size-2.5 shrink-0 rounded-full"
                        style={{
                          backgroundColor: getFileTypeDotColor(fileType.type),
                        }}
                      />
                      <span className="truncate font-mono">{fileType.type}</span>
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {fileType.count}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      </aside>

      <section
        aria-label={`${repositoryName} dependency map`}
        className="flex min-h-0 min-w-0 flex-col overflow-hidden max-lg:min-h-[32rem]"
      >
        <div className="flex min-h-[4.75rem] items-center justify-between gap-4 border-b border-border px-5 py-3">
          <div className="min-w-0 space-y-1">
            {backHref && (
              <Link
                className="inline-block text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                href={backHref}
              >
                Back to repository details
              </Link>
            )}
            <div className="flex items-center gap-2">
              <h1 className="truncate text-base font-semibold tracking-tight">
                {repositoryName}
              </h1>
              <span className="rounded-full border border-border px-2.5 py-0.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Analyzed
              </span>
            </div>
            <p className="truncate text-sm text-muted-foreground">
              Repository map · {result.summary.filesFound} files ·{" "}
              {model.nodes.length} folded nodes · threshold{" "}
              {model.foldThreshold}
              {commitSha && (
                <>
                  {" · "}commit {commitSha.slice(0, 7)}
                </>
              )}
            </p>
            {(coverageIsPartial ??
              (coveragePercentage !== undefined && coveragePercentage < 95)) && (
              <p
                className="truncate text-sm font-medium text-amber-700 dark:text-amber-300"
                role="status"
              >
                Graph is partial · {coveragePercentage}% of imports are resolved.
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {analysisId && (
              <RerunRepositoryAnalysisButton
                analysisId={analysisId}
                compact
              />
            )}
            <div
              aria-label="Canvas zoom controls"
              className="flex shrink-0 items-center gap-1"
              role="group"
            >
            <button
              aria-label="Zoom out"
              className="inline-flex size-8 items-center justify-center rounded-sm border border-border hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
              disabled={zoom <= MIN_CANVAS_ZOOM}
              onClick={() => zoomBy(1 / 1.2)}
              type="button"
            >
              <Minus aria-hidden="true" className="size-4" />
            </button>
            <span
              aria-live="polite"
              className="min-w-12 text-center text-sm tabular-nums text-muted-foreground"
            >
              {Math.round(zoom * 100)}%
            </span>
            <button
              aria-label="Zoom in"
              className="inline-flex size-8 items-center justify-center rounded-sm border border-border hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
              disabled={zoom >= MAX_CANVAS_ZOOM}
              onClick={() => zoomBy(1.2)}
              type="button"
            >
              <Plus aria-hidden="true" className="size-4" />
            </button>
            <button
              aria-label="Reset zoom"
              className="inline-flex h-8 items-center gap-1 rounded-sm border border-border px-2.5 text-sm hover:bg-accent"
              disabled={zoom === 1}
              onClick={() => {
                const viewport = viewportRef.current;
                if (viewport) {
                  zoomTo(1, viewport.clientWidth / 2, viewport.clientHeight / 2);
                }
              }}
              type="button"
            >
              <RotateCcw aria-hidden="true" className="size-3.5" />
              Reset
            </button>
            </div>
          </div>
        </div>

        <div
          className="repository-canvas__viewport min-h-0 flex-1 overflow-auto"
          onDoubleClick={(event) => {
            const target = event.target;
            if (
              target instanceof Element &&
              !target.closest(".repository-canvas__node")
            ) {
              selectCanvasItem(null);
            }
          }}
          ref={viewportRef}
          tabIndex={0}
          aria-label="Scrollable dependency map"
        >
          <svg
            aria-label="Repository dependency graph"
            className="block max-w-none"
            height={model.height * zoom}
            role="group"
            viewBox={`0 0 ${model.width} ${model.height}`}
            width={model.width * zoom}
          >
            <defs>
              {model.connections.map((connection, index) => (
                <marker
                  id={`repository-edge-arrow-${index}`}
                  key={connection.id}
                  markerHeight="7"
                  markerWidth="7"
                  orient="auto-start-reverse"
                  refX="6"
                  refY="3.5"
                  viewBox="0 0 7 7"
                >
                  <path
                    d="M0 0L7 3.5L0 7z"
                    fill={colorsByConnection.get(connection.id)}
                  />
                </marker>
              ))}
            </defs>
            <g
              aria-hidden="true"
              className="repository-canvas__edges"
              fill="none"
              stroke="currentColor"
            >
              {model.connections.map((connection, index) => {
                const source = model.visuals.find(
                  (visual) => visual.id === connection.sourceId,
                );
                const target = model.visuals.find(
                  (visual) => visual.id === connection.targetId,
                );
                if (!source || !target) {
                  return null;
                }
                const matchesCategory =
                  categoryFilePaths === null ||
                  connection.fileEdges.some(
                    (edge) =>
                      categoryFilePaths.has(edge.sourceFile) ||
                      categoryFilePaths.has(edge.targetFile),
                  );
                const active =
                  (!focusSelection ||
                    focus.activeConnections.has(connection.id)) &&
                  matchesCategory;
                return (
                  <path
                    d={connectionPath(source, target, model.nodes)}
                    key={connection.id}
                    markerEnd={`url(#repository-edge-arrow-${index})`}
                    opacity={active ? 0.48 : 0.075}
                    stroke={colorsByConnection.get(connection.id)}
                    strokeWidth={Math.min(
                      3,
                      1 + Math.log2(connection.edgeCount) * 0.45,
                    )}
                  />
                );
              })}
            </g>
            {model.nodes.map((node) => (
              <foreignObject
                data-node-path={node.path}
                height={node.height}
                key={node.path}
                ref={(element: SVGForeignObjectElement | null) => {
                  if (element) {
                    nodeRefs.current.set(node.path, element);
                  } else {
                    nodeRefs.current.delete(node.path);
                  }
                }}
                width={node.width}
                x={node.x}
                y={node.y}
              >
                <FolderCard
                  activeVisuals={focus.activeVisuals}
                  categoryFilePaths={categoryFilePaths}
                  hoveredSelection={mapHoveredSelection}
                  node={node}
                  onHoverChange={handleMapHoverChange}
                  onFileListScroll={(scrollTop) => {
                    setFolderScrollOffsets((current) => {
                      if (current.get(node.path) === scrollTop) {
                        return current;
                      }
                      const next = new Map(current);
                      next.set(node.path, scrollTop);
                      return next;
                    });
                  }}
                  onFileSelect={selectFile}
                  onFolderToggle={() => {
                    if (!node.expanded) {
                      openFolder(node.path);
                    } else {
                      toggleFolder(node.path);
                      setFolderScrollOffsets((current) => {
                        if (!current.has(node.path)) {
                          return current;
                        }
                        const next = new Map(current);
                        next.delete(node.path);
                        return next;
                      });
                      selectCanvasItem({ type: "folder", path: node.path });
                    }
                  }}
                  selection={selection}
                />
              </foreignObject>
            ))}
            <g
              aria-hidden="true"
              className="repository-canvas__edge-terminals"
              fill="currentColor"
              pointerEvents="none"
            >
              {model.connections.flatMap((connection) => {
                const source = model.visuals.find(
                  (visual) => visual.id === connection.sourceId,
                );
                const target = model.visuals.find(
                  (visual) => visual.id === connection.targetId,
                );
                if (!source || !target) {
                  return [];
                }
                const terminals = connectionTerminals(
                  source,
                  target,
                  model.nodes,
                );
                if (!terminals) {
                  return [];
                }
                const matchesCategory =
                  categoryFilePaths === null ||
                  connection.fileEdges.some(
                    (edge) =>
                      categoryFilePaths.has(edge.sourceFile) ||
                      categoryFilePaths.has(edge.targetFile),
                  );
                const active =
                  (!focusSelection ||
                    focus.activeConnections.has(connection.id)) &&
                  matchesCategory;
                const dots = [];
                if (isRowVisual(connection.sourceId)) {
                  dots.push(
                    <circle
                      cx={terminals.startX}
                      cy={terminals.startY}
                      fill={colorsByConnection.get(connection.id)}
                      key={`${connection.id}:source`}
                      opacity={active ? 0.9 : 0.08}
                      r={2.3}
                    />,
                  );
                }
                if (isRowVisual(connection.targetId)) {
                  dots.push(
                    <circle
                      cx={terminals.endX}
                      cy={terminals.endY}
                      fill={colorsByConnection.get(connection.id)}
                      key={`${connection.id}:target`}
                      opacity={active ? 0.9 : 0.08}
                      r={2.3}
                    />,
                  );
                }
                return dots;
              })}
            </g>
          </svg>
        </div>
      </section>

      <RepositoryDetailPane
        aiRolesByPath={aiRolesByPath}
        analysisId={analysisId}
        detailsWidth={detailsWidth}
        explanationsByTarget={explanationsByTarget}
        folders={model.nodes}
        hoveredSelection={detailHoveredSelection ?? mapHoveredSelection}
        mapHoveredSelection={mapHoveredSelection}
        onAiRoleAssigned={(filePath, role) => {
          setAiRolesByPath((current) => {
            const next = new Map(current);
            next.set(filePath, role);
            return next;
          });
        }}
        onDetailsWidthChange={(width) => setDetailsWidth(width)}
        onExplanationLoaded={(key, explanation) => {
          setExplanationsByTarget((current) => {
            const next = new Map(current);
            next.set(key, explanation);
            return next;
          });
          if (explanation.assignedRole && explanation.targetType === "file") {
            setAiRolesByPath((current) => {
              const next = new Map(current);
              next.set(explanation.targetPath, explanation.assignedRole!);
              return next;
            });
          }
        }}
        onFileSelect={selectFile}
        onFolderSelect={(folderPath) => {
          openFolder(folderPath);
        }}
        onSelectionSelect={selectCanvasItem}
        onMapHoverActionInteraction={handleMapHoverActionInteraction}
        onHover={(nextSelection) => setDetailHoveredSelection(nextSelection)}
        repositoryName={repositoryName}
        result={result}
        selection={selection}
      />
    </div>
  );
}

function FolderCard({
  node,
  selection,
  hoveredSelection,
  activeVisuals,
  categoryFilePaths,
  onFolderToggle,
  onFileListScroll,
  onFileSelect,
  onHoverChange,
}: {
  node: CanvasFolderNode;
  selection: Selection;
  hoveredSelection: Selection;
  activeVisuals: Set<string>;
  categoryFilePaths: ReadonlySet<string> | null;
  onFolderToggle: () => void;
  onFileListScroll: (scrollTop: number) => void;
  onFileSelect: (filePath: string) => void;
  onHoverChange: (selection: Selection) => void;
}) {
  const isSelectedFolder =
    selection?.type === "folder" && selection.path === node.path;
  const isPanelRelated =
    !selection ||
    activeVisuals.has(node.id) ||
    node.fileRows.some((row) => activeVisuals.has(row.id));
  const categoryMatchedCount =
    categoryFilePaths === null
      ? 0
      : node.files.filter((file) => categoryFilePaths.has(file.path)).length;
  const isCategoryRelated =
    categoryFilePaths === null || categoryMatchedCount > 0;
  const isHoveredNode =
    hoveredSelection?.type === "folder"
      ? hoveredSelection.path === node.path
      : hoveredSelection?.type === "file" &&
        node.files.some((file) => file.path === hoveredSelection.path);

  return (
    <div
      className="repository-canvas__node flex h-full flex-col overflow-hidden border shadow-sm transition-[border-color,box-shadow]"
      data-hovered={isHoveredNode}
      data-selected={isSelectedFolder}
      onPointerEnter={() => onHoverChange({ type: "folder", path: node.path })}
      onPointerLeave={() => onHoverChange(null)}
      style={{ opacity: isPanelRelated && isCategoryRelated ? 1 : 0.22 }}
    >
      <button
        aria-expanded={node.expanded}
        aria-label={`${node.expanded ? "Close" : "Open"} ${node.path === "." ? "repository root" : node.path}, ${node.files.length} files`}
        className={`repository-canvas__node-header flex w-full shrink-0 items-center justify-between gap-2 text-left ${
          node.expanded
            ? "min-h-[68px] border-b px-3 py-2"
            : "h-full px-3 py-2.5"
        }`}
        onClick={onFolderToggle}
        type="button"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <GitBranch
              aria-hidden="true"
              className="repository-canvas__node-icon size-3.5 shrink-0"
            />
            <span className="repository-canvas__node-label truncate text-base font-semibold tracking-tight">
              {node.label}
            </span>
          </div>
          <div className="repository-canvas__node-meta mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px]">
            <span>{node.files.length} files</span>
            {node.expanded && categoryFilePaths !== null && (
              <span>{categoryMatchedCount} matched</span>
            )}
            <span className="inline-flex items-center gap-1">
              <GitFork aria-hidden="true" className="size-3.5" />
              {node.fanIn} in
            </span>
            <span>{node.fanOut} out</span>
          </div>
        </div>
        {node.expanded && (
          <span className="repository-canvas__node-close shrink-0 rounded-md border px-2 py-1 text-xs">
            Close
          </span>
        )}
      </button>

      {node.expanded && (
        <div
          aria-label={`Files in ${node.path}`}
          className="repository-canvas__file-list min-h-0 flex-1 overflow-y-auto px-[10px]"
          onScroll={(event) =>
            onFileListScroll(event.currentTarget.scrollTop)
          }
          role="region"
          tabIndex={0}
        >
          {node.fileRows.map((row) => {
            const file = row.file;
            const selected =
              selection?.type === "file" && selection.path === file.path;
            const matchesCategory =
              categoryFilePaths === null ||
              categoryFilePaths.has(file.path);
            const active =
              (!selection || activeVisuals.has(row.id)) && matchesCategory;

            return (
              <button
                aria-label={`${file.path}, ${file.lineCount ?? "unknown"} lines`}
                aria-pressed={selected}
                className="repository-canvas__file-row flex h-[34px] w-full items-center gap-2 border-b pl-3 pr-1 text-left transition-colors"
                key={file.path}
                onClick={() => onFileSelect(file.path)}
                onPointerEnter={() =>
                  onHoverChange({ type: "file", path: file.path })
                }
                onPointerLeave={() =>
                  onHoverChange({ type: "folder", path: node.path })
                }
                style={{ opacity: active ? 1 : 0.28 }}
                title={file.path}
                type="button"
              >
                <FileCode2
                  aria-hidden="true"
                  className="repository-canvas__file-icon size-3.5 shrink-0"
                />
                <span className="repository-canvas__file-name min-w-0 flex-1 truncate font-mono text-sm">
                  {file.path.split("/").at(-1)}
                </span>
                <span className="repository-canvas__file-fanin shrink-0 text-sm tabular-nums">
                  {file.fanIn}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
