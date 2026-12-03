import "server-only";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  extractRepositoryArchive,
  fetchBranchCommit,
  fetchRepositoryArchive,
  fetchRepositoryDefaultBranch,
  normalizeGitHubRepositoryUrl,
} from "./github-repository";
import { parseRepository } from "../parser/repository-parser";
import { parseRepositoryParseResult } from "../parser/result-io";
import type { RepositoryParseResult } from "../parser/types";

type AnalysisStage =
  | "fetching"
  | "selecting"
  | "parsing"
  | "storing"
  | "completed"
  | "failed";

const INSERT_BATCH_SIZE = 500;
const MAX_PARSER_RESULT_BYTES = 20 * 1024 * 1024;
const HEARTBEAT_INTERVAL_MS = 30_000;

export async function runAnalysisPipeline(
  supabase: SupabaseClient,
  analysisId: string,
): Promise<void> {
  let currentStage: AnalysisStage = "fetching";
  let workspaceId: string | null = null;
  let tempRoot: string | null = null;
  let heartbeat: NodeJS.Timeout | null = null;

  try {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), "lino-analysis-"));
    heartbeat = setInterval(() => {
      void supabase
        .from("analyses")
        .update({ heartbeat_at: new Date().toISOString() })
        .eq("id", analysisId)
        .eq("status", "running")
        .then(({ error }) => {
          if (error) {
            console.error("Unable to refresh the analysis heartbeat.", error);
          }
        }, (error: unknown) => {
          console.error("Unable to refresh the analysis heartbeat.", error);
        });
    }, HEARTBEAT_INTERVAL_MS);
    heartbeat.unref();

    const { data: analysis, error: analysisError } = await supabase
      .from("analyses")
      .select("id, workspace_id, project_id, projects(name, repo_url)")
      .eq("id", analysisId)
      .maybeSingle();

    if (analysisError) {
      throw new Error(`Unable to load the analysis: ${analysisError.message}`);
    }
    if (!analysis) {
      throw new Error("The analysis could not be found in the active workspace.");
    }
    workspaceId = analysis.workspace_id;
    if (typeof workspaceId !== "string") {
      throw new Error("The analysis is missing its workspace.");
    }

    const project = Array.isArray(analysis.projects)
      ? analysis.projects[0]
      : analysis.projects;
    if (!project || typeof project.repo_url !== "string") {
      throw new Error("The repository URL is missing from this analysis.");
    }

    const repository = normalizeGitHubRepositoryUrl(project.repo_url);
    await updateStage(
      supabase,
      analysisId,
      "fetching",
      "Fetching public repository metadata.",
    );
    const defaultBranch = await fetchRepositoryDefaultBranch(repository);

    currentStage = "selecting";
    await updateStage(
      supabase,
      analysisId,
      currentStage,
      `Selecting the latest commit on ${defaultBranch}.`,
    );
    const commitSha = await fetchBranchCommit(repository, defaultBranch);
    const { data: commitAnalysis, error: commitError } = await supabase
      .from("analyses")
      .update({ commit_sha: commitSha })
      .eq("id", analysisId)
      .eq("status", "running")
      .select("id")
      .maybeSingle();
    if (commitError) {
      throw new Error(`Unable to record the selected commit: ${commitError.message}`);
    }
    if (!commitAnalysis) {
      throw new Error("The analysis stopped before its selected commit could be recorded.");
    }

    currentStage = "fetching";
    await updateStage(
      supabase,
      analysisId,
      currentStage,
      "Downloading the archive for the selected commit.",
    );
    const archive = await fetchRepositoryArchive(repository, commitSha);
    await extractRepositoryArchive(archive, tempRoot);

    currentStage = "parsing";
    await updateStage(
      supabase,
      analysisId,
      currentStage,
      "Parsing source files and resolving imports.",
    );
    const parsed = await parseRepository(tempRoot);
    const result = parseRepositoryParseResult({
      ...parsed,
      rootPath: `${repository.owner}/${repository.name}`,
    });
    const serializedResult = JSON.stringify(result);
    if (Buffer.byteLength(serializedResult, "utf8") > MAX_PARSER_RESULT_BYTES) {
      throw new Error("The parsed repository result is too large to store safely.");
    }

    currentStage = "storing";
    await updateStage(
      supabase,
      analysisId,
      currentStage,
      "Saving files, dependency edges, and parser results.",
    );
    await storeGraphRows(supabase, workspaceId, analysisId, result);

    const summary = `Found ${result.summary.filesFound} source files and ${result.summary.edgeCount} internal dependencies.`;
    const { data: completedAnalysis, error: completionError } = await supabase
      .from("analyses")
      .update({
        status: "completed",
        stage: "completed",
        stage_message: "Repository analysis is complete.",
        heartbeat_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
        summary,
        parser_format_version: result.formatVersion,
        parse_result: result,
      })
      .eq("id", analysisId)
      .eq("status", "running")
      .select("id")
      .maybeSingle();

    if (completionError) {
      throw new Error(`Unable to complete the analysis: ${completionError.message}`);
    }
    if (!completedAnalysis) {
      throw new Error("The analysis stopped before its results could be saved.");
    }
  } catch (error) {
    const rawMessage = errorMessage(error);
    const message = (tempRoot
      ? rawMessage.split(tempRoot).join("repository source")
      : rawMessage
    ).slice(0, 2_000);
    console.error(`Repository analysis failed during ${currentStage}.`, error);

    let failedAnalysisRecorded = false;
    try {
      const { data: failedAnalysis, error: failureError } = await supabase
        .from("analyses")
        .update({
          status: "failed",
          stage: "failed",
          stage_message: `Failed during ${currentStage}: ${message}`,
          failure_stage: currentStage,
          error_message: message,
          heartbeat_at: new Date().toISOString(),
          completed_at: new Date().toISOString(),
        })
        .eq("id", analysisId)
        .eq("status", "running")
        .select("id")
        .maybeSingle();

      if (failureError) {
        console.error("Unable to record the failed analysis state.", failureError);
      } else if (!failedAnalysis) {
        console.error("Unable to record the failed analysis state because the analysis row is no longer running.");
      } else {
        failedAnalysisRecorded = true;
      }
    } catch (failureWriteError) {
      console.error("Unable to record the failed analysis state.", failureWriteError);
    }

    if (workspaceId) {
      let cleanupAllowed = failedAnalysisRecorded;
      if (!cleanupAllowed) {
        const { data: currentAnalysis, error: statusError } = await supabase
          .from("analyses")
          .select("status")
          .eq("id", analysisId)
          .maybeSingle();

        if (statusError) {
          console.error("Unable to determine whether failed analysis rows can be removed.", statusError);
        } else {
          cleanupAllowed = currentAnalysis?.status !== "completed";
        }
      }

      if (cleanupAllowed) {
        try {
          await removePartialGraphRows(supabase, workspaceId, analysisId);
        } catch (cleanupError) {
          console.error("Unable to remove partial repository graph rows after analysis failure.", cleanupError);
        }
      }
    }
  } finally {
    if (heartbeat) {
      clearInterval(heartbeat);
    }
    if (tempRoot) {
      try {
        await rm(tempRoot, { recursive: true, force: true });
      } catch (error) {
        console.error("Unable to remove the temporary repository archive.", error);
      }
    }
  }
}

