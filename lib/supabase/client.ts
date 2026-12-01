import { createBrowserClient } from "@supabase/ssr";

// createBrowserClient automatically manages cookies in document.cookie and deduplicates instances in the browser
export const createClient = () => {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  );
};
