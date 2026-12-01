# Authentication Architecture (M1)

## 1. Request & Session Lifecycle

1. Browser sends a request with `sb-*` auth cookies.
2. `proxy.ts` intercepts the request before route rendering and invokes `updateSession()`.
3. `supabase.auth.getUser()` validates the JWT against Supabase Auth (never use `getSession()` on the server, as it does not revalidate signatures/revocations).
4. If the access token was refreshed, `setAll()` writes the new tokens onto both `request.cookies` (for downstream Server Components) and `response.cookies` (for the browser).

## 2. Client Boundaries

- `lib/supabase/client.ts`: Browser-only (`createBrowserClient`). Used in Client Components and OAuth initiation.
- `lib/supabase/server.ts`: Server-only (`createServerClient` + `next/headers`). Used in Server Components, Server Actions, and Route Handlers.
- `lib/supabase/proxy.ts`: Edge/Node request boundary (`NextRequest` / `NextResponse`).

## 3. Defense-in-Depth Security Model

- **Layer 1 (`proxy.ts`):** Refreshes tokens and performs coarse redirects (`/dashboard` -> `/sign-in`). Never rely on `proxy.ts` alone for authorization.
- **Layer 2 (Server Components / Actions / Route Handlers):** Always call `supabase.auth.getUser()` before executing mutations or loading sensitive data.
- **Layer 3 (PostgreSQL RLS):** Every table enforces Row Level Security using `auth.uid()` derived from the verified JWT passed automatically by the Supabase client.
