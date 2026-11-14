"use client";

import { startTransition, useActionState, type FormEvent } from "react";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { initialAdminActionState, type AdminActionState } from "@/app/admin/action-state";
import { saveBuildWorkspaceAction } from "@/app/admin/actions";
import { withRenewedSignIn } from "@/lib/admin/fresh-session";
import { BUILD_LINK_MAX_LENGTH } from "@/lib/builds/conversation";

const renewedSave = withRenewedSignIn(saveBuildWorkspaceAction);

async function saveWorkspace(state: AdminActionState, formData: FormData): Promise<AdminActionState> {
  try {
    return await renewedSave(state, formData);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return { status: "error", message: "Check your connection and try saving again." };
  }
}

export function BuildWorkspaceForm({ buildId, sampleMode, workspaceUrl }: { buildId: string; sampleMode: boolean; workspaceUrl: string | null }) {
  const [state, action, pending] = useActionState(saveWorkspace, initialAdminActionState);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || sampleMode) return;
    const formData = new FormData(event.currentTarget);
    startTransition(() => action(formData));
  }

  return <form className="admin-build-pad" onSubmit={submit}>
    <input name="buildId" type="hidden" value={buildId} />
    {sampleMode ? <input name="sample" type="hidden" value="1" /> : null}
    <label className="admin-field">
      <span>Workspace URL</span>
      <input defaultValue={workspaceUrl ?? ""} disabled={sampleMode} maxLength={BUILD_LINK_MAX_LENGTH} name="workspaceUrl" placeholder="https://workspace.example.com" type="url" />
      <small>Use the client’s workspace address without access tokens. Clear the field to remove the link from the portal.</small>
    </label>
    <footer className="admin-form-footer admin-workspace-footer">
      <p aria-live="polite" className={`admin-form-message ${state.status}`} role="status">{sampleMode ? "Sample data is on. Turn it off to save a link." : state.message}</p>
      <button disabled={pending || sampleMode} type="submit">{pending ? "Saving…" : "Save workspace link"}</button>
    </footer>
  </form>;
}
