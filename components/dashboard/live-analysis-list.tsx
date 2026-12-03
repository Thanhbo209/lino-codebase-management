"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

type AnalysisStage =
  | "queued"
  | "fetching"
  | "selecting"
  | "parsing"
  | "storing"
  | "completed"
  | "failed";

type LiveAnalysis = {
  id: string;
  status: string;
  stage: string;
  stage_message: string;
  heartbeat_at: string | null;
  error_message: string | null;
  commit_sha: string | null;
  summary: string | null;
  started_at: string | null;
  created_at: string;
  last_activity: string;
  last_activity_label: string;
  is_stale: boolean;
  project_name: string;
  repo_url: string | null;
};

type ProgressUpdate = {
  stage: AnalysisStage;
  message: string;
  receivedAt: number;
};

const STAGE_LABELS: Record<AnalysisStage, string> = {
  queued: "Queued",
  fetching: "Fetching",
  selecting: "Selecting commit",
  parsing: "Parsing",
  storing: "Saving graph",
  completed: "Complete",
  failed: "Failed",
};
const VALID_STAGES = new Set<AnalysisStage>(Object.keys(STAGE_LABELS) as AnalysisStage[]);
const STATUS_STYLES: Record<string, string> = {
  queued: "bg-muted text-muted-foreground",
  running: "bg-primary/10 text-primary",
  completed: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  failed: "bg-destructive/10 text-destructive",
};
const STALE_AFTER_MS = 5 * 60 * 1000;

