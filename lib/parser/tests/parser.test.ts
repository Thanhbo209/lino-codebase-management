import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseRepository } from "../repository-parser";
import {
  parseRepositoryParseResult,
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
    assert.equal(result.adapter, "fallback");
    assert.equal(result.fileRoles.length, 240);
    assert.ok(result.fileRoles.every((role) => role.role === "Source files"));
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

    const legacy = parseRepositoryParseResult({
      ...result,
      formatVersion: 1,
      fileRoles: undefined,
      routes: undefined,
    });
    assert.equal(legacy.formatVersion, 1);
    assert.deepEqual(legacy.routes, []);
    assert.ok(legacy.fileRoles.every((role) => role.role === "Source files"));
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

test("resolves aliases inherited from an extended TypeScript config", async () => {
  await withTemporaryDirectory(async (root) => {
    await mkdir(path.join(root, "src"));
    await writeFile(
      path.join(root, "tsconfig.json"),
      '{"extends":"./tsconfig.base.json"}',
    );
    await writeFile(
      path.join(root, "tsconfig.base.json"),
      JSON.stringify({
        compilerOptions: {
          baseUrl: ".",
          paths: { "@/*": ["src/*"] },
        },
      }),
    );
    await writeFile(
      path.join(root, "index.ts"),
      'import { value } from "@/value";\nconsole.log(value);\n',
    );
    await writeFile(
      path.join(root, "src", "value.ts"),
      "export const value = 1;\n",
    );

    const result = await parseRepository(root);

    assert.ok(
      result.edges.some(
        (edge) =>
          edge.sourceFile === "index.ts" &&
          edge.targetFile === "src/value.ts",
      ),
    );
    assert.ok(
      result.imports.some(
        (entry) =>
          entry.specifier === "@/value" &&
          entry.outcome === "resolved-internal",
      ),
    );
  });
});

test("detects Next.js before other frameworks and extracts exact route conventions", async () => {
  await withTemporaryDirectory(async (root) => {
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({
        dependencies: {
          next: "16.0.0",
          react: "19.0.0",
          "@nestjs/core": "11.0.0",
        },
      }),
    );
    const pagePath = path.join(root, "app", "(marketing)", "products", "[slug]");
    const apiPath = path.join(root, "app", "api", "users", "[id]");
    const privatePagePath = path.join(root, "app", "_private");
    const pagesApiPath = path.join(root, "pages", "api");
    await mkdir(pagePath, { recursive: true });
    await mkdir(apiPath, { recursive: true });
    await mkdir(privatePagePath, { recursive: true });
    await mkdir(pagesApiPath, { recursive: true });
    await writeFile(
      path.join(pagePath, "page.tsx"),
      "export default function ProductPage() { return <main />; }\n",
    );
    await writeFile(
      path.join(apiPath, "route.ts"),
      [
        "export async function GET() { return Response.json({}); }",
        "export const POST = async () => Response.json({});",
        "export function helper() {}",
      ].join("\n"),
    );
    await writeFile(
      path.join(root, "app", "actions.ts"),
      '"use server";\nexport async function saveProduct() {}\n',
    );
    await writeFile(path.join(root, "app", "helper.ts"), "export const x = 1;\n");
    await writeFile(
      path.join(privatePagePath, "page.tsx"),
      "export default function PrivatePage() { return <main />; }\n",
    );
    await writeFile(
      path.join(pagesApiPath, "users.ts"),
      "export default function handler(request: Request) { return request; }\n",
    );

    const result = await parseRepository(root);

    assert.equal(result.adapter, "Next.js");
    assert.deepEqual(result.routes, [
      {
        filePath: "app/api/users/[id]/route.ts",
        method: "GET",
        path: "/api/users/[id]",
        handlerName: "GET",
      },
      {
        filePath: "app/api/users/[id]/route.ts",
        method: "POST",
        path: "/api/users/[id]",
        handlerName: "POST",
      },
      {
        filePath: "app/(marketing)/products/[slug]/page.tsx",
        method: "PAGE",
        path: "/products/[slug]",
        handlerName: null,
      },
    ]);
    assert.deepEqual(
      result.fileRoles.filter((role) => role.role !== "Source files"),
      [
        { filePath: "app/(marketing)/products/[slug]/page.tsx", role: "Page routes" },
        { filePath: "app/actions.ts", role: "Server actions" },
        { filePath: "app/api/users/[id]/route.ts", role: "API endpoints" },
        { filePath: "pages/api/users.ts", role: "API endpoints" },
      ],
    );
    assert.ok(
      result.fileRoles.some(
        (role) =>
          role.filePath === "app/helper.ts" && role.role === "Source files",
      ),
    );
    assert.ok(
      result.fileRoles.some(
        (role) =>
          role.filePath === "pages/api/users.ts" &&
          role.role === "API endpoints",
      ),
    );
    assert.ok(
      result.fileRoles.some(
        (role) =>
          role.filePath === "app/_private/page.tsx" &&
          role.role === "Source files",
      ),
    );
    assert.ok(
      result.routes.every((route) => route.filePath !== "pages/api/users.ts"),
    );
  });
});

