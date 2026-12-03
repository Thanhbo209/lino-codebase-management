import { Suspense } from "react";
import { GitBranch } from "lucide-react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  ACTIVE_WORKSPACE_COOKIE,
  type Workspace,
} from "@/lib/dashboard/workspaces";

const ANALYSIS_LIMIT = 25;

type Analysis = {
  id: string;
  status: string;
  commit_sha: string | null;
  summary: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  projects:
    | {
        name: string;
        repo_url: string | null;
      }
    | {
        name: string;
        repo_url: string | null;
      }[]
    | null;
};

const statusStyles: Record<string, string> = {
  queued: "bg-muted text-muted-foreground",
  running: "bg-primary/10 text-primary",
  completed: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  failed: "bg-destructive/10 text-destructive",
};

export default function DashboardPage() {
  return (
    <Suspense fallback={<AnalysesLoadingState />}>
      <AnalysesContent />
    </Suspense>
  );
}

async function AnalysesContent() {
  await connection();

  const supabase = await createClient();
  const cookieStore = await cookies();
  const { data: workspaceData, error: workspaceError } = await supabase
    .from("workspaces")
    .select("id, name, slug, is_personal, created_at")
    .order("is_personal", { ascending: false })
    .order("created_at", { ascending: true });

  if (workspaceError) {
    return <AnalysesErrorState message={workspaceError.message} />;
  }

  const workspaces = (workspaceData ?? []) as Workspace[];
  const requestedWorkspaceId = cookieStore.get(
    ACTIVE_WORKSPACE_COOKIE,
  )?.value;
  const activeWorkspace =
    workspaces.find((workspace) => workspace.id === requestedWorkspaceId) ??
    workspaces.find((workspace) => workspace.is_personal) ??
    workspaces[0] ??
    null;

  if (!activeWorkspace) {
    return (
      <div className="mx-auto w-full max-w-7xl space-y-8 p-4 sm:p-6 lg:p-8">
        <PageHeading />
        <EmptyAnalysesState hasWorkspace={false} />
      </div>
    );
  }

  const { data, error } = await supabase
    .from("analyses")
    .select(
      "id, status, commit_sha, summary, started_at, completed_at, created_at, projects(name, repo_url)",
    )
    .eq("workspace_id", activeWorkspace.id)
    .order("created_at", { ascending: false })
    .limit(ANALYSIS_LIMIT);

  if (error) {
    return <AnalysesErrorState message={error.message} />;
  }

  const analyses = (data ?? []) as Analysis[];

  return (
    <div className="mx-auto w-full max-w-7xl space-y-8 p-4 sm:p-6 lg:p-8">
      <PageHeading />
      {analyses.length === 0 ? (
        <EmptyAnalysesState hasWorkspace />
      ) : (
        <section aria-labelledby="latest-analyses-title" className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <h2
              className="font-semibold tracking-tight"
              id="latest-analyses-title"
            >
              Latest analyses
            </h2>
            <span className="text-sm text-muted-foreground">
              {analyses.length}{" "}
              {analyses.length === 1 ? "analysis" : "analyses"} shown
            </span>
          </div>
          <ul className="space-y-3">
            {analyses.map((analysis) => (
              <AnalysisListItem analysis={analysis} key={analysis.id} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function AnalysesErrorState({ message }: { message: string }) {
  return (
    <div className="mx-auto w-full max-w-7xl space-y-8 p-4 sm:p-6 lg:p-8">
      <PageHeading />
      <section
        aria-labelledby="analyses-error-title"
        className="rounded-2xl border border-destructive/30 bg-card p-6 shadow-sm"
        role="alert"
      >
        <h2 className="font-semibold tracking-tight" id="analyses-error-title">
          Analyses could not be loaded
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">{message}</p>
      </section>
    </div>
  );
}

function PageHeading() {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-primary">Workspace overview</p>
      <h1 className="text-3xl font-semibold tracking-tight">Analyses</h1>
      <p className="text-muted-foreground">
        Review the latest repository analysis runs and their current status.
      </p>
    </div>
  );
}

function AnalysisListItem({ analysis }: { analysis: Analysis }) {
  const project = Array.isArray(analysis.projects)
    ? analysis.projects[0]
    : analysis.projects;
  const status = analysis.status.toLowerCase();
  const statusLabel = status
    ? `${status.charAt(0).toUpperCase()}${status.slice(1)}`
    : "Unknown";
  const lastActivity =
    analysis.completed_at ?? analysis.started_at ?? analysis.created_at;

  return (
    <li className="rounded-2xl border border-border bg-card p-5 shadow-sm transition-colors hover:border-primary/30 sm:p-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-semibold tracking-tight">
              {project?.name ?? "Repository analysis"}
            </h3>
            <span
              className={`inline-flex items-center gap-2 rounded-full px-2.5 py-1 text-xs font-medium ${
                statusStyles[status] ?? "bg-muted text-muted-foreground"
              }`}
            >
              <span
                aria-hidden="true"
                className={`size-1.5 rounded-full bg-current ${
                  status === "running" ? "animate-pulse" : ""
                }`}
              />
              {statusLabel}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            {analysis.summary ?? "No summary is available for this analysis."}
          </p>
        </div>
        <time
          className="shrink-0 text-sm text-muted-foreground"
          dateTime={lastActivity}
        >
          {formatDate(lastActivity)}
        </time>
      </div>
      {(analysis.commit_sha || project?.repo_url) && (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-4 text-xs text-muted-foreground">
          {project?.repo_url && (
            <span className="max-w-full truncate">
              {project.repo_url}
            </span>
          )}
          {analysis.commit_sha && (
            <span>
              Commit{" "}
              <code className="font-mono text-foreground">
                {analysis.commit_sha.slice(0, 7)}
              </code>
            </span>
          )}
        </div>
      )}
    </li>
  );
}

function EmptyAnalysesState({ hasWorkspace }: { hasWorkspace: boolean }) {
  const title = hasWorkspace ? "No analyses yet" : "Create your first workspace";
  const description = hasWorkspace
    ? "When a repository analysis starts in this workspace, its status and results will appear here."
    : "Create a workspace from the sidebar menu to start organizing repository analyses.";

  return (
    <section className="rounded-2xl border border-dashed border-border bg-card px-6 py-14 text-center shadow-sm">
      <div
        aria-hidden="true"
        className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl bg-primary/10 text-primary"
      >
        <GitBranch className="size-6" />
      </div>
      <h2 className="font-semibold tracking-tight">{title}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
        {description}
      </p>
    </section>
  );
}

function AnalysesLoadingState() {
  return (
    <div
      aria-label="Loading analyses"
      className="mx-auto w-full max-w-7xl space-y-8 p-4 sm:p-6 lg:p-8"
      role="status"
    >
      <div className="space-y-3">
        <div className="h-4 w-36 animate-pulse rounded bg-muted" />
        <div className="h-9 w-48 animate-pulse rounded bg-muted" />
        <div className="h-4 w-72 max-w-full animate-pulse rounded bg-muted" />
      </div>
      <div className="space-y-3">
        {Array.from({ length: 3 }, (_, index) => (
          <div
            aria-hidden="true"
            className="h-32 animate-pulse rounded-2xl border border-border bg-card"
            key={index}
          />
        ))}
      </div>
    </div>
  );
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}
