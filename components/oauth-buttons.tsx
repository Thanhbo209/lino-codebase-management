// app/(auth)/oauth-buttons.tsx
"use client";

import { useState } from "react";
import Image from "next/image";
import { signInWithOAuth, type OAuthProvider } from "@/lib/auth/oauth";
import { Button } from "@/components/ui/button";

interface OAuthButtonsProps {
  nextPath?: string;
  onError?: (message: string) => void;
}

export function OAuthButtons({ nextPath, onError }: OAuthButtonsProps) {
  const [loadingProvider, setLoadingProvider] = useState<OAuthProvider | null>(
    null,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleOAuth(provider: OAuthProvider) {
    setErrorMessage(null);
    setLoadingProvider(provider);

    try {
      const { error } = await signInWithOAuth(provider, nextPath);

      if (error) {
        setErrorMessage(error);
        onError?.(error);
        setLoadingProvider(null);
      }
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Unable to start sign-in. Please try again.";
      setErrorMessage(message);
      onError?.(message);
      setLoadingProvider(null);
    }
  }

  return (
    <div className="mt-6 space-y-2.5">
      {errorMessage && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
        >
          {errorMessage}
        </p>
      )}
      <Button
        type="button"
        variant="outline"
        className="w-full justify-center gap-2 border-zinc-300 bg-white text-zinc-950 hover:bg-zinc-100 dark:border-zinc-300 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-100"
        disabled={loadingProvider !== null}
        onClick={() => handleOAuth("google")}
      >
        <Image
          src="/google.svg"
          alt=""
          aria-hidden="true"
          width={18}
          height={18}
        />
        {loadingProvider === "google"
          ? "Redirecting to Google..."
          : "Continue with Google"}
      </Button>
      <Button
        type="button"
        className="w-full justify-center gap-2 border-zinc-950 bg-zinc-950 text-white hover:bg-zinc-800 dark:border-zinc-950 dark:bg-zinc-950 dark:text-white dark:hover:bg-zinc-800"
        disabled={loadingProvider !== null}
        onClick={() => handleOAuth("github")}
      >
        <Image
          src="/github.svg"
          alt=""
          aria-hidden="true"
          width={18}
          height={18}
          className="brightness-0 invert"
        />
        {loadingProvider === "github"
          ? "Redirecting to GitHub..."
          : "Continue with GitHub"}
      </Button>

      <div className="my-4 flex items-center gap-3">
        <span aria-hidden="true" className="h-px flex-1 bg-border" />
        <span className="whitespace-nowrap text-xs uppercase text-muted-foreground">
          Or continue with
        </span>
        <span aria-hidden="true" className="h-px flex-1 bg-border" />
      </div>
    </div>
  );
}
