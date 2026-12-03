"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { parseRepositoryParseResult } from "@/lib/parser/result-io";
import type { RepositoryParseResult } from "@/lib/parser/types";
import { createSupabaseAiCache } from "./cache";
import {
  classifyUnidentifiedFileRole,
  explainFile,
  explainFolder,
  type AllowedAiRole,
  type ExplanationResult,
} from "./explain";

const explainRequestSchema = z.object({
  analysisId: z.string().uuid(),
  targetType: z.enum(["file", "folder"]),
  targetPath: z.string().min(1).max(2048),
});

export type ExplainActionResponse =
  | { ok: true; data: ExplanationResult }
  | { ok: false; error: string };

export async function explainRepositoryTargetAction(input: {
  analysisId: string;
  targetType: "file" | "folder";
  targetPath: string;
}): Promise<ExplainActionResponse> {
  const parsedInput = explainRequestSchema.safeParse(input);
  if (!parsedInput.success) {
    return {
      ok: false,
      error: "Invalid explanation request.",
    };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user) {
    return {
      ok: false,
      error: "Please sign in again before requesting an explanation.",
    };
  }

  const { data: analysis, error: analysisError } = await supabase
    .from("analyses")
    .select(
      "id, workspace_id, status, commit_sha, parser_format_version, parse_result, projects(repo_url)",
    )
    .eq("id", parsedInput.data.analysisId)
    .maybeSingle();

  if (analysisError || !analysis || analysis.status !== "completed") {
    return {
      ok: false,
      error: "Completed analysis not found.",
    };
  }

  let result: RepositoryParseResult;
  try {
    result = parseRepositoryParseResult(analysis.parse_result);
  } catch {
    return {
      ok: false,
      error: "Stored analysis result could not be read.",
    };
  }

  const project = Array.isArray(analysis.projects)
    ? analysis.projects[0]
    : analysis.projects;
  const repoUrl = project?.repo_url ?? null;
  const commitSha = analysis.commit_sha ?? null;
  const cache = createSupabaseAiCache(supabase);

  try {
    if (parsedInput.data.targetType === "file") {
      const file = result.files.find(
        (entry) => entry.path === parsedInput.data.targetPath,
      );
      if (!file) {
        return {
          ok: false,
          error: `File "${parsedInput.data.targetPath}" was not found in this analysis.`,
        };
      }

      const dependencies = [
        ...new Set(
          result.edges
            .filter((edge) => edge.sourceFile === file.path)
            .map((edge) => edge.targetFile),
        ),
      ].sort();
      const dependents = [
        ...new Set(
          result.edges
            .filter((edge) => edge.targetFile === file.path)
            .map((edge) => edge.sourceFile),
        ),
      ].sort();
      const currentRole =
        result.fileRoles.find((entry) => entry.filePath === file.path)?.role ??
        "Source files";

      const data = await explainFile({
        workspaceId: analysis.workspace_id,
        cache,
        result,
        file,
        dependencies,
        dependents,
        currentRole,
        repoUrl,
        commitSha,
      });

      return { ok: true, data };
    }

    const folderPath = parsedInput.data.targetPath;
    const folderFiles = result.files.filter((file) => {
      if (folderPath === ".") {
        return file.folder === ".";
      }
      return (
        file.folder === folderPath || file.folder.startsWith(`${folderPath}/`)
      );
    });

    if (folderFiles.length === 0) {
      return {
        ok: false,
        error: `Folder "${folderPath}" has no files in this analysis.`,
      };
    }

    const folderFilePaths = new Set(folderFiles.map((file) => file.path));
    const incomingImporters = [
      ...new Set(
        result.edges
          .filter(
            (edge) =>
              folderFilePaths.has(edge.targetFile) &&
              !folderFilePaths.has(edge.sourceFile),
          )
          .map((edge) => edge.sourceFile),
      ),
    ].sort();
    const outgoingTargets = [
      ...new Set(
        result.edges
          .filter(
            (edge) =>
              folderFilePaths.has(edge.sourceFile) &&
              !folderFilePaths.has(edge.targetFile),
          )
          .map((edge) => edge.targetFile),
      ),
    ].sort();

    const data = await explainFolder({
      workspaceId: analysis.workspace_id,
      cache,
      result,
      folderPath,
      files: folderFiles,
      incomingImporters,
      outgoingTargets,
      repoUrl,
      commitSha,
    });

    return { ok: true, data };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Unable to generate explanation.",
    };
  }
}

export type ClassifyRoleActionResponse =
  | { ok: true; role: AllowedAiRole; cached: boolean }
  | { ok: false; error: string };

export async function classifyFileRoleAction(input: {
  analysisId: string;
  filePath: string;
}): Promise<ClassifyRoleActionResponse> {
  const parsed = z
    .object({
      analysisId: z.string().uuid(),
      filePath: z.string().min(1).max(2048),
    })
    .safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Invalid role classification request." };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user) {
    return { ok: false, error: "Please sign in again." };
  }

  const { data: analysis } = await supabase
    .from("analyses")
    .select("id, workspace_id, status, parse_result")
    .eq("id", parsed.data.analysisId)
    .maybeSingle();

  if (!analysis || analysis.status !== "completed") {
    return { ok: false, error: "Completed analysis not found." };
  }

  let result: RepositoryParseResult;
  try {
    result = parseRepositoryParseResult(analysis.parse_result);
  } catch {
    return { ok: false, error: "Invalid analysis result." };
  }

  const file = result.files.find((entry) => entry.path === parsed.data.filePath);
  if (!file) {
    return { ok: false, error: "File not found in analysis." };
  }

  const dependencies = [
    ...new Set(
      result.edges
        .filter((edge) => edge.sourceFile === file.path)
        .map((edge) => edge.targetFile),
    ),
  ].sort();
  const dependents = [
    ...new Set(
      result.edges
        .filter((edge) => edge.targetFile === file.path)
        .map((edge) => edge.sourceFile),
    ),
  ].sort();

  try {
    const classified = await classifyUnidentifiedFileRole({
      workspaceId: analysis.workspace_id,
      cache: createSupabaseAiCache(supabase),
      file,
      dependencies,
      dependents,
    });
    return {
      ok: true,
      role: classified.role,
      cached: classified.cached,
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Unable to classify file role.",
    };
  }
}
