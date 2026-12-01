import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseRepository } from "../repository-parser";
import {
  readRepositoryParseResult,
  writeRepositoryParseResult,
} from "../result-io";

async function withTemporaryDirectory(
  callback: (directory: string) => Promise<void>,
): Promise<void> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "lino-parser-"));
  try {
    await callback(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("keeps all source files and records exact folder and file metadata", async () => {
  await withTemporaryDirectory(async (root) => {
    for (let folderIndex = 0; folderIndex < 24; folderIndex += 1) {
      const folder = `folder-${String(folderIndex).padStart(2, "0")}`;
      await mkdir(path.join(root, folder));

      for (let fileIndex = 0; fileIndex < 10; fileIndex += 1) {
        const contents = `export const value${fileIndex} = ${fileIndex};\n`;
        await writeFile(
          path.join(root, folder, `file-${fileIndex}.ts`),
          contents,
        );
      }
    }

    const result = await parseRepository(root);
    const knownFile = result.files.find(
      (file) => file.path === "folder-00/file-0.ts",
    );

    assert.equal(result.summary.filesFound, 240);
    assert.equal(result.summary.filesParsed, 240);
    assert.equal(result.summary.filesSkipped, 0);
    assert.equal(result.summary.distinctFolders, 24);
    assert.ok(result.files.every((file) => file.folder.startsWith("folder-")));
    assert.equal(knownFile?.folder, "folder-00");
    assert.equal(knownFile?.lineCount, 1);
    assert.equal(
      knownFile?.sha256,
      createHash("sha256")
        .update("export const value0 = 0;\n")
        .digest("hex"),
    );
    assert.deepEqual(result.skips, []);
  });
});

test("extracts import kinds, tracks coverage, deduplicates edges, and round-trips", async () => {
  await withTemporaryDirectory(async (root) => {
    await writeFile(path.join(root, "entry.ts"), [
      'import { value } from "./target";',
      'import "./target";',
      'export { value as renamed } from "./target";',
      'void import("./target");',
      'void import("./missing");',
      'void import("./" + "computed");',
      'import "node:fs";',
      'import "./data.json";',
      'import "./styles.css";',
      "console.log(value);",
      "",
    ].join("\n"));
    await writeFile(path.join(root, "target.ts"), "export const value = 1;\n");
    await writeFile(path.join(root, "data.json"), '{"value":1}\n');
    await writeFile(path.join(root, "styles.css"), ".app { color: red; }\n");
    await writeFile(path.join(root, "types.d.ts"), "export declare const name: string;\n");
    await writeFile(path.join(root, "invalid.ts"), "export const = ;\n");

    const result = await parseRepository(root);
    const internalImportEdges = result.edges.filter(
      (edge) => edge.sourceFile === "entry.ts" && edge.targetFile === "target.ts",
    );
    const serializedPath = path.join(root, "result.json");
    const roundTripped = await writeRepositoryParseResult(serializedPath, result);
    const readBack = await readRepositoryParseResult(serializedPath);

    assert.equal(result.summary.filesFound, 4);
    assert.equal(result.summary.filesParsed, 3);
    assert.equal(result.summary.filesSkipped, 1);
    assert.equal(result.skips[0]?.reason, "parse-error");
    assert.equal(result.summary.reExportsFound, 1);
    assert.equal(result.summary.reExportsResolved, 1);
    assert.equal(result.imports.filter((entry) => entry.kind === "dynamic-import").length, 3);
    assert.equal(internalImportEdges.length, 3);
    const deduplicatedImportEdge = result.edges.find(
      (edge) => edge.sourceFile === "entry.ts" && edge.kind === "import",
    );
    assert.deepEqual(deduplicatedImportEdge?.specifiers, ["./target"]);
    assert.equal(
      result.edges.filter(
        (edge) => edge.sourceFile === "entry.ts" && edge.kind === "import",
      ).length,
      1,
    );
    assert.ok(result.imports.some((entry) => entry.outcome === "external"));
    assert.ok(result.imports.some((entry) => entry.reason === "unsupported-file-type"));
    assert.ok(
      result.imports.some(
        (entry) =>
          entry.specifier === "./styles.css" &&
          entry.outcome === "excluded" &&
          entry.reason === "unsupported-file-type",
      ),
    );
    assert.ok(result.imports.some((entry) => entry.reason === "relative-module-not-found"));
    assert.ok(result.imports.some((entry) => entry.reason === "non-literal-dynamic-import"));
    assert.deepEqual(roundTripped, result);
    assert.deepEqual(readBack, result);
  });
});

test("reports a single unresolved import after its target is renamed", async () => {
  await withTemporaryDirectory(async (root) => {
    await writeFile(path.join(root, "entry.ts"), 'import "./target";\n');
    await writeFile(path.join(root, "target.ts"), "export {};\n");

    const beforeRename = await parseRepository(root);
    await rename(path.join(root, "target.ts"), path.join(root, "renamed.ts"));
    const afterRename = await parseRepository(root);
    const unresolved = afterRename.imports.filter(
      (entry) => entry.outcome === "unresolved",
    );

    assert.equal(beforeRename.summary.importsSeen, 1);
    assert.equal(beforeRename.coverage.resolvedInternal, 1);
    assert.equal(unresolved.length, 1);
    assert.equal(unresolved[0]?.reason, "relative-module-not-found");
    assert.match(unresolved[0]?.details ?? "", /local resolver found no matching file/);
  });
});
