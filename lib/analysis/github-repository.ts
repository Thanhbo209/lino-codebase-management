import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { unzipSync } from "fflate";

const GITHUB_API = "https://api.github.com";
const MAX_ARCHIVE_BYTES = 25 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 100 * 1024 * 1024;
const MAX_SOURCE_FILES = 20_000;
const MAX_SELECTED_FILES = 30_000;
const MAX_SOURCE_FILE_BYTES = 8 * 1024 * 1024;
const MAX_CONFIG_FILE_BYTES = 8 * 1024 * 1024;
const MAX_METADATA_REDIRECTS = 3;
const SOURCE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mts",
  ".cts",
  ".mjs",
  ".cjs",
]);

export interface GitHubRepository {
  owner: string;
  name: string;
  key: string;
  url: string;
}

export function normalizeGitHubRepositoryUrl(value: string): GitHubRepository {
  let url: URL;

  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("Enter a valid public GitHub repository URL.");
  }

  if (
    url.protocol !== "https:" ||
    url.hostname !== "github.com" ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("Only public repositories on https://github.com are supported.");
  }

  const segments = url.pathname.split("/").filter(Boolean);

  if (segments.length !== 2) {
    throw new Error("Use a repository URL in the form https://github.com/owner/repository.");
  }

  let [owner, name] = segments;
  try {
    owner = decodeURIComponent(owner);
    name = decodeURIComponent(name);
  } catch {
    throw new Error("The GitHub repository URL contains invalid path encoding.");
  }

  if (
    !/^[A-Za-z0-9_.-]+$/.test(owner) ||
    !/^[A-Za-z0-9_.-]+$/.test(name) ||
    owner === "." ||
    owner === ".." ||
    name === "." ||
    name === ".."
  ) {
    throw new Error("The GitHub repository URL contains an invalid owner or repository name.");
  }

  name = name.replace(/\.git$/i, "");
  if (!name || name === "." || name === "..") {
    throw new Error("The GitHub repository URL contains an invalid repository name.");
  }

  return {
    owner,
    name,
    key: `${owner.toLowerCase()}/${name.toLowerCase()}`,
    url: `https://github.com/${owner}/${name}`,
  };
}

export async function fetchRepositoryDefaultBranch(
  repository: GitHubRepository,
): Promise<string> {
  const value = await fetchGitHubJson(
    `${GITHUB_API}/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}`,
  );
  const response = asRecord(value);

  if (response.private === true) {
    throw new Error("This repository is private. Only public repositories can be analyzed.");
  }
  if (typeof response.default_branch !== "string" || !response.default_branch) {
    throw new Error("GitHub did not provide a default branch for this repository.");
  }

  return response.default_branch;
}

export async function fetchBranchCommit(
  repository: GitHubRepository,
  branch: string,
): Promise<string> {
  const value = await fetchGitHubJson(
    `${GITHUB_API}/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}/commits/${encodeURIComponent(branch)}`,
  );
  const response = asRecord(value);

  if (typeof response.sha !== "string" || !/^[a-f0-9]{40}$/i.test(response.sha)) {
    throw new Error("GitHub did not return a valid commit for the default branch.");
  }

  return response.sha;
}

export async function fetchRepositoryArchive(
  repository: GitHubRepository,
  commitSha: string,
): Promise<Uint8Array> {
  const endpoint = `${GITHUB_API}/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}/zipball/${commitSha}`;
  const response = await fetch(endpoint, {
    headers: githubHeaders(),
    redirect: "manual",
    signal: AbortSignal.timeout(45_000),
  });

  let archiveResponse = response;
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const location = response.headers.get("location");
    if (!location) {
      throw new Error("GitHub returned an archive redirect without a location.");
    }

    const archiveUrl = new URL(location, endpoint);
    if (
      archiveUrl.protocol !== "https:" ||
      archiveUrl.hostname !== "codeload.github.com" ||
      archiveUrl.port ||
      archiveUrl.username ||
      archiveUrl.password
    ) {
      throw new Error("GitHub returned an archive URL outside its trusted download host.");
    }

    archiveResponse = await fetch(archiveUrl, {
      redirect: "error",
      signal: AbortSignal.timeout(45_000),
    });
  }

  if (!archiveResponse.ok) {
    throw new Error(`GitHub archive download failed with HTTP ${archiveResponse.status}.`);
  }

  return readResponseBounded(archiveResponse, MAX_ARCHIVE_BYTES);
}

