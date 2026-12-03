"use server";

import { createHash } from "node:crypto";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { ACTIVE_WORKSPACE_COOKIE } from "@/lib/dashboard/workspaces";
import { isAnalysisStale } from "./status";
import {
  normalizeGitHubRepositoryUrl,
  type GitHubRepository,
} from "./github-repository";
import { runAnalysisPipeline } from "./run-analysis";

const repositoryUrlSchema = z
  .string()
  .trim()
  .min(1, "Enter a public GitHub repository URL.")
  .max(2048, "The repository URL is too long.");
const uuidSchema = z.string().uuid();

export type RepositoryActionState = {
  error?: string;
  attempt: number;
};

export async function createRepositoryAnalysis(
  previousState: RepositoryActionState,
  formData: FormData,
): Promise<RepositoryActionState> {
  const attempt = previousState.attempt + 1;
  const parsedUrl = repositoryUrlSchema.safeParse(formData.get("repository_url"));
  if (!parsedUrl.success) {
    return {
      error: parsedUrl.error.issues[0]?.message ?? "Enter a valid repository URL.",
      attempt,
    };
  }

  let repository: GitHubRepository;
  try {
    repository = normalizeGitHubRepositoryUrl(parsedUrl.data);
  } catch (error) {
    return { error: errorMessage(error), attempt };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user) {
    if (userError) {
      console.error("Unable to verify the user starting a repository analysis.", userError);
    }
    return { error: "Please sign in again before analyzing a repository.", attempt };
  }

  const workspaceId = await getActiveWorkspaceId(supabase);
  if (!workspaceId) {
    return {
      error: "Create or select a workspace before analyzing a repository.",
      attempt,
    };
  }

  let { data: project, error: projectError } = await supabase
    .from("projects")
    .select("id")
    .eq("workspace_id", workspaceId)
    .eq("repository_key", repository.key)
    .maybeSingle();

  if (projectError) {
    console.error("Unable to look up the repository project.", projectError);
    return { error: "The repository could not be opened. Please try again.", attempt };
  }

  if (!project) {
    const slug = projectSlug(repository);
    const { data: createdProject, error: createProjectError } = await supabase
      .from("projects")
      .insert({
        workspace_id: workspaceId,
        name: repository.name,
        slug,
        repo_url: repository.url,
        repository_key: repository.key,
      })
      .select("id")
      .maybeSingle();

    project = createdProject;
    projectError = createProjectError;

    if (projectError?.code === "23505") {
      const { data: racedProject, error: lookupError } = await supabase
        .from("projects")
        .select("id")
        .eq("workspace_id", workspaceId)
        .eq("repository_key", repository.key)
        .maybeSingle();

      if (lookupError) {
        console.error("Unable to load the concurrently created repository project.", lookupError);
        return { error: "The repository could not be opened. Please try again.", attempt };
      }
      project = racedProject;
      projectError = null;
    }
  }

  if (projectError || !project) {
    if (projectError) {
      console.error("Unable to create the repository project.", projectError);
    }
    return { error: "The repository could not be saved. Please try again.", attempt };
  }

  const analysisId = await createOrReuseAnalysis(
    supabase,
    workspaceId,
    project.id,
  );
  if (!analysisId) {
    return { error: "An analysis could not be started. Please try again.", attempt };
  }

  revalidatePath("/dashboard");
  redirect(`/dashboard/analyses/${analysisId}`);
}

export async function beginRepositoryAnalysis(
  analysisId: string,
): Promise<{ error?: string }> {
  const parsedId = uuidSchema.safeParse(analysisId);
  if (!parsedId.success) {
    return { error: "This analysis could not be started." };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user) {
    if (userError) {
      console.error("Unable to verify the user starting the analysis.", userError);
    }
    return { error: "Please sign in again before starting this analysis." };
  }

  const { data, error } = await supabase
    .from("analyses")
    .update({
      status: "running",
      stage: "fetching",
      stage_message: "Fetching public repository metadata.",
      started_at: new Date().toISOString(),
      heartbeat_at: new Date().toISOString(),
    })
    .eq("id", parsedId.data)
    .eq("status", "queued")
    .select("id")
    .maybeSingle();

  if (error) {
    console.error("Unable to claim the queued repository analysis.", error);
    return { error: "The analysis could not be started. Please try again." };
  }

  if (data) {
    after(async () => {
      await runAnalysisPipeline(supabase, parsedId.data);
    });
    return {};
  }

  const { data: current, error: currentError } = await supabase
    .from("analyses")
    .select("status")
    .eq("id", parsedId.data)
    .maybeSingle();

  if (currentError) {
    console.error("Unable to verify the repository analysis state.", currentError);
    return { error: "The analysis state could not be checked. Please refresh." };
  }
  if (current?.status === "running") {
    return {};
  }
  return { error: "This analysis is no longer waiting to start. Refresh the page." };
}

