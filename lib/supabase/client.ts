import { createBrowserClient } from "@supabase/ssr";

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_KEY;

if (!supabaseUrl || !supabaseKey) {
  throw new Error("Missing SUPABASE_URL or SUPABASE_KEY environment variables");
}

// createBrowserClient automatically manages cookies in document.cookie and deduplicates instances in the browser
export const createClient = () => {
  return createBrowserClient(supabaseUrl, supabaseKey);
};