async function updateStage(
  supabase: SupabaseClient,
  analysisId: string,
  stage: AnalysisStage,
  message: string,
): Promise<void> {
  const { data, error } = await supabase
    .from("analyses")
    .update({
      stage,
      stage_message: message,
      heartbeat_at: new Date().toISOString(),
    })
    .eq("id", analysisId)
    .eq("status", "running")
    .select("id")
    .maybeSingle();

  if (error) {
    throw new Error(`Unable to update analysis progress: ${error.message}`);
  }
  if (!data) {
    throw new Error("The analysis stopped before its progress could be updated.");
  }
}

async function storeGraphRows(
  supabase: SupabaseClient,
  workspaceId: string,
  analysisId: string,
  result: RepositoryParseResult,
): Promise<void> {
  const fileIds = new Map<string, string>();

  for (
    let offset = 0;
    offset < result.files.length;
    offset += INSERT_BATCH_SIZE
  ) {
    const batch = result.files.slice(offset, offset + INSERT_BATCH_SIZE);
    const { data, error } = await supabase
      .from("files")
      .insert(
        batch.map((file) => ({
          workspace_id: workspaceId,
          analysis_id: analysisId,
          path: file.path,
          language: languageForExtension(file.extension),
          line_count: file.lineCount ?? 0,
        })),
      )
      .select("id, path");

    if (error) {
      throw new Error(`Unable to store repository files: ${error.message}`);
    }
    if (!data || data.length !== batch.length) {
      throw new Error("The database did not return every stored repository file.");
    }

    for (const file of data) {
      fileIds.set(file.path, file.id);
    }
  }

  for (
    let offset = 0;
    offset < result.fileRoles.length;
    offset += INSERT_BATCH_SIZE
  ) {
    const batch = result.fileRoles.slice(offset, offset + INSERT_BATCH_SIZE);
    const { error } = await supabase.from("file_roles").insert(
      batch.map((role) => {
        const fileId = fileIds.get(role.filePath);
        if (!fileId) {
          throw new Error("A file role refers to a file that was not stored.");
        }
        return {
          workspace_id: workspaceId,
          analysis_id: analysisId,
          file_id: fileId,
          role: role.role,
          confidence: 1,
        };
      }),
    );

    if (error) {
      throw new Error(`Unable to store repository file roles: ${error.message}`);
    }
  }

  for (
    let offset = 0;
    offset < result.routes.length;
    offset += INSERT_BATCH_SIZE
  ) {
    const batch = result.routes.slice(offset, offset + INSERT_BATCH_SIZE);
    const { error } = await supabase.from("routes").insert(
      batch.map((route) => {
        const fileId = fileIds.get(route.filePath);
        if (!fileId) {
          throw new Error("A route refers to a file that was not stored.");
        }
        return {
          workspace_id: workspaceId,
          analysis_id: analysisId,
          file_id: fileId,
          method: route.method,
          path: route.path,
          handler_name: route.handlerName,
        };
      }),
    );

    if (error) {
      throw new Error(`Unable to store repository routes: ${error.message}`);
    }
  }

  for (let offset = 0; offset < result.edges.length; offset += INSERT_BATCH_SIZE) {
    const batch = result.edges.slice(offset, offset + INSERT_BATCH_SIZE);
    const { error } = await supabase.from("edges").insert(
      batch.map((edge) => {
        const sourceFileId = fileIds.get(edge.sourceFile);
        const targetFileId = fileIds.get(edge.targetFile);
        if (!sourceFileId || !targetFileId) {
          throw new Error("A dependency edge refers to a file that was not stored.");
        }

        return {
          workspace_id: workspaceId,
          analysis_id: analysisId,
          source_file_id: sourceFileId,
          target_file_id: targetFileId,
          edge_type: edge.kind,
        };
      }),
    );

    if (error) {
      throw new Error(`Unable to store repository dependency edges: ${error.message}`);
    }
  }
}

async function removePartialGraphRows(
  supabase: SupabaseClient,
  workspaceId: string,
  analysisId: string,
): Promise<void> {
  const tables = ["routes", "edges", "file_roles", "files"] as const;
  const failures: string[] = [];
  for (const table of tables) {
    const { error } = await supabase
      .from(table)
      .delete()
      .eq("workspace_id", workspaceId)
      .eq("analysis_id", analysisId);
    if (error) {
      failures.push(`${table}: ${error.message}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(`Graph row cleanup failed (${failures.join("; ")}).`);
  }
}

function languageForExtension(extension: string): string {
  return [".ts", ".tsx", ".mts", ".cts"].includes(extension)
    ? "typescript"
    : "javascript";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "An unexpected error occurred.";
}
