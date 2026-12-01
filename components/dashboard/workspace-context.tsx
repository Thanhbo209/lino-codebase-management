"use client";

import {
  createContext,
  useContext,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { activateWorkspace } from "@/lib/dashboard/actions";
import type { Workspace } from "@/lib/dashboard/workspaces";

interface WorkspaceContextValue {
  workspaces: Workspace[];
  selectedWorkspace: Workspace | null;
  selectWorkspace: (workspaceId: string) => Promise<void>;
  isSwitching: boolean;
  error: string | null;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({
  children,
  workspaces,
  initialWorkspaceId,
  initialError = null,
}: {
  children: ReactNode;
  workspaces: Workspace[];
  initialWorkspaceId: string | null;
  initialError?: string | null;
}) {
  const router = useRouter();
  const [selectedWorkspaceId, setSelectedWorkspaceId] =
    useState(initialWorkspaceId);
  const [isSwitching, setIsSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function selectWorkspace(workspaceId: string) {
    if (
      isSwitching ||
      !workspaces.some((workspace) => workspace.id === workspaceId)
    ) {
      return;
    }

    setError(null);
    setIsSwitching(true);

    try {
      const result = await activateWorkspace(workspaceId);

      if (result.error) {
        setError(result.error);
        return;
      }

      setError(null);
      setSelectedWorkspaceId(workspaceId);
      router.refresh();
    } catch (error) {
      console.error("Unable to switch workspaces.", error);
      setError("Workspace could not be switched. Please try again.");
    } finally {
      setIsSwitching(false);
    }
  }

  const selectedWorkspace =
    workspaces.find((workspace) => workspace.id === selectedWorkspaceId) ?? null;

  return (
    <WorkspaceContext.Provider
      value={{
        workspaces,
        selectedWorkspace,
        selectWorkspace,
        isSwitching,
        error: error ?? initialError,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);

  if (!context) {
    throw new Error("useWorkspace must be used within a WorkspaceProvider.");
  }

  return context;
}

export function WorkspaceName() {
  const { selectedWorkspace } = useWorkspace();
  return selectedWorkspace?.name ?? "No workspace";
}
