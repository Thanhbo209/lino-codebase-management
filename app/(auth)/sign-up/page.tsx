"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useActionState } from "react";
import { signUp, type AuthActionState } from "@/lib/auth/actions";
import { getSafeRedirectPath } from "@/lib/auth/validation";
import { OAuthButtons } from "@/components/oauth-buttons";
import { AuthCard } from "@/components/auth/auth-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const initialState: AuthActionState = {};

function SignupForm() {
  const searchParams = useSearchParams();
  const next = getSafeRedirectPath(searchParams.get("next"), "/dashboard");
  const [state, formAction, isPending] = useActionState(signUp, initialState);

  return (
    <AuthCard
      title="Create your account"
      description="Get started with your personal codebase workspace."
    >
      {state.error && (
        <p
          role="alert"
          className="mb-5 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
        >
          {state.error}
        </p>
      )}
      {state.message && (
        <p
          role="status"
          className="mb-5 rounded-md border border-primary/30 bg-primary/5 p-3 text-sm text-primary"
        >
          {state.message}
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
          <label htmlFor="password" className="text-sm font-medium">
            Password
          </label>
          <Input
            id="password"
            name="password"
            type="password"
            minLength={8}
            required
            autoComplete="new-password"
          />
          <p className="text-xs text-muted-foreground">
            Use at least 8 characters.
          </p>
        </div>

        <Button
          type="submit"
          disabled={isPending}
          className="w-full"
        >
          {isPending ? "Creating account..." : "Sign up"}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link
          href={`/sign-in?next=${encodeURIComponent(next)}`}
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          Sign in
        </Link>
      </p>
    </AuthCard>
  );
}

export default function SignupPage() {
  return (
    <Suspense
      fallback={
        <AuthCard
          title="Create your account"
          description="Get started with your personal codebase workspace."
        >
          <p className="text-sm text-muted-foreground">Loading sign-up...</p>
        </AuthCard>
      }
    >
      <SignupForm />
    </Suspense>
  );
}