test("detects NestJS and combines literal controller and handler decorators", async () => {
  await withTemporaryDirectory(async (root) => {
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({
        dependencies: { "@nestjs/core": "11.0.0", react: "19.0.0" },
      }),
    );
    await mkdir(path.join(root, "src"), { recursive: true });
    await writeFile(
      path.join(root, "src", "cats.controller.ts"),
      [
        'import { Controller as Prefix, Get as Read, Post } from "@nestjs/common";',
        '@Prefix("api/cats")',
        "export class CatsController {",
        '  @Read(":catId") getOne() {}',
        "  @Post() create() {}",
        "  @Read(path) unknownPath() {}",
        "}",
      ].join("\n"),
    );
    await writeFile(
      path.join(root, "src", "cats.service.spec.ts"),
      "export class CatsService {}\n",
    );
    await writeFile(
      path.join(root, "src", "cats.module.ts"),
      "export class CatsModule {}\n",
    );
    await writeFile(
      path.join(root, "src", "cat.entity.ts"),
      "export class Cat {}\n",
    );

    const result = await parseRepository(root);

    assert.equal(result.adapter, "NestJS");
    assert.deepEqual(result.routes, [
      {
        filePath: "src/cats.controller.ts",
        method: "POST",
        path: "/api/cats",
        handlerName: "create",
      },
      {
        filePath: "src/cats.controller.ts",
        method: "GET",
        path: "/api/cats/:catId",
        handlerName: "getOne",
      },
    ]);
    assert.deepEqual(
      result.fileRoles
        .filter((role) => role.role !== "Source files")
        .map((role) => role.role)
        .sort(),
      ["Controllers", "Entities", "Modules", "Services"],
    );
  });
});

test("detects React roles and leaves routes empty", async () => {
  await withTemporaryDirectory(async (root) => {
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ dependencies: { react: "19.0.0" } }),
    );
    await mkdir(path.join(root, "src", "components"), { recursive: true });
    await mkdir(path.join(root, "src", "hooks"), { recursive: true });
    await mkdir(path.join(root, "src", "contexts"), { recursive: true });
    await writeFile(
      path.join(root, "src", "components", "Widget.tsx"),
      "export function Widget() { return <div />; }\n",
    );
    await writeFile(
      path.join(root, "src", "hooks", "use-widget.ts"),
      "export function useWidget() { return 1; }\n",
    );
    await writeFile(
      path.join(root, "src", "contexts", "ThemeContext.ts"),
      "export const ThemeContext = {};\n",
    );
    await writeFile(
      path.join(root, "src", "helper.ts"),
      "export const helper = true;\n",
    );

    const result = await parseRepository(root);

    assert.equal(result.adapter, "React");
    assert.deepEqual(result.routes, []);
    assert.deepEqual(
      result.fileRoles.map(({ filePath, role }) => [
        filePath,
        role,
      ]),
      [
        ["src/components/Widget.tsx", "Components"],
        ["src/contexts/ThemeContext.ts", "Contexts"],
        ["src/helper.ts", "Source files"],
        ["src/hooks/use-widget.ts", "Hooks"],
      ],
    );
  });
});
