"use client";

import { useActionState, useState } from "react";
import { createRepositoryAnalysis } from "@/lib/analysis/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function RepositoryAnalysisForm() {
  const [state, formAction, pending] = useActionState(
    createRepositoryAnalysis,
    { attempt: 0 },
  );
  const [repositoryUrl, setRepositoryUrl] = useState("");
  const [dismissedAttempt, setDismissedAttempt] = useState(-1);

  return (
    <form
      action={formAction}
      className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6"
      onSubmit={() => setDismissedAttempt(state.attempt)}
    >
      <label className="block text-sm font-medium" htmlFor="repository-url">
        Public GitHub repository
      </label>
      <p className="mt-1 text-sm text-muted-foreground">
        Paste a repository URL to build its dependency map. No GitHub token is requested.
      </p>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row">
        <Input
          autoComplete="url"
          disabled={pending}
          id="repository-url"
          maxLength={2048}
          name="repository_url"
          onChange={(event) => {
            setRepositoryUrl(event.currentTarget.value);
            setDismissedAttempt(state.attempt);
          }}
          placeholder="https://github.com/owner/repository"
          required
          type="url"
          value={repositoryUrl}
        />
        <Button className="shrink-0" disabled={pending} type="submit">
          {pending ? "Starting analysis..." : "Analyze repository"}
        </Button>
      </div>
      {state.error && state.attempt !== dismissedAttempt && !pending && (
        <p className="mt-3 text-sm text-destructive" role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}
