"use client";

import { useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, ChevronDown, Sparkles } from "lucide-react";
import type {
  KeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from "react";
import type {
  DetectedRoute,
  ParsedFile,
  RepositoryParseResult,
} from "@/lib/parser/types";
import type { CanvasFolderNode } from "@/lib/canvas/repository-canvas-model";
import {
  buildRepositoryDetailModel,
  countFileTypes,
} from "@/lib/canvas/repository-detail-model";
import {
  buildRepositoryInsights,
  DEFAULT_GRAPH_WALK_DEPTH,
  walkDependencyGraph,
} from "@/lib/canvas/repository-graph-analysis";
import type {
  GraphWalkDirection,
  RepositoryInsights,
} from "@/lib/canvas/repository-graph-analysis";
import type { CanvasSelection } from "@/lib/canvas/repository-canvas-geometry";
import {
  FrameworkIcon,
  getRouteMethodBadgeClasses,
} from "@/components/dashboard/framework-visuals";
import { ExplanationRenderer } from "@/components/dashboard/explanation-renderer";
import { RerunRepositoryAnalysisButton } from "@/components/dashboard/rerun-repository-analysis-button";
import {
  classifyFileRoleAction,
  explainRepositoryTargetAction,
} from "@/lib/ai/actions";
import type { AllowedAiRole, ExplanationResult } from "@/lib/ai/explain";

type DetailTab = "structure" | "explanation";

export const MIN_DETAILS_WIDTH = 240;
export const DEFAULT_DETAILS_WIDTH = 280;
export const EXPANDED_DETAILS_WIDTH = 440;
export const MAX_DETAILS_WIDTH = 560;

interface RepositoryDetailPaneProps {
  analysisId?: string;
  repositoryName: string;
  result: RepositoryParseResult;
  folders: readonly CanvasFolderNode[];
  detailsWidth: number;
  selection: CanvasSelection;
  hoveredSelection: CanvasSelection;
  mapHoveredSelection: CanvasSelection;
  explanationsByTarget?: ReadonlyMap<string, ExplanationResult>;
  aiRolesByPath?: ReadonlyMap<string, AllowedAiRole>;
  onDetailsWidthChange: (width: number) => void;
  onFileSelect: (path: string) => void;
  onFolderSelect?: (path: string) => void;
  onSelectionSelect: (selection: CanvasSelection) => void;
  onMapHoverActionInteraction: (active: boolean) => void;
  onHover: (selection: CanvasSelection) => void;
  onExplanationLoaded?: (key: string, explanation: ExplanationResult) => void;
  onAiRoleAssigned?: (filePath: string, role: AllowedAiRole) => void;
}

const DETAIL_TABS: readonly DetailTab[] = ["structure", "explanation"];

export function RepositoryDetailPane({
  analysisId,
  repositoryName,
  result,
  folders,
  detailsWidth,
  selection,
  hoveredSelection,
  mapHoveredSelection,
  explanationsByTarget,
  aiRolesByPath,
  onDetailsWidthChange,
  onFileSelect,
  onFolderSelect,
  onSelectionSelect,
  onMapHoverActionInteraction,
  onHover,
  onExplanationLoaded,
  onAiRoleAssigned,
}: RepositoryDetailPaneProps) {
  const [activeTab, setActiveTab] = useState<DetailTab>("structure");
  const tabRefs = useRef(new Map<DetailTab, HTMLButtonElement>());
  const resizeStart = useRef<{
    pointerId: number;
    clientX: number;
    width: number;
  } | null>(null);
  const detailModel = useMemo(
    () => buildRepositoryDetailModel(result),
    [result],
  );
  const repositoryInsights = useMemo(
    () => buildRepositoryInsights(result),
    [result],
  );
  const filesByPath = useMemo(
    () => new Map(result.files.map((file) => [file.path, file] as const)),
    [result.files],
  );
  const knownFilePaths = useMemo(
    () => new Set(result.files.map((file) => file.path)),
    [result.files],
  );
  const knownFolderPaths = useMemo(
    () => new Set(folders.map((folder) => folder.path)),
    [folders],
  );
  const fileRolesByPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of result.fileRoles) {
      map.set(entry.filePath, entry.role);
    }
    return map;
  }, [result.fileRoles]);
  const hoveredPaths = useMemo(() => {
    if (!hoveredSelection) {
      return new Set<string>();
    }
    if (hoveredSelection.type === "file") {
      return new Set([hoveredSelection.path]);
    }
    const folder = folders.find(
      (candidate) => candidate.path === hoveredSelection.path,
    );
    return new Set([
      hoveredSelection.path,
      ...(folder?.files.map((file) => file.path) ?? []),
    ]);
  }, [folders, hoveredSelection]);

  const detailSelection = selection;
  const file =
    detailSelection?.type === "file"
      ? filesByPath.get(detailSelection.path)
      : undefined;
  const folder =
    detailSelection?.type === "folder"
      ? folders.find((candidate) => candidate.path === detailSelection.path)
      : undefined;
  const fileRelationships = file
    ? detailModel.fileRelationships.get(file.path)
    : undefined;
  const isWiderThanDefault = detailsWidth > DEFAULT_DETAILS_WIDTH;

  function handleTabKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    currentTab: DetailTab,
  ) {
    const currentIndex = DETAIL_TABS.indexOf(currentTab);
    const nextIndex =
      event.key === "ArrowRight"
        ? (currentIndex + 1) % DETAIL_TABS.length
        : event.key === "ArrowLeft"
          ? (currentIndex - 1 + DETAIL_TABS.length) % DETAIL_TABS.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? DETAIL_TABS.length - 1
              : -1;
    if (nextIndex < 0) {
      return;
    }
    event.preventDefault();
    const nextTab = DETAIL_TABS[nextIndex];
    setActiveTab(nextTab);
    tabRefs.current.get(nextTab)?.focus();
  }

  function handleResizePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeStart.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      width: detailsWidth,
    };
  }

  function handleResizePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const start = resizeStart.current;
    if (!start || start.pointerId !== event.pointerId) {
      return;
    }
    const width = start.width + start.clientX - event.clientX;
    onDetailsWidthChange(
      Math.min(MAX_DETAILS_WIDTH, Math.max(MIN_DETAILS_WIDTH, width)),
    );
  }

  function handleResizePointerEnd(event: ReactPointerEvent<HTMLDivElement>) {
    if (resizeStart.current?.pointerId === event.pointerId) {
      resizeStart.current = null;
    }
  }

  function handleResizeKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      onDetailsWidthChange(Math.min(MAX_DETAILS_WIDTH, detailsWidth + 24));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      onDetailsWidthChange(Math.max(MIN_DETAILS_WIDTH, detailsWidth - 24));
    } else if (event.key === "Home") {
      event.preventDefault();
      onDetailsWidthChange(MIN_DETAILS_WIDTH);
    } else if (event.key === "End") {
      event.preventDefault();
      onDetailsWidthChange(MAX_DETAILS_WIDTH);
    }
  }

  return (
    <aside
      aria-label="Repository details"
      className="relative flex min-h-0 min-w-0 flex-col overflow-hidden border-l border-border bg-card/30 max-lg:col-span-full max-lg:border-l-0 max-lg:border-t"
    >
      <div
        aria-label="Resize details panel"
        aria-orientation="vertical"
        aria-valuemax={MAX_DETAILS_WIDTH}
        aria-valuemin={MIN_DETAILS_WIDTH}
        aria-valuenow={detailsWidth}
        aria-valuetext={`${detailsWidth} pixels`}
        className="repository-canvas__detail-resizer absolute inset-y-0 left-0 z-10 hidden w-2 touch-none lg:block"
        onKeyDown={handleResizeKeyDown}
        onLostPointerCapture={handleResizePointerEnd}
        onPointerCancel={handleResizePointerEnd}
        onPointerDown={handleResizePointerDown}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerEnd}
        role="separator"
        tabIndex={0}
      >
        <span
          aria-hidden="true"
          className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors"
        />
      </div>
      <div className="shrink-0 border-b border-border px-4 pt-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            Details
          </h2>
          <div className="flex items-center gap-1">
            {selection && (
              <button
                aria-label="Back to repository overview"
                className="inline-flex items-center gap-1 rounded-sm px-2 py-1 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={() => onSelectionSelect(null)}
                type="button"
              >
                <ArrowLeft aria-hidden="true" className="size-4" />
                Repository
              </button>
            )}
            <button
              aria-label={
                isWiderThanDefault
                  ? "Restore details panel width"
                  : "Expand details panel horizontally"
              }
              aria-pressed={isWiderThanDefault}
              className="hidden rounded-sm px-2 py-1 text-sm text-muted-foreground hover:bg-accent hover:text-foreground lg:inline-flex"
              onClick={() =>
                onDetailsWidthChange(
                  isWiderThanDefault
                    ? DEFAULT_DETAILS_WIDTH
                    : EXPANDED_DETAILS_WIDTH,
                )
              }
              title={
                isWiderThanDefault
                  ? "Restore details panel width"
                  : "Expand details panel"
              }
              type="button"
            >
              {isWiderThanDefault ? "Restore" : "Expand"}
            </button>
          </div>
        </div>
        <div
          aria-label="Detail views"
          className="mt-4 flex gap-4"
          role="tablist"
        >
          {DETAIL_TABS.map((tab) => (
            <button
              aria-controls="repository-detail-content"
              aria-selected={activeTab === tab}
              className={`border-b-2 px-1 pb-2 text-sm font-medium capitalize transition-colors ${
                activeTab === tab
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
              id={`repository-detail-tab-${tab}`}
              key={tab}
              onClick={() => setActiveTab(tab)}
              onKeyDown={(event) => handleTabKeyDown(event, tab)}
              ref={(element) => {
                if (element) {
                  tabRefs.current.set(tab, element);
                } else {
                  tabRefs.current.delete(tab);
                }
              }}
              role="tab"
              tabIndex={activeTab === tab ? 0 : -1}
              type="button"
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      {mapHoveredSelection &&
        (!selection ||
          selection.type !== mapHoveredSelection.type ||
          selection.path !== mapHoveredSelection.path) && (
          <div
            className="shrink-0 border-b border-border px-4 py-2"
            onPointerEnter={() => onMapHoverActionInteraction(true)}
            onPointerLeave={() => onMapHoverActionInteraction(false)}
          >
            <p className="text-sm uppercase tracking-[0.1em] text-muted-foreground">
              Map hover
            </p>
            <button
              className="mt-1 block max-w-full truncate text-left font-mono text-sm text-primary hover:underline"
              onFocus={() => onMapHoverActionInteraction(true)}
              onBlur={() => onMapHoverActionInteraction(false)}
              onClick={() => onSelectionSelect(mapHoveredSelection)}
              title={mapHoveredSelection.path}
              type="button"
            >
              {mapHoveredSelection.path}
              {mapHoveredSelection.type === "folder" ? " (folder)" : ""}
            </button>
          </div>
        )}

      <div
        aria-labelledby={`repository-detail-tab-${activeTab}`}
        className="min-h-0 flex-1 overflow-y-auto"
        id="repository-detail-content"
        role="tabpanel"
        tabIndex={0}
      >
        {activeTab === "explanation" ? (
          <ExplanationPanel
            aiRolesByPath={aiRolesByPath}
            analysisId={analysisId}
            explanationsByTarget={explanationsByTarget}
            file={file ?? null}
            fileRolesByPath={fileRolesByPath}
            folder={folder ?? null}
            knownFilePaths={knownFilePaths}
            knownFolderPaths={knownFolderPaths}
            onAiRoleAssigned={onAiRoleAssigned}
            onExplanationLoaded={onExplanationLoaded}
            onFileSelect={onFileSelect}
            onFolderSelect={onFolderSelect}
          />
        ) : file ? (
          <FileStructure
            aiRole={aiRolesByPath?.get(file.path) ?? null}
            analysisId={analysisId}
            edges={result.edges}
            file={file}
            fileRole={fileRolesByPath.get(file.path) ?? "Source files"}
            dependencies={fileRelationships?.dependencies ?? []}
            dependents={fileRelationships?.dependents ?? []}
            hoveredPaths={hoveredPaths}
            onAiRoleAssigned={onAiRoleAssigned}
            onFileSelect={onFileSelect}
            onHover={onHover}
          />
        ) : folder ? (
          <FolderStructure
            folder={folder}
            hoveredPaths={hoveredPaths}
            onFileSelect={onFileSelect}
            onHover={onHover}
          />
        ) : (
          <RepositoryStructure
            insights={repositoryInsights}
            repositoryName={repositoryName}
            summary={detailModel}
            hoveredPaths={hoveredPaths}
            onFileSelect={onFileSelect}
            onHover={onHover}
          />
        )}
      </div>
    </aside>
  );
}

function RepositoryStructure({
  repositoryName,
  summary,
  insights,
  hoveredPaths,
  onFileSelect,
  onHover,
}: {
  repositoryName: string;
  summary: ReturnType<typeof buildRepositoryDetailModel>;
  insights: RepositoryInsights;
  hoveredPaths: ReadonlySet<string>;
  onFileSelect: (path: string) => void;
  onHover: (selection: CanvasSelection) => void;
}) {
  const [showAllDependedOn, setShowAllDependedOn] = useState(false);
  const [showAllUnimported, setShowAllUnimported] = useState(false);
  const visibleDependedOn = showAllDependedOn
    ? summary.mostDependedOn
    : summary.mostDependedOn.slice(0, 10);
  const visibleUnimported = showAllUnimported
    ? summary.unimportedFiles
    : summary.unimportedFiles.slice(0, 10);

  return (
    <div className="space-y-4 p-3">
      <div className="space-y-1.5">
        <h3 className="break-all text-base font-semibold">{repositoryName}</h3>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Framework</span>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2.5 py-0.5 text-sm font-medium text-foreground">
            <FrameworkIcon
              className="size-4 shrink-0"
              framework={summary.framework}
            />
            <span>{summary.framework}</span>
          </span>
        </div>
      </div>

      <dl className="grid grid-cols-3 divide-x border-y border-border">
        <Metric
          label="Files"
          value={summary.filesFound}
          note={`${summary.filesSkipped} skipped`}
        />
        <Metric
          label="Imports"
          value={summary.importsSeen}
          note={`${summary.unresolvedImports} unresolved`}
        />
        <Metric
          label="Routes"
          value={summary.routesDetected ?? "—"}
          note={summary.routeNote}
        />
      </dl>

      <RoutesTable
        routes={summary.routes}
        hoveredPaths={hoveredPaths}
        onFileSelect={onFileSelect}
        onHover={onHover}
      />

      <SummaryListSection
        title="Most depended on by files importing it"
        count={summary.mostDependedOn.length}
      >
        {summary.mostDependedOn.length > 0 ? (
          <div className="mt-1 space-y-0">
            {visibleDependedOn.map((entry) => (
              <FilePathRow
                count={entry.dependentCount}
                countDirection="in"
                countLabel="importers"
                hovered={hoveredPaths.has(entry.path)}
                key={entry.path}
                onFileSelect={onFileSelect}
                onHover={onHover}
                path={entry.path}
              />
            ))}
          </div>
        ) : (
          <EmptyList>No internal dependencies found.</EmptyList>
        )}
        {summary.mostDependedOn.length > 10 && (
          <MoreFilesButton
            expanded={showAllDependedOn}
            hiddenCount={summary.mostDependedOn.length - 10}
            onClick={() => setShowAllDependedOn((expanded) => !expanded)}
          />
        )}
      </SummaryListSection>

      <SummaryListSection
        title="Imported by nothing, where reading starts"
        count={summary.unimportedFiles.length}
      >
        {summary.unimportedFiles.length > 0 ? (
          <div className="mt-1 space-y-0">
            {visibleUnimported.map((entry) => (
              <FilePathRow
                count={entry.dependencyCount}
                countDirection="out"
                countLabel="internal imports"
                hovered={hoveredPaths.has(entry.path)}
                key={entry.path}
                onFileSelect={onFileSelect}
                onHover={onHover}
                path={entry.path}
              />
            ))}
          </div>
        ) : (
          <EmptyList>Every file is imported by another file.</EmptyList>
        )}
        {summary.unimportedFiles.length > 10 && (
          <MoreFilesButton
            expanded={showAllUnimported}
            hiddenCount={summary.unimportedFiles.length - 10}
            onClick={() => setShowAllUnimported((expanded) => !expanded)}
          />
        )}
      </SummaryListSection>

      <section className="border-t border-border pt-3">
        <h3 className="text-sm font-medium">Unidentified by convention</h3>
        <p className="mt-1 text-sm tabular-nums">
          {summary.unidentifiedByConvention}
        </p>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          Files without a specific convention use the generic Source files role.
        </p>
      </section>

      <InsightsPanel
        insights={insights}
        hoveredPaths={hoveredPaths}
        onFileSelect={onFileSelect}
        onHover={onHover}
      />
    </div>
  );
}

function RoutesTable({
  routes,
  hoveredPaths,
  onFileSelect,
  onHover,
}: {
  routes: readonly DetectedRoute[];
  hoveredPaths: ReadonlySet<string>;
  onFileSelect: (path: string) => void;
  onHover: (selection: CanvasSelection) => void;
}) {
  return (
    <SummaryListSection title="Routes" count={routes.length}>
      {routes.length > 0 ? (
        <div className="mt-1 overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th className="px-1.5 py-1.5 font-medium" scope="col">
                  Method
                </th>
                <th className="px-1.5 py-1.5 font-medium" scope="col">
                  Path
                </th>
                <th className="px-1.5 py-1.5 font-medium" scope="col">
                  Handler / file
                </th>
              </tr>
            </thead>
            <tbody>
              {routes.map((route) => {
                const key = [
                  route.filePath,
                  route.method,
                  route.path,
                  route.handlerName ?? "",
                ].join("|");
                const hovered = hoveredPaths.has(route.filePath);
                return (
                  <tr
                    className={`border-b border-border/70 align-top ${
                      hovered ? "bg-accent/70" : ""
                    }`}
                    key={key}
                    onPointerEnter={() =>
                      onHover({ type: "file", path: route.filePath })
                    }
                    onPointerLeave={() => onHover(null)}
                  >
                    <td className="whitespace-nowrap px-1.5 py-1.5 font-mono">
                      <span
                        className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-semibold uppercase tracking-wide ${getRouteMethodBadgeClasses(route.method)}`}
                      >
                        {route.method}
                      </span>
                    </td>
                    <td className="max-w-36 break-all px-1.5 py-1.5 font-mono">
                      {route.path}
                    </td>
                    <td className="min-w-24 px-1.5 py-1.5">
                      {route.handlerName && (
                        <span className="block truncate font-mono">
                          {route.handlerName}
                        </span>
                      )}
                      <button
                        aria-label={`Select ${route.filePath} on map`}
                        className="mt-1 block max-w-36 truncate text-left font-mono text-muted-foreground hover:text-primary hover:underline"
                        onBlur={() => onHover(null)}
                        onClick={() => onFileSelect(route.filePath)}
                        onFocus={() =>
                          onHover({ type: "file", path: route.filePath })
                        }
                        title={route.filePath}
                        type="button"
                      >
                        {route.filePath}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyList>No exact route methods and paths were identified.</EmptyList>
      )}
    </SummaryListSection>
  );
}

