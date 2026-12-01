"use client";

import { useActionState, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { createWorkspace } from "@/lib/dashboard/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface CreateWorkspaceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CreateWorkspaceDialog({
  open,
  onOpenChange,
}: CreateWorkspaceDialogProps) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => onOpenChange(nextOpen)}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/30 backdrop-blur-[2px] data-open:animate-in data-closed:animate-out data-open:fade-in-0 data-closed:fade-out-0" />
        <Dialog.Popup className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-popover p-6 text-popover-foreground shadow-xl outline-none data-open:animate-in data-closed:animate-out data-open:fade-in-0 data-closed:fade-out-0 data-open:zoom-in-95 data-closed:zoom-out-95">
          <div className="space-y-2">
            <Dialog.Title className="text-lg font-semibold tracking-tight">
              Create workspace
            </Dialog.Title>
            <Dialog.Description className="text-sm text-muted-foreground">
              Create a workspace owned by your account. You can switch to it
              from this menu.
            </Dialog.Description>
          </div>
          {open && <CreateWorkspaceForm />}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function CreateWorkspaceForm() {
  const [state, formAction, isPending] = useActionState(createWorkspace, {
    attempt: 0,
  });
  const [workspaceName, setWorkspaceName] = useState("");
  const [dismissedAttempt, setDismissedAttempt] = useState(-1);

  return (
    <form
      action={formAction}
      className="mt-6 space-y-4"
      onSubmit={() => setDismissedAttempt(state.attempt)}
    >
      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="workspace-name">
          Workspace name
        </label>
        <Input
          autoFocus
          disabled={isPending}
          id="workspace-name"
          maxLength={80}
          name="name"
          onChange={(event) => {
            setWorkspaceName(event.currentTarget.value);
            setDismissedAttempt(state.attempt);
          }}
          placeholder="My workspace"
          required
          value={workspaceName}
        />
      </div>

      {state.error && state.attempt !== dismissedAttempt && !isPending && (
        <p className="text-sm text-destructive" role="alert">
          {state.error}
        </p>
      )}

      <div className="flex justify-end gap-2">
        <Dialog.Close
          render={
            <Button disabled={isPending} type="button" variant="outline" />
          }
        >
          Cancel
        </Dialog.Close>
        <Button disabled={isPending} type="submit">
          {isPending ? "Creating..." : "Create workspace"}
        </Button>
      </div>
    </form>
  );
}