export function LiveAnalysisList({
  analyses,
}: {
  analyses: LiveAnalysis[];
}) {
  const router = useRouter();
  const [updates, setUpdates] = useState<Record<string, ProgressUpdate>>({});
  const [realtimeError, setRealtimeError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const activeIds = useMemo(
    () =>
      analyses
        .filter(
          (analysis) =>
            analysis.status === "queued" || analysis.status === "running",
        )
        .map((analysis) => analysis.id),
    [analyses],
  );
  const activeKey = activeIds.join(",");

  useEffect(() => {
    if (!activeKey) {
      return;
    }

    const timer = setInterval(() => setCurrentTime(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [activeKey]);

  useEffect(() => {
    if (!activeIds.length) {
      return;
    }

    let active = true;
    const channels: Array<
      ReturnType<ReturnType<typeof createClient>["channel"]>
    > = [];
    const supabase = createClient();

    async function subscribe() {
      try {
        await supabase.realtime.setAuth();
        if (!active) {
          return;
        }

        for (const analysisId of activeIds) {
          const channel = supabase
            .channel(`analysis:${analysisId}`, { config: { private: true } })
            .on("broadcast", { event: "stage_changed" }, (event) => {
              if (!active) {
                return;
              }

              const payload: unknown = event.payload;
              if (typeof payload !== "object" || payload === null) {
                return;
              }

              const update = payload as Record<string, unknown>;
              if (
                typeof update.stage !== "string" ||
                !VALID_STAGES.has(update.stage as AnalysisStage) ||
                typeof update.message !== "string"
              ) {
                return;
              }

              const nextUpdate = {
                stage: update.stage as AnalysisStage,
                message: update.message,
                receivedAt: Date.now(),
              };
              setUpdates((previous) => ({
                ...previous,
                [analysisId]: nextUpdate,
              }));
              if (
                nextUpdate.stage === "completed" ||
                nextUpdate.stage === "failed"
              ) {
                router.refresh();
              }
            })
            .subscribe((status, error) => {
              if (status === "SUBSCRIBED") {
                setRealtimeError(null);
              } else if (
                active &&
                (status === "CHANNEL_ERROR" ||
                  status === "TIMED_OUT" ||
                  status === "CLOSED")
              ) {
                console.error("Unable to subscribe to analysis progress.", error);
                setRealtimeError(
                  error?.message ??
                    "Live analysis status could not be connected. Refresh to retry.",
                );
              }
            });
          channels.push(channel);
        }
      } catch (error) {
        if (active) {
          console.error("Unable to initialize dashboard progress updates.", error);
          setRealtimeError(
            error instanceof Error
              ? error.message
              : "Live analysis status could not be connected. Refresh to retry.",
          );
        }
      }
    }

    void subscribe();

    return () => {
      active = false;
      for (const channel of channels) {
        void supabase.removeChannel(channel).catch((error: unknown) => {
          console.error("Unable to close a dashboard analysis channel.", error);
        });
      }
    };
  }, [activeIds, router]);

  return (
    <>
      {realtimeError && (
        <p className="text-sm text-destructive" role="alert">
          {realtimeError}
        </p>
      )}
      <ul className="space-y-3">
        {analyses.map((analysis) => (
          <AnalysisListItem
            analysis={analysis}
            currentTime={currentTime}
            key={analysis.id}
            update={updates[analysis.id]}
          />
        ))}
      </ul>
    </>
  );
}

function AnalysisListItem({
  analysis,
  currentTime,
  update,
}: {
  analysis: LiveAnalysis;
  currentTime: number;
  update: ProgressUpdate | undefined;
}) {
  const storedStatus = analysis.status.toLowerCase();
  const status = update
    ? statusFromStage(update.stage, storedStatus)
    : storedStatus;
  const label = status
    ? `${status.charAt(0).toUpperCase()}${status.slice(1)}`
    : "Unknown";
  const active = status === "queued" || status === "running";
  const stage = active
    ? (update?.stage ?? (analysis.stage as AnalysisStage))
    : (analysis.stage as AnalysisStage);
  const message = active
    ? (update?.message ?? analysis.stage_message)
    : status === "failed"
      ? analysis.error_message ?? analysis.stage_message
      : analysis.summary ?? "Analysis complete.";
  const heartbeatTime = Date.parse(
    analysis.heartbeat_at ?? analysis.started_at ?? analysis.created_at,
  );
  const isStale =
    active &&
    (update
      ? currentTime > 0 &&
        currentTime - update.receivedAt > STALE_AFTER_MS
      : analysis.is_stale ||
        (currentTime > 0 &&
          Number.isFinite(heartbeatTime) &&
          currentTime - heartbeatTime > STALE_AFTER_MS));

  return (
    <li>
      <Link
        className="block rounded-2xl border border-border bg-card p-5 shadow-sm transition-colors hover:border-primary/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-6"
        href={`/dashboard/analyses/${analysis.id}`}
      >
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate font-semibold tracking-tight">
                {analysis.project_name}
              </h3>
              <span
                className={`inline-flex items-center gap-2 rounded-full px-2.5 py-1 text-xs font-medium ${
                  STATUS_STYLES[status] ?? "bg-muted text-muted-foreground"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`size-1.5 rounded-full bg-current ${
                    status === "running" ? "animate-pulse" : ""
                  }`}
                />
                {label}
              </span>
              {active && stage && (
                <span className="text-xs font-medium text-muted-foreground">
                  {STAGE_LABELS[stage]}
                </span>
              )}
              {isStale && (
                <span className="rounded-full bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-800 dark:text-amber-300">
                  Stale
                </span>
              )}
            </div>
            <p className="text-sm text-muted-foreground">{message}</p>
          </div>
          <time
            className="shrink-0 text-sm text-muted-foreground"
            dateTime={analysis.last_activity}
          >
            {analysis.last_activity_label}
          </time>
        </div>
        {(analysis.commit_sha || analysis.repo_url) && (
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-4 text-xs text-muted-foreground">
            {analysis.repo_url && (
              <span className="max-w-full truncate">{analysis.repo_url}</span>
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
      </Link>
    </li>
  );
}

function statusFromStage(stage: AnalysisStage, currentStatus: string): string {
  if (stage === "completed" || stage === "failed") {
    return stage;
  }
  if (stage === "queued") {
    return currentStatus === "running" ? "running" : "queued";
  }
  return "running";
}
