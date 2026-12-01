import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Define routes that require an authenticated user
const PROTECTED_PREFIXES = [
  "/dashboard",
  "/workspace",
  "/settings",
  "/reset-password",
];

// Define auth routes that authenticated users should bounce away from
const AUTH_ROUTES = ["/sign-in", "/sign-up", "/forgot-password"];

function copySupabaseResponseState(
  source: NextResponse,
  destination: NextResponse,
  headers: Record<string, string>,
) {
  source.cookies.getAll().forEach((cookie) => destination.cookies.set(cookie));
  Object.entries(headers).forEach(([name, value]) =>
    destination.headers.set(name, value),
  );
  return destination;
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  });
  let supabaseHeaders: Record<string, string> = {};

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          // Update cookies on the incoming request so downstream Server Components read fresh tokens
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          // Recreate the response with updated request headers
          supabaseResponse = NextResponse.next({
            request,
          });
          // Write updated cookies onto the outgoing response for the browser
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
          supabaseHeaders = { ...headers };
          Object.entries(supabaseHeaders).forEach(([name, value]) =>
            supabaseResponse.headers.set(name, value),
          );
        },
      },
    },
  );
  // IMPORTANT: Do not run code between createServerClient and getClaims() / getUser().
  // Avoid getSession() on the server — it reads unverified cookie data without checking Supabase Auth.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;

  const isProtectedRoute = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  const isAuthRoute = AUTH_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );

  // Redirect unauthenticated users away from protected routes
  if (!user && isProtectedRoute) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/sign-in";
    loginUrl.searchParams.set("next", pathname);
    return copySupabaseResponseState(
      supabaseResponse,
      NextResponse.redirect(loginUrl),
      supabaseHeaders,
    );
  }

  // Redirect already-authenticated users away from sign-in/sign-up
  if (user && isAuthRoute) {
    const dashboardUrl = request.nextUrl.clone();
    dashboardUrl.pathname = "/dashboard";
    dashboardUrl.search = "";
    return copySupabaseResponseState(
      supabaseResponse,
      NextResponse.redirect(dashboardUrl),
      supabaseHeaders,
    );
  }

  return supabaseResponse;
}
