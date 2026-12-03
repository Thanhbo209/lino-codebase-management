/**
 * Exact pinned Gemini model versions (never moving aliases like `-latest`).
 * Changing a model constant invalidates only its own cache entries because
 * the model name is part of the cache key.
 */
export const EXPLANATION_MODEL = "gemini-3.5-flash-lite" as const;
export const ROLE_CLASSIFICATION_MODEL = "gemini-3.5-flash-lite" as const;

const GEMINI_API_BASE_URL =
  "https://generativelanguage.googleapis.com/v1beta/models";

export interface GeminiUsageMetadata {
  promptTokenCount: number;
  candidatesTokenCount: number;
  totalTokenCount: number;
}

export interface AiCallOptions<T> {
  model: string;
  readCache: () => Promise<T | null>;
  writeCache: (value: T) => Promise<void>;
  buildPrompt: () => Promise<{
    systemInstruction: string;
    userPrompt: string;
    temperature?: number;
    responseMimeType?: "text/plain" | "application/json";
  }>;
  parseResponse: (text: string) => T;
  fetchImpl?: typeof fetch;
}

export interface AiCallResult<T> {
  value: T;
  cached: boolean;
  model: string;
  usage: GeminiUsageMetadata | null;
}

interface GeminiClient {
  generateContent(params: {
    model: string;
    systemInstruction: string;
    userPrompt: string;
    temperature?: number;
    responseMimeType?: "text/plain" | "application/json";
  }): Promise<{ text: string; usage: GeminiUsageMetadata }>;
}

/**
 * The single place in the codebase that constructs the Gemini API client.
 * Kept private to this module so all calls go through `runAiCall`.
 */
function createGeminiClient(
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): GeminiClient {
  return {
    async generateContent({
      model,
      systemInstruction,
      userPrompt,
      temperature = 0.2,
      responseMimeType = "text/plain",
    }) {
      const url = `${GEMINI_API_BASE_URL}/${encodeURIComponent(model)}:generateContent`;
      const response = await fetchImpl(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemInstruction }],
          },
          contents: [
            {
              role: "user",
              parts: [{ text: userPrompt }],
            },
          ],
          generationConfig: {
            temperature,
            responseMimeType,
          },
        }),
      });

      if (!response.ok) {
        const errorBody = await response.text().catch(() => "");
        throw new Error(
          `Gemini API request failed (${response.status}): ${errorBody.slice(0, 300)}`,
        );
      }

      const payload = (await response.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ text?: string }>;
          };
        }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          totalTokenCount?: number;
        };
      };

      const text =
        payload.candidates?.[0]?.content?.parts
          ?.map((part) => part.text ?? "")
          .join("")
          .trim() ?? "";

      if (!text) {
        throw new Error("Gemini API returned an empty response.");
      }

      const usage: GeminiUsageMetadata = {
        promptTokenCount: payload.usageMetadata?.promptTokenCount ?? 0,
        candidatesTokenCount: payload.usageMetadata?.candidatesTokenCount ?? 0,
        totalTokenCount: payload.usageMetadata?.totalTokenCount ?? 0,
      };

      return { text, usage };
    },
  };
}

/**
 * Uses the cache before making a Gemini request and stores successful results.
 */
export async function runAiCall<T>(
  options: AiCallOptions<T>,
): Promise<AiCallResult<T>> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const cachedValue = await options.readCache();
  if (cachedValue !== null) {
    return {
      value: cachedValue,
      cached: true,
      model: options.model,
      usage: null,
    };
  }

  const geminiApiKey = process.env.GEMINI_API_KEY?.trim();
  if (!geminiApiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Add GEMINI_API_KEY to your environment to generate explanations.",
    );
  }

  const prompt = await options.buildPrompt();
  const client = createGeminiClient(geminiApiKey, fetchImpl);
  const { text, usage } = await client.generateContent({
    model: options.model,
    systemInstruction: prompt.systemInstruction,
    userPrompt: prompt.userPrompt,
    temperature: prompt.temperature,
    responseMimeType: prompt.responseMimeType,
  });

  const parsed = options.parseResponse(text);
  await options.writeCache(parsed);

  return {
    value: parsed,
    cached: false,
    model: options.model,
    usage,
  };
}
