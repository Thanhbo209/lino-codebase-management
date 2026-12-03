import { Suspense } from "react";
import { GitBranch } from "lucide-react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { RepositoryAnalysisForm } from "@/components/dashboard/repository-analysis-form";
import { LiveAnalysisList } from "@/components/dashboard/live-analysis-list";
import { isAnalysisStale } from "@/lib/analysis/status";
import {
  ACTIVE_WORKSPACE_COOKIE,
  type Workspace,
} from "@/lib/dashboard/workspaces";

const ANALYSIS_LIMIT = 25;

type Analysis = {
  id: string;
  status: string;
  stage: string;
  stage_message: string;
  heartbeat_at: string | null;
  error_message: string | null;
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
      "id, status, stage, stage_message, heartbeat_at, error_message, commit_sha, summary, started_at, completed_at, created_at, projects(name, repo_url)",
    )
    .eq("workspace_id", activeWorkspace.id)
    .order("created_at", { ascending: false })
    .limit(ANALYSIS_LIMIT);

  if (error) {
    return <AnalysesErrorState message={error.message} />;
  }

  const analyses = ((data ?? []) as Analysis[]).map((analysis) => {
    const project = Array.isArray(analysis.projects)
      ? analysis.projects[0]
      : analysis.projects;
    const lastActivity =
      analysis.completed_at ??
      analysis.heartbeat_at ??
      analysis.started_at ??
      analysis.created_at;

    return {
      id: analysis.id,
      status: analysis.status,
      stage: analysis.stage,
      stage_message: analysis.stage_message,
      heartbeat_at: analysis.heartbeat_at,
      error_message: analysis.error_message,
      commit_sha: analysis.commit_sha,
      summary: analysis.summary,
      started_at: analysis.started_at,
      created_at: analysis.created_at,
      last_activity: lastActivity,
      last_activity_label: formatDate(lastActivity),
      is_stale: isAnalysisStale(
        analysis.status.toLowerCase(),
        analysis.heartbeat_at,
        analysis.started_at,
        analysis.created_at,
      ),
      project_name: project?.name ?? "Repository analysis",
      repo_url: project?.repo_url ?? null,
    };
  });

  return (
    <div className="mx-auto w-full max-w-7xl space-y-8 p-4 sm:p-6 lg:p-8">
      <PageHeading />
      <RepositoryAnalysisForm />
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
          <LiveAnalysisList analyses={analyses} />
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
