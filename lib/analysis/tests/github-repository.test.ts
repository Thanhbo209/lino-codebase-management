import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { strToU8, zipSync } from "fflate";
import {
  extractRepositoryArchive,
  fetchRepositoryDefaultBranch,
  normalizeGitHubRepositoryUrl,
} from "../github-repository";

test("normalizes a public GitHub repository URL", () => {
  assert.deepEqual(
    normalizeGitHubRepositoryUrl("https://github.com/SomeOwner/SomeRepo.git/"),
    {
      owner: "SomeOwner",
      name: "SomeRepo",
      key: "someowner/somerepo",
      url: "https://github.com/SomeOwner/SomeRepo",
    },
  );
});

test("rejects repository URLs outside the supported public GitHub form", () => {
  for (const value of [
    "http://github.com/owner/repo",
    "https://github.com.evil.example/owner/repo",
    "https://user:password@github.com/owner/repo",
    "https://github.com/owner/repo/tree/main",
    "https://github.com/owner/repo?download=1",
  ]) {
    assert.throws(() => normalizeGitHubRepositoryUrl(value));
  }
});

test("extracts source files and TypeScript config inheritance targets", async (t) => {
  const destination = await mkdtemp(path.join(os.tmpdir(), "lino-archive-test-"));
  t.after(() => rm(destination, { recursive: true, force: true }));
  const archive = zipSync({
    "owner-repo-commit/src/index.ts": strToU8("export const value = 1;\n"),
    "owner-repo-commit/package.json": strToU8('{"dependencies":{"next":"latest"}}'),
    "owner-repo-commit/tsconfig.json": strToU8(
      '{"extends":"./config/tsconfig.base.json"}',
    ),
    "owner-repo-commit/config/tsconfig.base.json": strToU8(
      '{"compilerOptions":{"paths":{"@/*":["../src/*"]}}}',
    ),
    "owner-repo-commit/package-lock.json": strToU8('{"lockfileVersion":3}'),
    "owner-repo-commit/README.md": strToU8("ignored"),
  });

  const count = await extractRepositoryArchive(archive, destination);

  assert.equal(count, 1);
  assert.equal(
    await readFile(path.join(destination, "src", "index.ts"), "utf8"),
    "export const value = 1;\n",
  );
  assert.equal(
    await readFile(path.join(destination, "config", "tsconfig.base.json"), "utf8"),
    '{"compilerOptions":{"paths":{"@/*":["../src/*"]}}}',
  );
  assert.equal(
    await readFile(path.join(destination, "package.json"), "utf8"),
    '{"dependencies":{"next":"latest"}}',
  );
  await assert.rejects(
    () => readFile(path.join(destination, "package-lock.json")),
    { code: "ENOENT" },
  );
});

test("rejects archives that contain configuration but no source files", async (t) => {
  const destination = await mkdtemp(path.join(os.tmpdir(), "lino-archive-test-"));
  t.after(() => rm(destination, { recursive: true, force: true }));
  const archive = zipSync({
    "owner-repo-commit/package.json": strToU8('{"name":"config-only"}'),
    "owner-repo-commit/tsconfig.json": strToU8("{}"),
  });

  await assert.rejects(
    () => extractRepositoryArchive(archive, destination),
    /No supported TypeScript or JavaScript source files/,
  );
});

test("rejects archive paths that escape the extraction directory", async (t) => {
  const destination = await mkdtemp(path.join(os.tmpdir(), "lino-archive-test-"));
  t.after(() => rm(destination, { recursive: true, force: true }));
  const archive = zipSync({
    "owner-repo-commit/../outside.ts": strToU8("unsafe"),
  });

  await assert.rejects(() => extractRepositoryArchive(archive, destination), /unsafe path/);
});

test("follows redirects only within the trusted GitHub API host", async () => {
  const originalFetch = globalThis.fetch;
  const requestedUrls: string[] = [];
  globalThis.fetch = async (input, init) => {
    requestedUrls.push(input.toString());
    assert.equal(init?.redirect, "manual");
    if (requestedUrls.length === 1) {
      return new Response(null, {
        status: 301,
        headers: {
          location: "https://api.github.com/repos/renamed-owner/renamed-repo",
        },
      });
    }
    return new Response(JSON.stringify({ default_branch: "main" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    assert.equal(
      await fetchRepositoryDefaultBranch({
        owner: "old-owner",
        name: "old-repo",
        key: "old-owner/old-repo",
        url: "https://github.com/old-owner/old-repo",
      }),
      "main",
    );
    assert.equal(requestedUrls.length, 2);
    assert.match(requestedUrls[1], /^https:\/\/api\.github\.com\/repos\/renamed-owner\/renamed-repo$/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects redirects outside the trusted GitHub API host", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(null, {
      status: 302,
      headers: { location: "https://example.com/redirected" },
    });

  try {
    await assert.rejects(
      () =>
        fetchRepositoryDefaultBranch({
          owner: "owner",
          name: "repo",
          key: "owner/repo",
          url: "https://github.com/owner/repo",
        }),
      /outside its trusted API host/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