export async function rerunRepositoryAnalysis(
  analysisId: string,
): Promise<{ error?: string }> {
  const parsedId = uuidSchema.safeParse(analysisId);
  if (!parsedId.success) {
    return { error: "This analysis could not be found." };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user) {
    if (userError) {
      console.error("Unable to verify the user rerunning an analysis.", userError);
    }
    return { error: "Please sign in again before rerunning this analysis." };
  }

  const { data: analysis, error: analysisError } = await supabase
    .from("analyses")
    .select(
      "workspace_id, project_id, status, stage, heartbeat_at, started_at, created_at",
    )
    .eq("id", parsedId.data)
    .maybeSingle();

  if (analysisError) {
    console.error("Unable to load the analysis to rerun.", analysisError);
    return { error: "This analysis could not be loaded." };
  }
  if (!analysis) {
    return { error: "This analysis could not be found." };
  }

  const stale = isAnalysisStale(
    analysis.status,
    analysis.heartbeat_at,
    analysis.started_at,
    analysis.created_at,
  );
  if (
    stale &&
    (analysis.status === "queued" || analysis.status === "running")
  ) {
    let update = supabase
      .from("analyses")
      .update({
        status: "failed",
        stage: "failed",
        stage_message: "This run was marked stale before a new run was started.",
        failure_stage: analysis.stage,
        error_message: "The analysis stopped reporting progress and was rerun.",
        completed_at: new Date().toISOString(),
        heartbeat_at: new Date().toISOString(),
      })
      .eq("id", parsedId.data)
      .eq("status", analysis.status);

    if (analysis.status === "running" && analysis.heartbeat_at) {
      update = update.eq("heartbeat_at", analysis.heartbeat_at);
    } else if (analysis.started_at) {
      update = update.eq("started_at", analysis.started_at);
    } else {
      update = update.eq("created_at", analysis.created_at);
    }

    const { data: staleRun, error: staleError } = await update
      .select("id")
      .maybeSingle();
    if (staleError) {
      console.error("Unable to mark the abandoned analysis as stale.", staleError);
      return { error: "The stale analysis could not be closed. Please try again." };
    }
    if (!staleRun) {
      return {
        error: "This analysis has reported progress recently. Refresh before rerunning.",
      };
    }
  }

  const analysisIdToOpen = await createOrReuseAnalysis(
    supabase,
    analysis.workspace_id,
    analysis.project_id,
    true,
  );
  if (!analysisIdToOpen) {
    return { error: "A new analysis could not be started. Please try again." };
  }

  revalidatePath("/dashboard");
  redirect(`/dashboard/analyses/${analysisIdToOpen}`);
}

async function createOrReuseAnalysis(
  supabase: Awaited<ReturnType<typeof createClient>>,
  workspaceId: string,
  projectId: string,
  forceNew = false,
): Promise<string | null> {
  const { data: analyses, error: listError } = await supabase
    .from("analyses")
    .select("id, status")
    .eq("workspace_id", workspaceId)
    .eq("project_id", projectId)
    .order("created_at", { ascending: false })
    .limit(1);

  if (listError) {
    console.error("Unable to check for an existing repository analysis.", listError);
    return null;
  }

  const latest = analyses?.[0];
  if (latest && (!forceNew || latest.status === "queued" || latest.status === "running")) {
    return latest.id;
  }

  const { data: created, error: createError } = await supabase
    .from("analyses")
    .insert({
      workspace_id: workspaceId,
      project_id: projectId,
      status: "queued",
      stage: "queued",
      stage_message: "Waiting to start.",
    })
    .select("id")
    .maybeSingle();

  if (created) {
    return created.id;
  }
  if (createError?.code === "23505") {
    const { data: active, error: activeError } = await supabase
      .from("analyses")
      .select("id")
      .eq("workspace_id", workspaceId)
      .eq("project_id", projectId)
      .in("status", ["queued", "running"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!activeError && active) {
      return active.id;
    }
    if (activeError) {
      console.error("Unable to load the concurrently started analysis.", activeError);
    }
  }

  if (createError) {
    console.error("Unable to create the repository analysis.", createError);
  }
  return null;
}

async function getActiveWorkspaceId(
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<string | null> {
  const cookieStore = await cookies();
  const requestedId = cookieStore.get(ACTIVE_WORKSPACE_COOKIE)?.value;
  const { data: workspaces, error } = await supabase
    .from("workspaces")
    .select("id, is_personal, created_at")
    .order("is_personal", { ascending: false })
    .order("created_at", { ascending: true });

  if (error) {
    console.error("Unable to load workspaces for repository analysis.", error);
    return null;
  }

  return (
    workspaces?.find((workspace) => workspace.id === requestedId)?.id ??
    workspaces?.find((workspace) => workspace.is_personal)?.id ??
    workspaces?.[0]?.id ??
    null
  );
}

function projectSlug(repository: GitHubRepository): string {
  const label = `${repository.owner}-${repository.name}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  const suffix = createHash("sha256").update(repository.key).digest("hex").slice(0, 10);
  return `${label || "repository"}-${suffix}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The repository URL is invalid.";
}
