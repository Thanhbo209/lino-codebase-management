"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { beginRepositoryAnalysis } from "@/lib/analysis/actions";
import { createClient } from "@/lib/supabase/client";

type AnalysisStage =
  | "queued"
  | "fetching"
  | "selecting"
  | "parsing"
  | "storing"
  | "completed"
  | "failed";

const STAGE_LABELS: Record<AnalysisStage, string> = {
  queued: "Queued",
  fetching: "Fetching repository",
  selecting: "Selecting commit",
  parsing: "Parsing source",
  storing: "Saving graph",
  completed: "Complete",
  failed: "Failed",
};

const VALID_STAGES = new Set<AnalysisStage>(Object.keys(STAGE_LABELS) as AnalysisStage[]);

export function RepositoryAnalysisProgress({
  analysisId,
  initialStage,
  initialMessage,
  initialStatus,
}: {
  analysisId: string;
  initialStage: AnalysisStage;
  initialMessage: string;
  initialStatus: string;
}) {
  const router = useRouter();
  const [stage, setStage] = useState<AnalysisStage>(initialStage);
  const [message, setMessage] = useState(initialMessage);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    let channel: ReturnType<ReturnType<typeof createClient>["channel"]> | null =
      null;
    let startRequested = false;
    const supabase = createClient();

    async function connect() {
      try {
        await supabase.realtime.setAuth();
        if (!active) {
          return;
        }

        channel = supabase
          .channel(`analysis:${analysisId}`, { config: { private: true } })
          .on("broadcast", { event: "stage_changed" }, (event) => {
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

            const nextStage = update.stage as AnalysisStage;
            setStage(nextStage);
            setMessage(update.message);
            if (nextStage === "completed" || nextStage === "failed") {
              router.refresh();
            }
          })
          .subscribe((status, error) => {
            if (!active) {
              return;
            }
            if (status === "SUBSCRIBED") {
              setConnectionError(null);
              if (initialStatus === "queued" && !startRequested) {
                startRequested = true;
                setStage("fetching");
                setMessage("Fetching public repository metadata.");
                void beginRepositoryAnalysis(analysisId).then((result) => {
                  if (active && result.error) {
                    setConnectionError(result.error);
                  }
                }).catch((error: unknown) => {
                  console.error("Unable to start the repository analysis.", error);
                  if (active) {
                    setConnectionError(
                      error instanceof Error
                        ? error.message
                        : "The analysis could not be started.",
                    );
                  }
                });
              }
            } else if (
              status === "CHANNEL_ERROR" ||
              status === "TIMED_OUT" ||
              status === "CLOSED"
            ) {
              setConnectionError(
                error?.message ?? "Live progress could not be connected.",
              );
            }
          });
      } catch (error) {
        if (active) {
          setConnectionError(
            error instanceof Error
              ? error.message
              : "Live progress could not be connected.",
          );
        }
      }
    }

    void connect();

    return () => {
      active = false;
      if (channel) {
        void supabase.removeChannel(channel).catch((error: unknown) => {
          console.error("Unable to close the analysis progress channel.", error);
        });
      }
    };
  }, [analysisId, initialStatus, retry, router]);

  return (
    <section
      aria-labelledby="analysis-progress-title"
      className="mx-auto w-full max-w-3xl space-y-6 p-4 sm:p-8"
    >
      <div className="space-y-2">
        <p className="text-sm font-medium text-primary">Repository pipeline</p>
        <h1 className="text-3xl font-semibold tracking-tight" id="analysis-progress-title">
          Analysis in progress
        </h1>
        <p className="text-sm text-muted-foreground">
          The repository is fetched and analyzed without cloning or requesting a GitHub token.
        </p>
      </div>

      <div
        aria-live="polite"
        className="rounded-2xl border border-border bg-card p-6 shadow-sm"
        role="status"
      >
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="size-2.5 animate-pulse rounded-full bg-primary"
          />
          <h2 className="font-semibold">{STAGE_LABELS[stage]}</h2>
        </div>
        <p className="mt-3 text-sm text-muted-foreground">{message}</p>
      </div>

      {connectionError && (
        <div
          className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"
          role="alert"
        >
          <p>{connectionError}</p>
          <button
            className="mt-3 rounded-sm border border-current px-3 py-1.5 font-medium hover:bg-destructive/10"
            onClick={() => {
              setConnectionError(null);
              setRetry((value) => value + 1);
            }}
            type="button"
          >
            Reconnect and retry
          </button>
        </div>
      )}
    </section>
  );
}
