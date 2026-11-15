"use client";

import { useActionState } from "react";
import { initialAdminActionState } from "@/app/admin/action-state";
import { publishWhopBuildQuoteAction } from "@/app/admin/actions";

export function BuildQuoteForm({ buildId }: { buildId: string }) {
  const [state, action, pending] = useActionState(publishWhopBuildQuoteAction, initialAdminActionState);
  return <form action={action} className="admin-build-pad">
    <input name="buildId" type="hidden" value={buildId} />
    <label className="admin-field">
      <span>Approved one-time amount in USD</span>
      <input name="amount" inputMode="decimal" placeholder="1250.00" required maxLength={11} />
      <small>The client can pay through Whop once you publish the quote. Contact Ajani billing to change a quote after checkout has been opened.</small>
    </label>
    <footer className="admin-form-footer admin-workspace-footer">
      <p className={`admin-form-message ${state.status}`} role="status">{state.message}</p>
      <button disabled={pending} type="submit">{pending ? "Publishing…" : "Publish quote"}</button>
    </footer>
  </form>;
}
