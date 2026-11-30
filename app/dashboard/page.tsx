// app/dashboard/page.tsx
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { logOut } from "@/lib/auth/actions";

export default async function DashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    redirect("/login");
  }

  return (
    <main className="mx-auto max-w-2xl p-8">
      <div className="flex items-center justify-between border-b pb-4">
        <div>
          <h1 className="text-xl font-semibold">Personal Workspace</h1>
          <p className="text-sm text-neutral-600">Signed in as {user.email}</p>
        </div>

        <form action={logOut}>
          <button
            type="submit"
            className="rounded border px-3 py-1.5 text-sm font-medium hover:bg-neutral-100"
          >
            Sign out
          </button>
        </form>
      </div>

      <div className="mt-6 rounded border p-4 text-sm">
        <p className="font-medium">Verified Auth User ID (`auth.uid()`):</p>
        <code className="mt-1 block text-xs text-neutral-700">{user.id}</code>
      </div>
    </main>
  );
}