export async function extractRepositoryArchive(
  archive: Uint8Array,
  destination: string,
): Promise<number> {
  let archiveRoot: string | null = null;
  let inspectedCount = 0;
  let selectedCount = 0;
  let sourceFileCount = 0;
  let selectedBytes = 0;
  const selectedPaths = new Map<string, string>();

  const files = unzipSync(archive, {
    filter(file) {
      inspectedCount += 1;
      if (inspectedCount > 50_000) {
        throw new Error("The repository archive contains too many entries to analyze safely.");
      }

      const archivePath = file.name;
      if (
        archivePath.includes("\\") ||
        archivePath.includes("\0") ||
        archivePath.startsWith("/") ||
        /^[A-Za-z]:/.test(archivePath)
      ) {
        throw new Error("The repository archive contains an unsafe path.");
      }

      const isDirectory = archivePath.endsWith("/");
      const segments = archivePath.split("/");
      if (isDirectory) {
        segments.pop();
      }
      if (
        segments.length === 0 ||
        segments.some((segment) => segment === "" || segment === "." || segment === "..")
      ) {
        throw new Error("The repository archive contains an unsafe path.");
      }
      if (segments.length < 2) {
        return false;
      }

      const currentRoot = segments[0];
      if (archiveRoot === null) {
        archiveRoot = currentRoot;
      } else if (archiveRoot !== currentRoot) {
        throw new Error("The repository archive has an unexpected directory layout.");
      }

      if (isDirectory) {
        return false;
      }

      const relativePath = segments.slice(1).join("/");
      const extension = path.posix.extname(relativePath).toLowerCase();
      const isSourceFile = SOURCE_EXTENSIONS.has(extension);
      const basename = path.posix.basename(relativePath).toLowerCase();
      const isConfigFile =
        extension === ".json" &&
        basename !== "package-lock.json" &&
        basename !== "npm-shrinkwrap.json";

      if (!isSourceFile && !isConfigFile) {
        return false;
      }
      if (
        !Number.isSafeInteger(file.originalSize) ||
        file.originalSize < 0 ||
        file.originalSize >
          (isSourceFile ? MAX_SOURCE_FILE_BYTES : MAX_CONFIG_FILE_BYTES)
      ) {
        throw new Error(
          `The repository archive contains an oversized ${isSourceFile ? "source" : "JSON configuration"} file: ${relativePath}`,
        );
      }

      selectedCount += 1;
      if (isSourceFile) {
        sourceFileCount += 1;
      }
      selectedBytes += file.originalSize;
      if (
        sourceFileCount > MAX_SOURCE_FILES ||
        selectedCount > MAX_SELECTED_FILES ||
        selectedBytes > MAX_EXTRACTED_BYTES
      ) {
        throw new Error("The repository archive contains more source data than can be safely analyzed.");
      }
      if (selectedPaths.has(archivePath)) {
        throw new Error(`The repository archive contains a duplicate path: ${relativePath}`);
      }

      selectedPaths.set(archivePath, relativePath);
      return true;
    },
  });

  if (sourceFileCount === 0) {
    throw new Error("No supported TypeScript or JavaScript source files were found in the repository.");
  }

  for (const [archivePath, contents] of Object.entries(files)) {
    const relativePath = selectedPaths.get(archivePath);
    if (!relativePath) {
      throw new Error("The repository archive returned an unexpected extracted file.");
    }

    const targetPath = path.resolve(destination, ...relativePath.split("/"));
    const relativeTarget = path.relative(destination, targetPath);
    if (
      relativeTarget === "" ||
      relativeTarget === ".." ||
      relativeTarget.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relativeTarget)
    ) {
      throw new Error("The repository archive contains a path outside the extraction directory.");
    }

    await mkdir(path.dirname(targetPath), { recursive: true });
    await writeFile(targetPath, contents, { flag: "wx" });
  }

  return sourceFileCount;
}

async function fetchGitHubJson(url: string): Promise<unknown> {
  let currentUrl = new URL(url);
  if (currentUrl.origin !== GITHUB_API) {
    throw new Error("GitHub metadata redirects must stay on the trusted GitHub API host.");
  }

  let redirectCount = 0;
  let response: Response;
  while (true) {
    response = await fetch(currentUrl, {
      headers: githubHeaders(),
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });

    if (![301, 302, 303, 307, 308].includes(response.status)) {
      break;
    }

    if (redirectCount >= MAX_METADATA_REDIRECTS) {
      await response.body?.cancel();
      throw new Error("GitHub returned too many metadata redirects.");
    }

    const location = response.headers.get("location");
    if (!location) {
      await response.body?.cancel();
      throw new Error("GitHub returned a metadata redirect without a location.");
    }

    let redirectUrl: URL;
    try {
      redirectUrl = new URL(location, currentUrl);
    } catch {
      await response.body?.cancel();
      throw new Error("GitHub returned an invalid metadata redirect URL.");
    }
    if (
      redirectUrl.protocol !== "https:" ||
      redirectUrl.origin !== GITHUB_API ||
      redirectUrl.username ||
      redirectUrl.password
    ) {
      await response.body?.cancel();
      throw new Error("GitHub returned a metadata URL outside its trusted API host.");
    }

    await response.body?.cancel();
    currentUrl = redirectUrl;
    redirectCount += 1;
  }

  if (response.status === 404) {
    throw new Error("GitHub repository or revision was not found.");
  }
  if (response.status === 403 || response.status === 429) {
    throw new Error("GitHub rate-limited this request. Wait a little and try again.");
  }
  if (!response.ok) {
    throw new Error(`GitHub metadata request failed with HTTP ${response.status}.`);
  }

  return response.json();
}

function githubHeaders(): HeadersInit {
  return {
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "Lino-Repository-Analyzer",
  };
}

async function readResponseBounded(
  response: Response,
  maximumBytes: number,
): Promise<Uint8Array> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) {
    throw new Error("The repository archive exceeds the download size limit.");
  }
  if (!response.body) {
    throw new Error("GitHub returned an empty repository archive.");
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      totalBytes += value.byteLength;
      if (totalBytes > maximumBytes) {
        await reader.cancel();
        throw new Error("The repository archive exceeds the download size limit.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const archive = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    archive.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return archive;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("GitHub returned an invalid response.");
  }
  return value as Record<string, unknown>;
}
