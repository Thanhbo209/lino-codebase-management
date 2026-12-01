"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useActionState, Suspense } from "react";
import { signIn, type AuthActionState } from "@/lib/auth/actions";
import { getSafeRedirectPath } from "@/lib/auth/validation";
import { OAuthButtons } from "@/components/oauth-buttons";
import { AuthCard } from "@/components/auth/auth-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const initialState: AuthActionState = {};

function SignInForm() {
  const searchParams = useSearchParams();
  const next = getSafeRedirectPath(searchParams.get("next"), "/dashboard");
  const urlError = searchParams.get("error");
  const [state, formAction, isPending] = useActionState(signIn, initialState);

  return (
    <AuthCard
      title="Welcome back"
      description="Sign in to continue to your workspace."
    >
      {(state.error || urlError) && (
        <p
          role="alert"
          className="mb-5 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
        >
          {state.error ?? "Authentication failed. Please try again."}
        </p>
      )}

      <OAuthButtons nextPath={next} />

      <form action={formAction} className="mt-6 space-y-4">
        <input type="hidden" name="next" value={next} />

        <div className="space-y-2">
          <label htmlFor="email" className="text-sm font-medium">
            Email
          </label>
          <Input
            id="email"
            name="email"
            type="email"
            placeholder="you@example.com"
            required
            autoComplete="email"
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="password" className="text-sm font-medium">
              Password
            </label>
            <Link
              href="/forgot-password"
              className="text-sm text-primary underline-offset-4 hover:underline"
            >
              Forgot password?
            </Link>
          </div>
          <Input
            id="password"
            name="password"
            type="password"
            required
            autoComplete="current-password"
          />
        </div>

        <Button
          type="submit"
          disabled={isPending}
          className="w-full"
        >
          {isPending ? "Signing in..." : "Sign in"}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        No account?{" "}
        <Link
          href={`/sign-up?next=${encodeURIComponent(next)}`}
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          Create one
        </Link>
      </p>
    </AuthCard>
  );
}

export default function SignInPage() {
  return (
    <Suspense
      fallback={
        <AuthCard
          title="Welcome back"
          description="Sign in to continue to your workspace."
        >
          <p className="text-sm text-muted-foreground">Loading sign-in...</p>
        </AuthCard>
      }
    >
      <SignInForm />
    </Suspense>
  );
}
