import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSafeRedirectPath } from "@/lib/auth/validation";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const providerError =
    searchParams.get("error_code") ?? searchParams.get("error");
  const next = getSafeRedirectPath(searchParams.get("next"), "/dashboard");

  if (providerError) {
    const signInUrl = new URL(`${origin}/sign-in`);
    signInUrl.searchParams.set("error", providerError);
    return NextResponse.redirect(signInUrl.toString());
  }

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      return NextResponse.redirect(`${origin}${next}`);
    }

    const signInUrl = new URL(`${origin}/sign-in`);
    signInUrl.searchParams.set("error", error.code ?? "auth_callback_failed");
    return NextResponse.redirect(signInUrl.toString());
  }

  return NextResponse.redirect(`${origin}/sign-in?error=auth_callback_failed`);
}
