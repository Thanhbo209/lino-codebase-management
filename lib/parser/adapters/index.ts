import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fallbackAdapter, type RepositoryAdapter } from "../adapter";
import { expressAdapter } from "./express-adapter";
import { nestAdapter } from "./nest-adapter";
import { nextAdapter } from "./next-adapter";
import { reactAdapter } from "./react-adapter";

interface AdapterDetection {
  adapter: RepositoryAdapter;
  issues: string[];
}

const DETECTION_ORDER = [
  nextAdapter,
  nestAdapter,
  reactAdapter,
  expressAdapter,
] as const;

export async function detectRepositoryAdapter(
  repositoryRoot: string,
): Promise<AdapterDetection> {
  const issues: string[] = [];
  const entries = new Set(await readdir(repositoryRoot));
  const packageJsonPath = path.join(repositoryRoot, "package.json");
  let manifest: Record<string, unknown> = {};

  try {
    const contents = await readFile(packageJsonPath, "utf8");
    const parsed: unknown = JSON.parse(contents);
    if (!isRecord(parsed)) {
      issues.push("package.json: expected a JSON object.");
    } else {
      manifest = parsed;
    }
  } catch (error) {
    if (!isFileNotFound(error)) {
      issues.push(
        `package.json: ${error instanceof Error ? error.message : "Unable to read manifest."}`,
      );
    }
  }

  for (const adapter of DETECTION_ORDER) {
    if (adapter.matches(manifest, entries)) {
      return { adapter, issues };
    }
  }

  return { adapter: fallbackAdapter, issues };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFileNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}
