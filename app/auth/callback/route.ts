import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSafeRedirectPath } from "@/lib/auth/validation";

function redirectToSignInWithError(
  origin: string,
  next: string,
  error: string,
) {
  const signInUrl = new URL("/sign-in", origin);
  signInUrl.searchParams.set("next", next);
  signInUrl.searchParams.set("error", error);
  return NextResponse.redirect(signInUrl);
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const providerError =
    searchParams.get("error_code") ?? searchParams.get("error");
  const next = getSafeRedirectPath(searchParams.get("next"), "/dashboard");

  if (providerError) {
    return redirectToSignInWithError(origin, next, providerError);
  }

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      return NextResponse.redirect(`${origin}${next}`);
    }

    return redirectToSignInWithError(
      origin,
      next,
      error.code ?? "auth_callback_failed",
    );
  }

  return redirectToSignInWithError(
    origin,
    next,
    "auth_callback_failed",
  );
}
