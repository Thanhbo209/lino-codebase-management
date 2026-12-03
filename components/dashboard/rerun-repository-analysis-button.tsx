"use client";

import { useActionState } from "react";
import { rerunRepositoryAnalysis } from "@/lib/analysis/actions";

export function RerunRepositoryAnalysisButton({
  analysisId,
  compact = false,
}: {
  analysisId: string;
  compact?: boolean;
}) {
  const [state, action, pending] = useActionState(
    async () => rerunRepositoryAnalysis(analysisId),
    {},
  );

  return (
    <form action={action} className="space-y-3">
      <button
        className={`inline-flex items-center justify-center rounded-md bg-primary font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50 ${
          compact ? "h-8 px-3 text-xs" : "h-10 px-4 text-sm"
        }`}
        disabled={pending}
        type="submit"
      >
        {pending ? "Starting..." : compact ? "Run again" : "Run analysis again"}
      </button>
      {state.error && (
        <p className="text-sm text-destructive" role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}
