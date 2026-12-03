import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { RepositoryCanvas } from "@/components/dashboard/repository-canvas";
import { RepositoryAnalysisProgress } from "@/components/dashboard/repository-analysis-progress";
import { RerunRepositoryAnalysisButton } from "@/components/dashboard/rerun-repository-analysis-button";
import { createClient } from "@/lib/supabase/server";
import { isAnalysisStale, isCoveragePartial } from "@/lib/analysis/status";
import { parseRepositoryParseResult } from "@/lib/parser/result-io";
import type { RepositoryParseResult } from "@/lib/parser/types";

type AnalysisRecord = {
  id: string;
  status: string;
  stage: string;
  stage_message: string;
  failure_stage: string | null;
  error_message: string | null;
  heartbeat_at: string | null;
  started_at: string | null;
  created_at: string;
  parser_format_version: number | null;
  parse_result: unknown;
  commit_sha: string | null;
  projects:
    | { name: string; repo_url: string | null }
    | { name: string; repo_url: string | null }[]
    | null;
};

type ProgressStage = "queued" | "fetching" | "selecting" | "parsing" | "storing";
const PROGRESS_STAGES = new Set<ProgressStage>([
  "queued",
  "fetching",
  "selecting",
  "parsing",
  "storing",
]);
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export default function RepositoryAnalysisPage({
  params,
}: {
  params: Promise<{ analysisId: string }>;
}) {
  return (
    <Suspense fallback={<AnalysisLoading />}>
      <RepositoryAnalysisPageContent params={params} />
    </Suspense>
  );
}

async function RepositoryAnalysisPageContent({
  params,
}: {
  params: Promise<{ analysisId: string }>;
}) {
  await connection();
  const { analysisId } = await params;
  if (!UUID_PATTERN.test(analysisId)) {
    notFound();
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("analyses")
    .select(
      "id, status, stage, stage_message, failure_stage, error_message, heartbeat_at, started_at, created_at, parser_format_version, parse_result, commit_sha, projects(name, repo_url)",
    )
    .eq("id", analysisId)
    .maybeSingle();

  if (error) {
    console.error("Unable to load the repository analysis.", error);
    return <AnalysisLoadError />;
  }
  if (!data) {
    notFound();
  }

  const analysis = data as AnalysisRecord;
  const project = Array.isArray(analysis.projects)
    ? analysis.projects[0]
    : analysis.projects;
  const repositoryName = project?.name ?? "Repository analysis";

  if (analysis.status === "completed") {
    let result: RepositoryParseResult;
    try {
      result = parseRepositoryParseResult(analysis.parse_result);
      if (analysis.parser_format_version !== result.formatVersion) {
        throw new Error("The stored parser format version does not match the result.");
      }
    } catch (parseError) {
      console.error("The stored repository parser result is invalid.", parseError);
      return <AnalysisLoadError />;
    }

    const totalImports = result.summary.importsSeen;
    const coverageIsPartial = isCoveragePartial(
      totalImports,
      result.coverage.unresolved,
    );
    const coveragePercentage =
      totalImports === 0
        ? 100
        : Math.round(
            ((totalImports - result.coverage.unresolved) / totalImports) * 100,
          );

    return (
      <RepositoryCanvas
        analysisId={analysis.id}
        backHref="/dashboard"
        commitSha={analysis.commit_sha}
        coveragePercentage={coveragePercentage}
        coverageIsPartial={coverageIsPartial}
        repositoryName={repositoryName}
        result={result}
      />
    );
  }

  if (analysis.status === "failed") {
    return (
      <section
        aria-labelledby="analysis-failed-title"
        className="mx-auto w-full max-w-3xl space-y-6 p-4 sm:p-8"
      >
        <div className="space-y-2">
          <p className="text-sm font-medium text-destructive">Analysis failed</p>
          <h1 className="text-3xl font-semibold tracking-tight" id="analysis-failed-title">
            {repositoryName}
          </h1>
          <p className="text-sm text-muted-foreground">
            {analysis.failure_stage
              ? `The run stopped during ${stageLabel(analysis.failure_stage)}.`
              : "The repository could not be analyzed."}
          </p>
        </div>
        <div
          className="rounded-2xl border border-destructive/30 bg-destructive/5 p-5 text-sm"
          role="alert"
        >
          {analysis.error_message ??
            analysis.stage_message ??
            "The run ended before results were saved."}
        </div>
        <RerunRepositoryAnalysisButton analysisId={analysis.id} />
        <Link
          className="block text-sm font-medium text-primary underline-offset-4 hover:underline"
          href="/dashboard"
        >
          Back to repository details
        </Link>
      </section>
    );
  }

  if (analysis.status !== "queued" && analysis.status !== "running") {
    return <AnalysisLoadError />;
  }
  if (!PROGRESS_STAGES.has(analysis.stage as ProgressStage)) {
    return <AnalysisLoadError />;
  }

  const stale = isAnalysisStale(
    analysis.status,
    analysis.heartbeat_at,
    analysis.started_at,
    analysis.created_at,
  );

  return (
    <div className="mx-auto w-full max-w-3xl">
      <RepositoryAnalysisProgress
        analysisId={analysis.id}
        initialMessage={analysis.stage_message}
        initialStage={analysis.stage as ProgressStage}
        initialStatus={analysis.status}
        initialLastActivityAt={
          analysis.heartbeat_at ?? analysis.started_at ?? analysis.created_at
        }
        initialIsStale={stale}
      />
    </div>
  );
}

function AnalysisLoading() {
  return (
    <section
      aria-busy="true"
      className="mx-auto w-full max-w-3xl p-4 sm:p-8"
    >
      <p className="text-sm text-muted-foreground" role="status">
        Loading repository analysis...
      </p>
    </section>
  );
}

function AnalysisLoadError() {
  return (
    <section
      aria-labelledby="analysis-load-error-title"
      className="mx-auto w-full max-w-3xl p-4 sm:p-8"
      role="alert"
    >
      <h1 className="text-xl font-semibold" id="analysis-load-error-title">
        Analysis results could not be loaded
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        The stored results are unavailable or invalid. Return to the dashboard and try again.
      </p>
      <Link
        className="mt-4 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline"
        href="/dashboard"
      >
        Back to repository details
      </Link>
    </section>
  );
}

function stageLabel(stage: string): string {
  switch (stage) {
    case "fetching":
      return "fetching the public repository";
    case "selecting":
      return "selecting a commit";
    case "parsing":
      return "parsing source files";
    case "storing":
      return "storing the results";
    default:
      return stage;
  }
}
