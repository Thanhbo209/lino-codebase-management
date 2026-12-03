import type { SupabaseClient } from "@supabase/supabase-js";

export type AiCacheKind =
  | "file_explanation"
  | "folder_explanation"
  | "role_classification";

export interface AiCacheStore {
  get(params: {
    workspaceId: string;
    cacheKind: AiCacheKind;
    contentHash: string;
    model: string;
  }): Promise<string | null>;
  set(params: {
    workspaceId: string;
    cacheKind: AiCacheKind;
    contentHash: string;
    model: string;
    targetPath: string;
    resultText: string;
  }): Promise<void>;
}

const memoryFallbackCache = new Map<string, string>();

function memoryKey(
  workspaceId: string,
  cacheKind: AiCacheKind,
  contentHash: string,
  model: string,
): string {
  return `${workspaceId}:${cacheKind}:${model}:${contentHash}`;
}

export function createSupabaseAiCache(supabase: SupabaseClient): AiCacheStore {
  return {
    async get({ workspaceId, cacheKind, contentHash, model }) {
      const key = memoryKey(workspaceId, cacheKind, contentHash, model);

      const { data, error } = await supabase
        .from("ai_cache")
        .select("result_text")
        .eq("workspace_id", workspaceId)
        .eq("cache_kind", cacheKind)
        .eq("content_hash", contentHash)
        .eq("model", model)
        .maybeSingle();

      if (error) {
        return memoryFallbackCache.get(key) ?? null;
      }

      if (data?.result_text) {
        memoryFallbackCache.set(key, data.result_text);
        return data.result_text;
      }

      return null;
    },

    async set({
      workspaceId,
      cacheKind,
      contentHash,
      model,
      targetPath,
      resultText,
    }) {
      const key = memoryKey(workspaceId, cacheKind, contentHash, model);
      memoryFallbackCache.set(key, resultText);

      await supabase.from("ai_cache").upsert(
        {
          workspace_id: workspaceId,
          cache_kind: cacheKind,
          content_hash: contentHash,
          model,
          target_path: targetPath,
          result_text: resultText,
        },
        {
          onConflict: "workspace_id,cache_kind,content_hash,model",
        },
      );
    },
  };
}

export function createInMemoryAiCache(): AiCacheStore {
  const store = new Map<string, string>();
  return {
    async get({ workspaceId, cacheKind, contentHash, model }) {
      return store.get(memoryKey(workspaceId, cacheKind, contentHash, model)) ?? null;
    },
    async set({ workspaceId, cacheKind, contentHash, model, resultText }) {
      store.set(memoryKey(workspaceId, cacheKind, contentHash, model), resultText);
    },
  };
}
