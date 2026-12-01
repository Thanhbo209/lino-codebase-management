import { z } from "zod";

export const signInSchema = z.object({
  email: z.email(),
  password: z.string().min(6, "Password must be at least 6 characters long"),
});

export const signupSchema = z.object({
  email: z.email(),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(72, "Password must be at most 72 characters"),
});

export const forgotPasswordSchema = z.object({
  email: z.email(),
});

export const resetPasswordSchema = z.object({
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(72, "Password must be at most 72 characters"),
});

/**
 * Ensures post-auth redirects stay strictly on our own origin.
 * Blocks protocol-relative URLs (//evil.com) and external URLs (https://evil.com).
 */
export function getSafeRedirectPath(
  next: string | null | undefined,
  fallback = "/dashboard",
): string {
  if (
    !next ||
    /[\u0000-\u001F\u007F-\u009F]/.test(next) ||
    !next.startsWith("/") ||
    next.startsWith("//") ||
    next.startsWith("/\\")
  ) {
    return fallback;
  }
  return next;
}
