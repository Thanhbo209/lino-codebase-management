"use client";

import { createClient } from "@/lib/supabase/client";
import { getSafeRedirectPath } from "@/lib/auth/validation";

export type OAuthProvider = "google" | "github";

export async function signInWithOAuth(
  provider: OAuthProvider,
  nextPath?: string | null,
) {
  const supabase = createClient();
  const safeNext = getSafeRedirectPath(nextPath, "/dashboard");

  const origin = window.location.origin;
  const callbackUrl = new URL(`${origin}/auth/callback`);
  callbackUrl.searchParams.set("next", safeNext);

  const { error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo: callbackUrl.toString(),
      // Optional: helpful if testing multiple accounts in Google OAuth
      ...(provider === "google"
        ? { queryParams: { prompt: "select_account" } }
        : {}),
    },
  });

  if (error) {
    return { error: error.message };
  }

  return {};
}
