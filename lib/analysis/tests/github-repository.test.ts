import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { strToU8, zipSync } from "fflate";
import {
  extractRepositoryArchive,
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

test("extracts only source files and strips the archive's top-level folder", async (t) => {
  const destination = await mkdtemp(path.join(os.tmpdir(), "lino-archive-test-"));
  t.after(() => rm(destination, { recursive: true, force: true }));
  const archive = zipSync({
    "owner-repo-commit/src/index.ts": strToU8("export const value = 1;\n"),
    "owner-repo-commit/README.md": strToU8("ignored"),
  });

  const count = await extractRepositoryArchive(archive, destination);

  assert.equal(count, 1);
  assert.equal(
    await readFile(path.join(destination, "src", "index.ts"), "utf8"),
    "export const value = 1;\n",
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