function InsightsPanel({
  insights,
  hoveredPaths,
  onFileSelect,
  onHover,
}: {
  insights: RepositoryInsights;
  hoveredPaths: ReadonlySet<string>;
  onFileSelect: (path: string) => void;
  onHover: (selection: CanvasSelection) => void;
}) {
  const findingCount =
    insights.filesNothingImports.length +
    insights.importCycles.length +
    insights.unusualImportCounts.length +
    insights.longFiles.length;

  return (
    <details className="border-t border-border pt-3">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold">
        <span>Insights</span>
        <span className="ml-auto tabular-nums text-muted-foreground">
          {findingCount}
        </span>
        <ChevronDown
          aria-hidden="true"
          className="size-3 text-muted-foreground"
        />
      </summary>
      <div className="mt-3 space-y-4">
        <InsightFileSection
          title="Files nothing imports"
          description="These files have no incoming imports and are not recognized framework entry points."
          files={insights.filesNothingImports}
          hoveredPaths={hoveredPaths}
          countDirection="out"
          onFileSelect={onFileSelect}
          onHover={onHover}
        />
        <section>
          <InsightHeading
            title="Import cycles"
            description="These files form a closed path in the import graph."
          />
          {insights.importCycles.length > 0 ? (
            <div className="mt-1 space-y-2">
              {insights.importCycles.map((cycle, cycleIndex) => (
                <div
                  className="border-l border-border pl-2"
                  key={cycle.join("|")}
                >
                  <p className="text-sm text-muted-foreground">
                    Cycle {cycleIndex + 1} · {cycle.length} files
                  </p>
                  {cycle.map((path, index) => (
                    <FilePathRow
                      hovered={hoveredPaths.has(path)}
                      key={path}
                      onFileSelect={onFileSelect}
                      onHover={onHover}
                      path={path}
                      trailingLabel={
                        index === cycle.length - 1 ? "back to start" : "to next"
                      }
                    />
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <EmptyList>No import cycles found.</EmptyList>
          )}
        </section>
        <InsightFileSection
          title="Unusually imported files"
          description="These files are imported by an unusually high number of files."
          files={insights.unusualImportCounts}
          hoveredPaths={hoveredPaths}
          countDirection="in"
          onFileSelect={onFileSelect}
          onHover={onHover}
        />
        <InsightFileSection
          title="Long files"
          description="These files exceed the 500-line threshold."
          files={insights.longFiles}
          hoveredPaths={hoveredPaths}
          countLabel="lines"
          onFileSelect={onFileSelect}
          onHover={onHover}
        />
      </div>
    </details>
  );
}

function InsightFileSection({
  title,
  description,
  files,
  hoveredPaths,
  countDirection,
  countLabel,
  onFileSelect,
  onHover,
}: {
  title: string;
  description: string;
  files: RepositoryInsights["filesNothingImports"];
  hoveredPaths: ReadonlySet<string>;
  countDirection?: "in" | "out";
  countLabel?: string;
  onFileSelect: (path: string) => void;
  onHover: (selection: CanvasSelection) => void;
}) {
  return (
    <section>
      <InsightHeading title={title} description={description} />
      {files.length > 0 ? (
        <div className="mt-1">
          {files.map((file) => (
            <FilePathRow
              count={countDirection ? file.count : undefined}
              countDirection={countDirection}
              countLabel={countLabel}
              hovered={hoveredPaths.has(file.path)}
              key={file.path}
              onFileSelect={onFileSelect}
              onHover={onHover}
              path={file.path}
              trailingLabel={
                countLabel === "lines" ? `${file.count} lines` : undefined
              }
            />
          ))}
        </div>
      ) : (
        <EmptyList>None found.</EmptyList>
      )}
    </section>
  );
}

function InsightHeading({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <>
      <h4 className="text-sm font-semibold">{title}</h4>
      <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
        {description}
      </p>
    </>
  );
}

function SummaryListSection({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-w-0 text-sm font-medium leading-relaxed">
          {title}
        </h3>
        <span className="shrink-0 text-sm tabular-nums text-muted-foreground">
          {count}
        </span>
      </div>
      {children}
    </section>
  );
}

function MoreFilesButton({
  expanded,
  hiddenCount,
  onClick,
}: {
  expanded: boolean;
  hiddenCount: number;
  onClick: () => void;
}) {
  return (
    <button
      className="mt-1 text-sm text-muted-foreground hover:text-foreground"
      onClick={onClick}
      type="button"
    >
      {expanded ? "Show fewer" : `${hiddenCount} more not listed`}
    </button>
  );
}

function ExplanationPanel({
  analysisId,
  file,
  folder,
  fileRolesByPath,
  aiRolesByPath,
  explanationsByTarget,
  knownFilePaths,
  knownFolderPaths,
  onExplanationLoaded,
  onAiRoleAssigned,
  onFileSelect,
  onFolderSelect,
}: {
  analysisId?: string;
  file: ParsedFile | null;
  folder: CanvasFolderNode | null;
  fileRolesByPath: ReadonlyMap<string, string>;
  aiRolesByPath?: ReadonlyMap<string, AllowedAiRole>;
  explanationsByTarget?: ReadonlyMap<string, ExplanationResult>;
  knownFilePaths: ReadonlySet<string>;
  knownFolderPaths: ReadonlySet<string>;
  onExplanationLoaded?: (key: string, explanation: ExplanationResult) => void;
  onAiRoleAssigned?: (filePath: string, role: AllowedAiRole) => void;
  onFileSelect: (path: string) => void;
  onFolderSelect?: (path: string) => void;
}) {
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const target = file
    ? { type: "file" as const, path: file.path }
    : folder
      ? { type: "folder" as const, path: folder.path }
      : null;
  const targetKey = target ? `${target.type}:${target.path}` : null;
  const existing = targetKey ? explanationsByTarget?.get(targetKey) : undefined;
  const isLoading = targetKey !== null && loadingKey === targetKey;

  async function handleExplain() {
    if (!analysisId || !target || !targetKey || isLoading) {
      return;
    }

    setError(null);
    setLoadingKey(targetKey);
    try {
      const response = await explainRepositoryTargetAction({
        analysisId,
        targetType: target.type,
        targetPath: target.path,
      });

      if (!response.ok) {
        setError(response.error);
        return;
      }

      onExplanationLoaded?.(targetKey, response.data);
      if (response.data.assignedRole && target.type === "file") {
        onAiRoleAssigned?.(target.path, response.data.assignedRole);
      }
    } catch (explainError) {
      setError(
        explainError instanceof Error
          ? explainError.message
          : "Unable to generate explanation.",
      );
    } finally {
      setLoadingKey((current) => (current === targetKey ? null : current));
    }
  }

  const adapterRole = file
    ? fileRolesByPath.get(file.path) ?? "Source files"
    : null;
  const aiRole = file
    ? existing?.assignedRole ?? aiRolesByPath?.get(file.path) ?? null
    : null;

  return (
    <div className="space-y-4 p-4">
      {!target ? (
        <div className="space-y-2">
          <p className="text-base font-medium">Select a file or folder</p>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Click a file or folded folder on the map, then click Explain to
            describe its role and real neighbours.
          </p>
        </div>
      ) : (
        <>
          <div className="space-y-1.5">
            <SectionHeading>
              {target.type === "file" ? "File explanation" : "Folder explanation"}
            </SectionHeading>
            <p className="break-all font-mono text-sm font-medium text-foreground">
              {target.path === "." ? "Repository root" : target.path}
            </p>
            {file && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span className="rounded border border-border bg-muted/40 px-2 py-0.5 text-xs font-medium text-foreground">
                  {adapterRole}
                </span>
                {aiRole && (
                  <span className="rounded border border-primary/30 bg-primary/10 px-2 py-0.5 text-xs font-medium capitalize text-primary">
                    AI role: {aiRole}
                  </span>
                )}
              </div>
            )}
          </div>

          {!existing && (
            <button
              className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!analysisId || isLoading}
              onClick={handleExplain}
              type="button"
            >
              {isLoading
                ? "Explaining..."
                : target.type === "file"
                  ? "Explain file"
                  : "Explain folder"}
            </button>
          )}

          {error && (
            <div
              className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
              role="alert"
            >
              {error}
            </div>
          )}

          {existing && (
            <div className="space-y-3">
              {existing.staleness.stale && (
                <div
                  className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200"
                  role="status"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0"
                    />
                    <p className="leading-relaxed">
                      <strong className="font-semibold">
                        Explanation may be stale.
                      </strong>{" "}
                      {existing.staleness.reason ??
                        "The repository has changed since this analysis."}
                    </p>
                  </div>
                  {analysisId && (
                    <RerunRepositoryAnalysisButton
                      analysisId={analysisId}
                      compact
                    />
                  )}
                </div>
              )}

              <ExplanationRenderer
                knownFilePaths={knownFilePaths}
                knownFolderPaths={knownFolderPaths}
                onFileSelect={onFileSelect}
                onFolderSelect={onFolderSelect}
                text={existing.explanation}
              />

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 text-xs text-muted-foreground">
                <span>
                  {existing.cached ? "Cached" : "Generated"} · {existing.model}
                </span>
                <button
                  className="font-medium text-primary hover:underline disabled:opacity-50"
                  disabled={!analysisId || isLoading}
                  onClick={handleExplain}
                  type="button"
                >
                  {isLoading ? "Checking..." : "Re-check"}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function FileStructure({
  analysisId,
  file,
  fileRole,
  aiRole,
  edges,
  dependencies,
  dependents,
  hoveredPaths,
  onAiRoleAssigned,
  onFileSelect,
  onHover,
}: {
  analysisId?: string;
  file: ParsedFile;
  fileRole: string;
  aiRole: AllowedAiRole | null;
  edges: RepositoryParseResult["edges"];
  dependencies: string[];
  dependents: string[];
  hoveredPaths: ReadonlySet<string>;
  onAiRoleAssigned?: (filePath: string, role: AllowedAiRole) => void;
  onFileSelect: (path: string) => void;
  onHover: (selection: CanvasSelection) => void;
}) {
  const [classifying, setClassifying] = useState(false);
  const [classifyError, setClassifyError] = useState<string | null>(null);
  const [activeWalk, setActiveWalk] = useState<
    "blast-radius" | "dependency-chain" | null
  >(null);
  const walkItems = useMemo(() => {
    if (!activeWalk) {
      return [];
    }
    const direction: GraphWalkDirection =
      activeWalk === "blast-radius" ? "dependents" : "dependencies";
    return walkDependencyGraph(edges, file.path, direction);
  }, [activeWalk, edges, file.path]);

  return (
    <div className="space-y-5 p-4">
      <section>
        <SectionHeading>File</SectionHeading>
        <div className="mt-2">
          <FilePathRow
            hovered={hoveredPaths.has(file.path)}
            onFileSelect={onFileSelect}
            onHover={onHover}
            path={file.path}
          />
        </div>
      </section>

      <dl className="grid grid-cols-2 gap-2">
        <Metric label="Type" value={file.extension || "No extension"} />
        <Metric
          label="Module"
          value={file.moduleKind === "unknown" ? "Unknown" : file.moduleKind}
        />
        <Metric
          label="Lines"
          value={file.lineCount === null ? "Unknown" : file.lineCount}
        />
        <Metric
          label="Role"
          value={aiRole ? `${aiRole} (AI)` : fileRole}
        />
      </dl>

      {fileRole === "Source files" && !aiRole && analysisId && (
        <div className="space-y-1">
          <button
            className="inline-flex items-center gap-1.5 rounded-sm border border-border px-2.5 py-1 text-sm text-foreground transition-colors hover:bg-accent disabled:opacity-50"
            disabled={classifying}
            onClick={async () => {
              setClassifyError(null);
              setClassifying(true);
              try {
                const res = await classifyFileRoleAction({
                  analysisId,
                  filePath: file.path,
                });
                if (res.ok) {
                  onAiRoleAssigned?.(file.path, res.role);
                } else {
                  setClassifyError(res.error);
                }
              } finally {
                setClassifying(false);
              }
            }}
            type="button"
          >
            <Sparkles aria-hidden="true" className="size-3.5" />
            {classifying ? "Classifying role..." : "Classify role"}
          </button>
          {classifyError && (
            <p className="text-xs text-destructive" role="alert">
              {classifyError}
            </p>
          )}
        </div>
      )}

      <section>
        <div className="flex flex-wrap gap-1.5">
          <button
            aria-pressed={activeWalk === "blast-radius"}
            className={`rounded-sm border px-2.5 py-1 text-sm transition-colors ${
              activeWalk === "blast-radius"
                ? "border-primary bg-primary/10 text-primary"
                : "border-border text-foreground hover:bg-accent"
            }`}
            onClick={() =>
              setActiveWalk((current) =>
                current === "blast-radius" ? null : "blast-radius",
              )
            }
            title="Files that depend on this file, through two levels"
            type="button"
          >
            Blast radius
          </button>
          <button
            aria-pressed={activeWalk === "dependency-chain"}
            className={`rounded-sm border px-2.5 py-1 text-sm transition-colors ${
              activeWalk === "dependency-chain"
                ? "border-primary bg-primary/10 text-primary"
                : "border-border text-foreground hover:bg-accent"
            }`}
            onClick={() =>
              setActiveWalk((current) =>
                current === "dependency-chain" ? null : "dependency-chain",
              )
            }
            title="Files this file depends on, through two levels"
            type="button"
          >
            Dependency chain
          </button>
        </div>
        {activeWalk && (
          <div className="mt-2 border-y border-border py-2">
            <p className="text-sm text-muted-foreground">
              {activeWalk === "blast-radius"
                ? "Dependents"
                : "Dependencies"}{" "}
              within {DEFAULT_GRAPH_WALK_DEPTH} levels · {walkItems.length} files
            </p>
            {walkItems.length > 0 ? (
              <div className="mt-1">
                {walkItems.map((item) => (
                  <FilePathRow
                    hovered={hoveredPaths.has(item.path)}
                    key={item.path}
                    onFileSelect={onFileSelect}
                    onHover={onHover}
                    path={item.path}
                    trailingLabel={`depth ${item.depth}`}
                  />
                ))}
              </div>
            ) : (
              <EmptyList>No files within two levels.</EmptyList>
            )}
          </div>
        )}
      </section>

      <RelationshipList
        title="Imports (internal files)"
        paths={dependencies}
        hoveredPaths={hoveredPaths}
        onFileSelect={onFileSelect}
        onHover={onHover}
        emptyMessage="No internal files imported."
      />
      <RelationshipList
        title="Imported by"
        paths={dependents}
        hoveredPaths={hoveredPaths}
        onFileSelect={onFileSelect}
        onHover={onHover}
        emptyMessage="No files import this file."
      />
    </div>
  );
}

function FolderStructure({
  folder,
  hoveredPaths,
  onFileSelect,
  onHover,
}: {
  folder: CanvasFolderNode;
  hoveredPaths: ReadonlySet<string>;
  onFileSelect: (path: string) => void;
  onHover: (selection: CanvasSelection) => void;
}) {
  const fileTypes = countFileTypes(folder.files);

  return (
    <div className="space-y-5 p-4">
      <section>
        <SectionHeading>Folder</SectionHeading>
        <h3 className="mt-2 break-all text-base font-semibold">
          {folder.path === "." ? "Repository root" : folder.path}
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {folder.files.length} files
        </p>
      </section>

      <section>
        <SectionHeading>File types</SectionHeading>
        <div className="mt-2 space-y-1">
          {fileTypes.map((entry) => (
            <div
              className="flex items-center justify-between gap-2 text-sm"
              key={entry.type}
            >
              <span className="truncate font-mono">{entry.type}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {entry.count}
              </span>
            </div>
          ))}
        </div>
      </section>

      <section>
        <SectionHeading>Files ({folder.files.length})</SectionHeading>
        <div className="mt-2 space-y-0.5">
          {folder.files.map((file) => (
            <FilePathRow
              hovered={hoveredPaths.has(file.path)}
              key={file.path}
              onFileSelect={onFileSelect}
              onHover={onHover}
              path={file.path}
            />
          ))}
        </div>
      </section>
    </div>
  );
}

function RelationshipList({
  title,
  paths,
  hoveredPaths,
  onFileSelect,
  onHover,
  emptyMessage,
}: {
  title: string;
  paths: string[];
  hoveredPaths: ReadonlySet<string>;
  onFileSelect: (path: string) => void;
  onHover: (selection: CanvasSelection) => void;
  emptyMessage: string;
}) {
  return (
    <section>
      <SectionHeading>
        {title} ({paths.length})
      </SectionHeading>
      {paths.length > 0 ? (
        <div className="mt-2 space-y-0.5">
          {paths.map((path) => (
            <FilePathRow
              hovered={hoveredPaths.has(path)}
              key={path}
              onFileSelect={onFileSelect}
              onHover={onHover}
              path={path}
            />
          ))}
        </div>
      ) : (
        <EmptyList>{emptyMessage}</EmptyList>
      )}
    </section>
  );
}

function FilePathRow({
  path,
  count,
  countDirection,
  countLabel,
  trailingLabel,
  hovered,
  onFileSelect,
  onHover,
}: {
  path: string;
  count?: number;
  countDirection?: "in" | "out";
  countLabel?: string;
  trailingLabel?: string;
  hovered: boolean;
  onFileSelect: (path: string) => void;
  onHover: (selection: CanvasSelection) => void;
}) {
  return (
    <button
      aria-label={
        trailingLabel
          ? `${path}, ${trailingLabel}`
          : count === undefined
            ? path
            : `${path}, ${count} ${countLabel ?? "related files"}`
      }
      className={`flex w-full min-w-0 items-center justify-between gap-2 rounded-sm px-1 py-1 text-left font-mono text-sm transition-colors ${
        hovered
          ? "bg-primary/15 text-primary"
          : "text-foreground hover:bg-accent/70"
      }`}
      onClick={() => onFileSelect(path)}
      onPointerEnter={() => onHover({ type: "file", path })}
      onPointerLeave={() => onHover(null)}
      title={path}
      type="button"
    >
      <span className="min-w-0 truncate">{path}</span>
      {trailingLabel ? (
        <span className="shrink-0 text-sm tabular-nums text-muted-foreground">
          {trailingLabel}
        </span>
      ) : (
        count !== undefined && (
          <span
            className={`shrink-0 tabular-nums ${
              countDirection === "in"
                ? "text-emerald-400"
                : countDirection === "out"
                  ? "text-amber-300"
                  : "text-muted-foreground"
            }`}
          >
            {countDirection === "in"
              ? `in ${count}`
              : countDirection === "out"
                ? `out ${count}`
                : count}
          </span>
        )
      )}
    </button>
  );
}

function Metric({
  label,
  value,
  note,
}: {
  label: string;
  value: number | string;
  note?: string;
}) {
  return (
    <div className="min-w-0 px-2 py-2 first:pl-0">
      <dt className="truncate text-sm leading-tight text-muted-foreground">
        {label}
      </dt>
      <dd className="mt-1 break-words text-base font-medium tabular-nums">
        {value}
      </dd>
      {note && (
        <dd className="mt-0.5 truncate text-sm leading-relaxed text-muted-foreground">
          {note}
        </dd>
      )}
    </div>
  );
}

function SectionHeading({ children }: { children: ReactNode }) {
  return (
    <h3 className="text-sm font-semibold uppercase tracking-[0.1em] text-muted-foreground">
      {children}
    </h3>
  );
}

function EmptyList({ children }: { children: ReactNode }) {
  return (
    <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
      {children}
    </p>
  );
}
