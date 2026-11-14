"use client";

import { startTransition, useActionState, useState, type FormEvent } from "react";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { initialAdminActionState, type AdminActionState, type BuildRegistrationLookupState } from "@/app/admin/action-state";
import { findBuildRegistrationWorkspaceAction, registerLiveBuildAction } from "@/app/admin/actions";
import { withRenewedSignIn } from "@/lib/admin/fresh-session";
import { BUILD_LINK_MAX_LENGTH } from "@/lib/builds/conversation";

function withConnectionFeedback<State extends AdminActionState>(action: (state: State, data: FormData) => Promise<State>) {
  const renewed = withRenewedSignIn(action);
  return async (state: State, data: FormData): Promise<State> => {
    try {
      return await renewed(state, data);
    } catch (error) {
      if (isRedirectError(error)) throw error;
      return { ...state, status: "error", message: "Check your connection and try again." };
    }
  };
}

const lookupWorkspace = withConnectionFeedback(findBuildRegistrationWorkspaceAction);
const registerBuild = withConnectionFeedback(registerLiveBuildAction);

function submitForm(event: FormEvent<HTMLFormElement>, action: (data: FormData) => void, pending: boolean) {
  event.preventDefault();
  if (pending) return;
  const data = new FormData(event.currentTarget);
  startTransition(() => action(data));
}

export function BuildRegistrationForm({ buildId }: { buildId: string }) {
  const [lookup, lookupAction, lookingUp] = useActionState<BuildRegistrationLookupState, FormData>(lookupWorkspace, initialAdminActionState);
  const [saved, saveAction, saving] = useActionState(registerBuild, initialAdminActionState);
  const [requestId] = useState(buildId);

  return <>
    <form className="admin-build-pad" onSubmit={(event) => submitForm(event, lookupAction, lookingUp || saving)}>
      <label className="admin-field">
        <span>Client’s Ajani sign-in email</span>
        <input autoComplete="off" name="email" required type="email" />
      </label>
      <footer className="admin-form-footer admin-workspace-footer">
        <p className={`admin-form-message ${lookup.status}`} role="status">{lookup.message}</p>
        <button disabled={lookingUp || saving} type="submit">{lookingUp ? "Finding…" : "Find client workspaces"}</button>
      </footer>
    </form>

    {!lookingUp && lookup.status === "success" && lookup.workspaces?.length ? (
      <form className="admin-build-pad admin-build-registration-fields" key={lookup.email} onSubmit={(event) => submitForm(event, saveAction, saving)}>
        <input name="buildId" type="hidden" value={requestId} />
        <input name="clientId" type="hidden" value={lookup.clientId} />
        <input name="email" type="hidden" value={lookup.email} />
        <label className="admin-field">
          <span>Workspace for {lookup.email}</span>
          <select defaultValue="" name="organizationId" required>
            <option value="" disabled>Choose the client workspace</option>
            {lookup.workspaces.map((item) => <option key={item.id} value={item.id}>{item.label} ({item.clerkId})</option>)}
          </select>
        </label>
        <label className="admin-field">
          <span>Build name</span>
          <input maxLength={160} name="title" required />
        </label>
        <label className="admin-field">
          <span>What was delivered (optional)</span>
          <textarea maxLength={4000} name="scope" rows={3} />
        </label>
        <label className="admin-field">
          <span>Workspace URL</span>
          <input maxLength={BUILD_LINK_MAX_LENGTH} name="workspaceUrl" placeholder="https://workspace.example.com" required type="url" />
          <small>Use the workspace address without access tokens.</small>
        </label>
        <footer className="admin-form-footer admin-workspace-footer">
          <p className={`admin-form-message ${saved.status}`} role="status">{saved.message || "The build will appear as Live in the selected client workspace."}</p>
          <button disabled={saving} type="submit">{saving ? "Registering…" : "Confirm and register live build"}</button>
        </footer>
      </form>
    ) : null}
  </>;
}
