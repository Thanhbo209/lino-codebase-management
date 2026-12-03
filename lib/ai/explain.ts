import { createHash } from "node:crypto";
import { normalizeGitHubRepositoryUrl } from "@/lib/analysis/github-repository";
import type { ParsedFile, RepositoryParseResult } from "@/lib/parser/types";
import {
  EXPLANATION_MODEL,
  ROLE_CLASSIFICATION_MODEL,
  runAiCall,
} from "./client";
import type { AiCacheStore } from "./cache";

/**
 * Strictly non-structural roles allowed for AI classification.
 * Structural/routable roles (page, route, controller) are owned exclusively
 * by framework adapters and conventions and must never be returned here.
 */
export const ALLOWED_AI_ROLES = [
  "service",
  "repository",
  "model",
  "util",
  "config",
  "component",
  "hook",
] as const;

export type AllowedAiRole = (typeof ALLOWED_AI_ROLES)[number];

const ALLOWED_AI_ROLE_SET = new Set<string>(ALLOWED_AI_ROLES);
const MAX_SOURCE_CHARS = 6000;
const GITHUB_FETCH_TIMEOUT_MS = 3500;

export interface StalenessInfo {
  stale: boolean;
  fileChanged: boolean;
  repoMoved: boolean;
  latestCommitSha: string | null;
  reason: string | null;
}

export interface ExplanationResult {
  targetType: "file" | "folder";
  targetPath: string;
  explanation: string;
  cached: boolean;
  model: string;
  assignedRole: AllowedAiRole | null;
  staleness: StalenessInfo;
}

export function sha256Hex(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

export function computeFileExplanationHash(params: {
  file: ParsedFile;
  dependencies: readonly string[];
  dependents: readonly string[];
}): string {
  return sha256Hex(
    JSON.stringify({
      v: 1,
      path: params.file.path,
      sha256: params.file.sha256,
      dependencies: [...params.dependencies].sort(),
      dependents: [...params.dependents].sort(),
    }),
  );
}

export function computeFolderExplanationHash(params: {
  folderPath: string;
  files: readonly ParsedFile[];
  incomingImporters: readonly string[];
  outgoingTargets: readonly string[];
}): string {
  return sha256Hex(
    JSON.stringify({
      v: 1,
      folderPath: params.folderPath,
      files: params.files
        .map((file) => [file.path, file.sha256, file.fanIn, file.fanOut])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      incomingImporters: [...params.incomingImporters].sort(),
      outgoingTargets: [...params.outgoingTargets].sort(),
    }),
  );
}

export function computeRoleClassificationHash(params: {
  file: ParsedFile;
  dependencies: readonly string[];
  dependents: readonly string[];
}): string {
  return sha256Hex(
    JSON.stringify({
      v: 1,
      path: params.file.path,
      sha256: params.file.sha256,
      exports: params.file.exports ?? [],
      dependencies: [...params.dependencies].sort(),
      dependents: [...params.dependents].sort(),
    }),
  );
}

export function parseAllowedAiRole(rawText: string): AllowedAiRole {
  const trimmed = rawText.trim();
  try {
    const parsed = JSON.parse(trimmed) as { role?: unknown };
    if (typeof parsed.role === "string") {
      const candidate = parsed.role.trim().toLowerCase();
      if (ALLOWED_AI_ROLE_SET.has(candidate)) {
        return candidate as AllowedAiRole;
      }
    }
  } catch {
    const lower = trimmed.toLowerCase();
    for (const role of ALLOWED_AI_ROLES) {
      if (new RegExp(`\\b${role}\\b`).test(lower)) {
        return role;
      }
    }
  }

  return "util";
}

export async function checkTargetStaleness(params: {
  repoUrl: string | null;
  commitSha: string | null;
  targetType: "file" | "folder";
  file: ParsedFile | null;
  fetchImpl?: typeof fetch;
}): Promise<StalenessInfo> {
  const fetchImpl = params.fetchImpl ?? fetch;
  if (!params.repoUrl || !params.commitSha) {
    return {
      stale: false,
      fileChanged: false,
      repoMoved: false,
      latestCommitSha: null,
      reason: null,
    };
  }

  let owner: string;
  let repo: string;
  try {
    const normalized = normalizeGitHubRepositoryUrl(params.repoUrl);
    owner = normalized.owner;
    repo = normalized.name;
  } catch {
    return {
      stale: false,
      fileChanged: false,
      repoMoved: false,
      latestCommitSha: null,
      reason: null,
    };
  }

  let latestCommitSha: string | null = null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GITHUB_FETCH_TIMEOUT_MS);
    const commitsRes = await fetchImpl(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits?per_page=1`,
      {
        headers: {
          accept: "application/vnd.github+json",
          "user-agent": "lino-repository-analyzer",
        },
        signal: controller.signal,
      },
    ).finally(() => clearTimeout(timer));

    if (commitsRes.ok) {
      const commits = (await commitsRes.json()) as Array<{ sha?: string }>;
      latestCommitSha = commits[0]?.sha ?? null;
    }
  } catch {
    // Ignore transient GitHub network errors during staleness check.
  }

  const repoMoved =
    Boolean(latestCommitSha) && latestCommitSha !== params.commitSha;

  let fileChanged = false;
  if (params.targetType === "file" && params.file?.sha256) {
    const refToCheck = latestCommitSha ?? params.commitSha;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), GITHUB_FETCH_TIMEOUT_MS);
      const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(refToCheck)}/${params.file.path}`;
      const rawRes = await fetchImpl(rawUrl, {
        headers: { "user-agent": "lino-repository-analyzer" },
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));

      if (rawRes.status === 404) {
        fileChanged = true;
      } else if (rawRes.ok) {
        const buffer = Buffer.from(await rawRes.arrayBuffer());
        const currentHash = sha256Hex(buffer);
        if (currentHash !== params.file.sha256) {
          fileChanged = true;
        }
      }
    } catch {
      // Ignore transient GitHub fetch errors.
    }
  }

  const stale = fileChanged || repoMoved;
  let reason: string | null = null;
  if (fileChanged && repoMoved) {
    reason =
      "This file has changed in the repository since the analysed commit.";
  } else if (fileChanged) {
    reason = "This file's contents no longer match the analysed version.";
  } else if (repoMoved && latestCommitSha) {
    reason = `The repository has moved to commit ${latestCommitSha.slice(0, 7)} since this analysis (${params.commitSha.slice(0, 7)}).`;
  }

  return {
    stale,
    fileChanged,
    repoMoved,
    latestCommitSha,
    reason,
  };
}

