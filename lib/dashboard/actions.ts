"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { ACTIVE_WORKSPACE_COOKIE } from "@/lib/dashboard/workspaces";

const workspaceNameSchema = z
  .string()
  .trim()
  .min(1, "Enter a workspace name.")
  .max(80, "Workspace names must be 80 characters or fewer.");

const workspaceIdSchema = z.string().uuid();

export type WorkspaceActionState = {
  error?: string;
  attempt: number;
};

const activeWorkspaceCookieOptions = {
  httpOnly: true,
  maxAge: 60 * 60 * 24 * 365,
  path: "/",
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
};

export async function createWorkspace(
  previousState: WorkspaceActionState,
  formData: FormData,
): Promise<WorkspaceActionState> {
  const attempt = previousState.attempt + 1;
  const parsedName = workspaceNameSchema.safeParse(formData.get("name"));

  if (!parsedName.success) {
    return {
      error: parsedName.error.issues[0]?.message ?? "Invalid name.",
      attempt,
    };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    if (userError) {
      console.error("Unable to verify the user creating a workspace.", userError);
    }

    return {
      error: "Please sign in again before creating a workspace.",
      attempt,
    };
  }

  const slugBase =
    parsedName.data
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "workspace";
  const { data: workspace, error } = await supabase
    .from("workspaces")
    .insert({
      name: parsedName.data,
      slug: `${slugBase}-${randomUUID()}`,
      owner_id: user.id,
      is_personal: false,
    })
    .select("id")
    .single();

  if (error || !workspace) {
    if (error) {
      console.error("Unable to create a workspace.", error);
    }

    return {
      error: "Workspace could not be created. Please try again.",
      attempt,
    };
  }

  const cookieStore = await cookies();
  cookieStore.set(
    ACTIVE_WORKSPACE_COOKIE,
    workspace.id,
    activeWorkspaceCookieOptions,
  );
  revalidatePath("/dashboard");
  redirect("/dashboard");
}

export async function activateWorkspace(
  workspaceId: string,
): Promise<{ error?: string }> {
  const parsedId = workspaceIdSchema.safeParse(workspaceId);

  if (!parsedId.success) {
    return { error: "Workspace not found or access denied." };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    if (userError) {
      console.error("Unable to verify the user switching workspaces.", userError);
    }

    return { error: "Please sign in again before switching workspaces." };
  }

  const { data: workspace, error } = await supabase
    .from("workspaces")
    .select("id")
    .eq("id", parsedId.data)
    .maybeSingle();

  if (error || !workspace) {
    if (error) {
      console.error("Unable to verify workspace access.", error);
    }

    return { error: "Workspace not found or access denied." };
  }

  const cookieStore = await cookies();
  cookieStore.set(
    ACTIVE_WORKSPACE_COOKIE,
    workspace.id,
    activeWorkspaceCookieOptions,
  );
  revalidatePath("/dashboard");
  return {};
}
