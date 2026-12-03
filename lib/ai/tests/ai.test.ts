import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { createInMemoryAiCache } from "../cache";
import {
  EXPLANATION_MODEL,
  runAiCall,
} from "../client";
import { parseExplanationBlocks } from "../explanation-format";

test("reuses cached Gemini results and calls only the Gemini API", async () => {
  const previousGemini = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "test-gemini-key";

  const cache = createInMemoryAiCache();
  let geminiCalls = 0;
  const requestedUrls: string[] = [];

  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input.toString();
    requestedUrls.push(url);
    if (!url.includes("generativelanguage.googleapis.com")) {
      throw new Error(`Unexpected external request: ${url}`);
    }

    geminiCalls += 1;
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [{ text: "Explains `src/app.ts` using **express**." }],
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 120,
          candidatesTokenCount: 30,
          totalTokenCount: 150,
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  try {
    const run = (model: string = EXPLANATION_MODEL) =>
      runAiCall<string>({
        model,
        fetchImpl: mockFetch,
        readCache: () =>
          cache.get({
            workspaceId: "ws-1",
            cacheKind: "file_explanation",
            contentHash: "hash-1",
            model,
          }),
        writeCache: (value) =>
          cache.set({
            workspaceId: "ws-1",
            cacheKind: "file_explanation",
            contentHash: "hash-1",
            model,
            targetPath: "src/app.ts",
            resultText: value,
          }),
        buildPrompt: async () => ({
          systemInstruction: "Explain the file.",
          userPrompt: "File: src/app.ts",
        }),
        parseResponse: (text) => text,
      });

    const first = await run();
    assert.equal(first.cached, false);
    assert.equal(first.usage?.totalTokenCount, 150);
    assert.equal(geminiCalls, 1);

    const second = await run();
    assert.equal(second.cached, true);
    assert.equal(second.value, first.value);
    assert.equal(second.usage, null);
    assert.equal(geminiCalls, 1);

    const otherModel = await run("gemini-2.0-flash-001");
    assert.equal(otherModel.cached, false);
    assert.equal(geminiCalls, 2);
    assert.equal(
      requestedUrls.every((url) =>
        url.includes("generativelanguage.googleapis.com"),
      ),
      true,
    );
  } finally {
    process.env.GEMINI_API_KEY = previousGemini;
  }
});

test("parseExplanationBlocks renders allowed formatting, strips headings/stray markers, and links paths", () => {
  const files = new Set(["src/app.ts", "src/routes/users.ts"]);
  const folders = new Set(["src/routes"]);
  const raw = [
    "## Summary",
    "This **entry** file mounts `src/routes/users.ts` and calls src/routes.",
    "- Imports `src/routes/users.ts` with stray * and ` markers",
    "* Handles # stray hash",
  ].join("\n");

  const blocks = parseExplanationBlocks(raw, files, folders);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0]?.type, "paragraph");
  assert.equal(blocks[1]?.type, "list");

  const serialized = JSON.stringify(blocks);
  assert.equal(/[`*#]/.test(serialized), false);
  assert.ok(serialized.includes('"kind":"file","path":"src/routes/users.ts"'));
  assert.ok(serialized.includes('"kind":"folder","path":"src/routes"'));
});

test("sha256Hex sanity check for staleness hashing", () => {
  const hash = createHash("sha256").update("hello").digest("hex");
  assert.equal(hash.length, 64);
});