async function fetchRawFileSnippet(params: {
  repoUrl: string | null;
  commitSha: string | null;
  filePath: string;
  fetchImpl?: typeof fetch;
}): Promise<string | null> {
  if (!params.repoUrl || !params.commitSha) {
    return null;
  }

  try {
    const { owner, name: repo } = normalizeGitHubRepositoryUrl(params.repoUrl);
    const fetchImpl = params.fetchImpl ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GITHUB_FETCH_TIMEOUT_MS);
    const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(params.commitSha)}/${params.filePath}`;
    const response = await fetchImpl(rawUrl, {
      headers: { "user-agent": "lino-repository-analyzer" },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    if (!response.ok) {
      return null;
    }

    const text = await response.text();
    return text.length > MAX_SOURCE_CHARS
      ? `${text.slice(0, MAX_SOURCE_CHARS)}\n// ...truncated`
      : text;
  } catch {
    return null;
  }
}

export async function classifyUnidentifiedFileRole(params: {
  workspaceId: string;
  cache: AiCacheStore;
  file: ParsedFile;
  dependencies: readonly string[];
  dependents: readonly string[];
  sourceSnippet?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<{
  role: AllowedAiRole;
  cached: boolean;
  model: string;
}> {
  const contentHash = computeRoleClassificationHash({
    file: params.file,
    dependencies: params.dependencies,
    dependents: params.dependents,
  });

  const result = await runAiCall<AllowedAiRole>({
    model: ROLE_CLASSIFICATION_MODEL,
    fetchImpl: params.fetchImpl,
    readCache: async () => {
      const hit = await params.cache.get({
        workspaceId: params.workspaceId,
        cacheKind: "role_classification",
        contentHash,
        model: ROLE_CLASSIFICATION_MODEL,
      });
      return hit && ALLOWED_AI_ROLE_SET.has(hit)
        ? (hit as AllowedAiRole)
        : null;
    },
    writeCache: async (role) => {
      await params.cache.set({
        workspaceId: params.workspaceId,
        cacheKind: "role_classification",
        contentHash,
        model: ROLE_CLASSIFICATION_MODEL,
        targetPath: params.file.path,
        resultText: role,
      });
    },
    buildPrompt: async () => ({
      systemInstruction: [
        "Classify the software file into exactly one non-structural role.",
        `Allowed roles: ${ALLOWED_AI_ROLES.join(", ")}.`,
        "Never output structural/routable roles such as page, route, or controller.",
        'Respond strictly with JSON: {"role": "<one_of_allowed_roles>"}.',
      ].join(" "),
      userPrompt: [
        `File path: ${params.file.path}`,
        `Line count: ${params.file.lineCount ?? "unknown"}`,
        `Exports: ${params.file.exports?.join(", ") || "none recorded"}`,
        `Imports (internal): ${params.dependencies.join(", ") || "none"}`,
        `Imported by (internal): ${params.dependents.join(", ") || "none"}`,
        params.sourceSnippet
          ? `\nSource snippet:\n${params.sourceSnippet}`
          : "",
      ].join("\n"),
      temperature: 0,
      responseMimeType: "application/json",
    }),
    parseResponse: parseAllowedAiRole,
  });

  return {
    role: result.value,
    cached: result.cached,
    model: result.model,
  };
}

export async function explainFile(params: {
  workspaceId: string;
  cache: AiCacheStore;
  result: RepositoryParseResult;
  file: ParsedFile;
  dependencies: readonly string[];
  dependents: readonly string[];
  currentRole: string;
  repoUrl: string | null;
  commitSha: string | null;
  fetchImpl?: typeof fetch;
}): Promise<ExplanationResult> {
  const contentHash = computeFileExplanationHash({
    file: params.file,
    dependencies: params.dependencies,
    dependents: params.dependents,
  });

  let snippetCache: string | null | undefined;
  const loadSnippet = async () => {
    if (snippetCache === undefined) {
      snippetCache = await fetchRawFileSnippet({
        repoUrl: params.repoUrl,
        commitSha: params.commitSha,
        filePath: params.file.path,
        fetchImpl: params.fetchImpl,
      });
    }
    return snippetCache;
  };

  const [aiCall, staleness] = await Promise.all([
    runAiCall<string>({
      model: EXPLANATION_MODEL,
      fetchImpl: params.fetchImpl,
      readCache: async () =>
        params.cache.get({
          workspaceId: params.workspaceId,
          cacheKind: "file_explanation",
          contentHash,
          model: EXPLANATION_MODEL,
        }),
      writeCache: async (explanation) =>
        params.cache.set({
          workspaceId: params.workspaceId,
          cacheKind: "file_explanation",
          contentHash,
          model: EXPLANATION_MODEL,
          targetPath: params.file.path,
          resultText: explanation,
        }),
      buildPrompt: async () => {
        const snippet = await loadSnippet();
        return {
          systemInstruction: [
            "You explain a single source file in a codebase using ONLY the exact file path and its verified neighbour lists provided to you.",
            "Do NOT invent or infer any file paths or connections that were not handed to you.",
            "Formatting rules (strict):",
            "- Permit ONLY inline code (`path/or/symbol`), unordered bullets (- item), and **bold**.",
            "- NEVER use headings (#, ##, ###) or numbered lists.",
            "- Write 1-2 concise paragraphs (and optional short bullets) explaining what the file does in the context of the files it imports and the files importing it.",
          ].join("\n"),
          userPrompt: [
            `Framework: ${params.result.adapter}`,
            `Target file: ${params.file.path}`,
            `Assigned role: ${params.currentRole}`,
            `Exports: ${params.file.exports?.join(", ") || "not listed"}`,
            `Files this file imports (${params.dependencies.length}):`,
            params.dependencies.length > 0
              ? params.dependencies.map((dep) => `- ${dep}`).join("\n")
              : "- none",
            `Files importing this file (${params.dependents.length}):`,
            params.dependents.length > 0
              ? params.dependents.map((dep) => `- ${dep}`).join("\n")
              : "- none",
            snippet ? `\nSource snippet:\n${snippet}` : "",
          ].join("\n"),
          temperature: 0.2,
          responseMimeType: "text/plain",
        };
      },
      parseResponse: (text) => text.trim(),
    }),
    checkTargetStaleness({
      repoUrl: params.repoUrl,
      commitSha: params.commitSha,
      targetType: "file",
      file: params.file,
      fetchImpl: params.fetchImpl,
    }),
  ]);

  let assignedRole: AllowedAiRole | null = null;
  if (params.currentRole === "Source files") {
    const roleResult = await classifyUnidentifiedFileRole({
      workspaceId: params.workspaceId,
      cache: params.cache,
      file: params.file,
      dependencies: params.dependencies,
      dependents: params.dependents,
      sourceSnippet: await loadSnippet().catch(() => null),
      fetchImpl: params.fetchImpl,
    });
    assignedRole = roleResult.role;
  }

  return {
    targetType: "file",
    targetPath: params.file.path,
    explanation: aiCall.value,
    cached: aiCall.cached,
    model: aiCall.model,
    assignedRole,
    staleness,
  };
}

export async function explainFolder(params: {
  workspaceId: string;
  cache: AiCacheStore;
  result: RepositoryParseResult;
  folderPath: string;
  files: readonly ParsedFile[];
  incomingImporters: readonly string[];
  outgoingTargets: readonly string[];
  repoUrl: string | null;
  commitSha: string | null;
  fetchImpl?: typeof fetch;
}): Promise<ExplanationResult> {
  const contentHash = computeFolderExplanationHash({
    folderPath: params.folderPath,
    files: params.files,
    incomingImporters: params.incomingImporters,
    outgoingTargets: params.outgoingTargets,
  });

  const [aiCall, staleness] = await Promise.all([
    runAiCall<string>({
      model: EXPLANATION_MODEL,
      fetchImpl: params.fetchImpl,
      readCache: async () =>
        params.cache.get({
          workspaceId: params.workspaceId,
          cacheKind: "folder_explanation",
          contentHash,
          model: EXPLANATION_MODEL,
        }),
      writeCache: async (explanation) =>
        params.cache.set({
          workspaceId: params.workspaceId,
          cacheKind: "folder_explanation",
          contentHash,
          model: EXPLANATION_MODEL,
          targetPath: params.folderPath,
          resultText: explanation,
        }),
      buildPrompt: async () => {
        const sortedFiles = [...params.files].sort(
          (a, b) => b.fanIn - a.fanIn || a.path.localeCompare(b.path),
        );
        const totalFanIn = params.files.reduce((sum, f) => sum + f.fanIn, 0);
        return {
          systemInstruction: [
            "You explain a folded folder in a codebase: what cohesive responsibility lives inside it, and why other parts of the codebase point at it.",
            "Do NOT summarize just one file; synthesize the folder as a unit using ONLY the exact file paths and neighbour lists provided.",
            "Formatting rules (strict):",
            "- Permit ONLY inline code (`path/or/symbol`), unordered bullets (- item), and **bold**.",
            "- NEVER use headings (#, ##, ###) or numbered lists.",
            "- Keep it concise (1-2 short paragraphs and optional bullets).",
          ].join("\n"),
          userPrompt: [
            `Framework: ${params.result.adapter}`,
            `Folder: ${params.folderPath === "." ? "Repository root" : params.folderPath}`,
            `Files inside (${sortedFiles.length}), total incoming references (${totalFanIn}):`,
            ...sortedFiles
              .slice(0, 25)
              .map(
                (file) =>
                  `- ${file.path} (fanIn: ${file.fanIn}, fanOut: ${file.fanOut}${file.exports?.length ? `, exports: ${file.exports.join(", ")}` : ""})`,
              ),
            `External files importing into this folder (${params.incomingImporters.length}):`,
            params.incomingImporters.length > 0
              ? params.incomingImporters
                  .slice(0, 20)
                  .map((path) => `- ${path}`)
                  .join("\n")
              : "- none",
            `External files imported by this folder (${params.outgoingTargets.length}):`,
            params.outgoingTargets.length > 0
              ? params.outgoingTargets
                  .slice(0, 20)
                  .map((path) => `- ${path}`)
                  .join("\n")
              : "- none",
          ].join("\n"),
          temperature: 0.2,
          responseMimeType: "text/plain",
        };
      },
      parseResponse: (text) => text.trim(),
    }),
    checkTargetStaleness({
      repoUrl: params.repoUrl,
      commitSha: params.commitSha,
      targetType: "folder",
      file: null,
      fetchImpl: params.fetchImpl,
    }),
  ]);

  return {
    targetType: "folder",
    targetPath: params.folderPath,
    explanation: aiCall.value,
    cached: aiCall.cached,
    model: aiCall.model,
    assignedRole: null,
    staleness,
  };
}
