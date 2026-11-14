import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { BuildRegistrationForm } from "@/components/admin/build-registration-form";
import { AdminBuildsShell } from "@/components/admin/builds-shell";
import { isSampleMode } from "@/lib/admin/sample-mode";
import { requireAdminSession } from "@/lib/admin/session";
import "../../../builds.css";

export const metadata: Metadata = { title: "Register a live workspace | Ajani Automation", robots: { index: false, follow: false } };

export default async function RegisterBuildPage() {
  await requireAdminSession();
  const sampleMode = await isSampleMode();

  return <AdminBuildsShell sampleMode={sampleMode}>
    <Link className="admin-builds-back" href="/admin/builds">← All client builds</Link>
    <header className="admin-header">
      <h1>Register a live workspace</h1>
    </header>
    <article className="admin-panel admin-build-registration">
      {sampleMode ? <p className="admin-build-pad">Turn off sample data to register a workspace.</p> : <BuildRegistrationForm buildId={randomUUID()} />}
    </article>
  </AdminBuildsShell>;
}
