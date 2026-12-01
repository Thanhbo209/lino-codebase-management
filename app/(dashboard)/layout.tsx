// app/(dashboard)/layout.tsx
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  SidebarProvider,
  SidebarInset,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { Separator } from "@/components/ui/separator";
import { AppSidebar } from "@/components/dashboard/app-sidebar";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  WorkspaceName,
  WorkspaceProvider,
} from "@/components/dashboard/workspace-context";
import {
  ACTIVE_WORKSPACE_COOKIE,
  type Workspace,
} from "@/lib/dashboard/workspaces";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-svh items-center justify-center bg-background text-sm text-muted-foreground">
          Loading workspace...
        </div>
      }
    >
      <AuthenticatedDashboard>{children}</AuthenticatedDashboard>
    </Suspense>
  );
}

async function AuthenticatedDashboard({
  children,
}: {
  children: React.ReactNode;
}) {
  await connection();

  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    redirect("/sign-in");
  }

  const cookieStore = await cookies();
  const sidebarState = cookieStore.get("sidebar_state")?.value;
  const { data: workspaceData, error: workspaceError } = await supabase
    .from("workspaces")
    .select("id, name, slug, is_personal, created_at")
    .order("is_personal", { ascending: false })
    .order("created_at", { ascending: true });
  const workspaces = (workspaceData ?? []) as Workspace[];
  const requestedWorkspaceId = cookieStore.get(
    ACTIVE_WORKSPACE_COOKIE,
  )?.value;
  const activeWorkspace =
    workspaces.find((workspace) => workspace.id === requestedWorkspaceId) ??
    workspaces.find((workspace) => workspace.is_personal) ??
    workspaces[0] ??
    null;

  if (workspaceError) {
    console.error("Unable to load the user's workspaces.", workspaceError);
  }

  return (
    <WorkspaceProvider
      key={activeWorkspace?.id ?? "no-workspace"}
      workspaces={workspaces}
      initialWorkspaceId={activeWorkspace?.id ?? null}
      initialError={
        workspaceError ? "Unable to load workspaces. Please refresh the page." : null
      }
    >
      <SidebarProvider defaultOpen={sidebarState !== "false"}>
        <AppSidebar
          user={{
            email: user.email ?? "",
            name:
              user.user_metadata?.full_name ??
              user.email?.split("@")[0] ??
              "User",
            avatarUrl: user.user_metadata?.avatar_url ?? "",
          }}
        />
        <SidebarInset className="min-h-svh bg-muted/30">
          <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center gap-3 border-b border-border bg-background/90 px-4 backdrop-blur supports-backdrop-filter:bg-background/75 sm:px-6">
            <SidebarTrigger className="-ml-1 rounded-lg" />
            <Separator orientation="vertical" className="h-5" />
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-sm font-semibold">
                <WorkspaceName />
              </span>
              <span className="hidden text-muted-foreground sm:inline">/</span>
              <span className="hidden text-sm text-muted-foreground sm:inline">
                Dashboard
              </span>
            </div>
            <ThemeToggle />
          </header>
          <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col p-4 sm:p-6 lg:p-8">
            {children}
          </main>
        </SidebarInset>
      </SidebarProvider>
    </WorkspaceProvider>
  );
}
