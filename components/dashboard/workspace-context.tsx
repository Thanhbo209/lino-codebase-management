"use client";

import {
  createContext,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from "react";

const workspaceOptions = [
  { id: "personal", name: "Personal Workspace" },
  { id: "codebase", name: "Codebase Workspace" },
] as const;

type WorkspaceId = (typeof workspaceOptions)[number]["id"];

interface WorkspaceContextValue {
  selectedWorkspace: (typeof workspaceOptions)[number];
  selectWorkspace: (workspaceId: WorkspaceId) => void;
}

const storageKey = "lino-selected-workspace";
const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);
let currentWorkspaceId: WorkspaceId = "personal";
const workspaceListeners = new Set<() => void>();

function isWorkspaceId(value: string): value is WorkspaceId {
  return workspaceOptions.some((workspace) => workspace.id === value);
}

function getWorkspaceSnapshot(): WorkspaceId {
  try {
    const savedWorkspaceId = window.localStorage.getItem(storageKey);

    if (savedWorkspaceId && isWorkspaceId(savedWorkspaceId)) {
      currentWorkspaceId = savedWorkspaceId;
    }
  } catch (error) {
    console.error("Unable to read the selected workspace from local storage.", error);
  }

  return currentWorkspaceId;
}

function subscribeToWorkspace(listener: () => void) {
  workspaceListeners.add(listener);
  const handleStorage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) {
      listener();
    }
  };
  window.addEventListener("storage", handleStorage);

  return () => {
    workspaceListeners.delete(listener);
    window.removeEventListener("storage", handleStorage);
  };
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const selectedWorkspaceId = useSyncExternalStore(
    subscribeToWorkspace,
    getWorkspaceSnapshot,
    () => "personal"
  );

  function selectWorkspace(workspaceId: WorkspaceId) {
    currentWorkspaceId = workspaceId;
    try {
      window.localStorage.setItem(storageKey, workspaceId);
    } catch (error) {
      console.error("Unable to save the selected workspace to local storage.", error);
    }
    workspaceListeners.forEach((listener) => listener());
  }

  const selectedWorkspace =
    workspaceOptions.find((workspace) => workspace.id === selectedWorkspaceId) ??
    workspaceOptions[0];

  return (
    <WorkspaceContext.Provider value={{ selectedWorkspace, selectWorkspace }}>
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

  return <>{selectedWorkspace.name}</>;
}
