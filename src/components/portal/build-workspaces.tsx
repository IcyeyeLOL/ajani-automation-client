import Link from "next/link";
import type { PortalBuild } from "@/lib/portal/dashboard";
import styles from "@/app/portal/portal.module.css";

export function BuildWorkspaceLink({ href, title }: { href: string; title: string }) {
  return <a className={styles.workspaceLink} href={href} rel="noopener noreferrer" target="_blank">
    Open workspace
    <span aria-hidden="true">↗</span>
    <span className={styles.srOnly}> for {title} (opens in a new tab)</span>
  </a>;
}

export function BuildWorkspaces({ builds }: { builds: PortalBuild[] }) {
  const workspaces = builds.flatMap((build) => build.workspaceUrl
    ? [{ id: build.id, title: build.title, url: build.workspaceUrl, status: build.status, statusLabel: build.statusLabel }]
    : []);
  if (workspaces.length === 0) return null;

  return <section aria-labelledby="build-workspaces-heading" className={styles.workspaceSection}>
    <header className={styles.sectionHeading}>
      <div><h2 id="build-workspaces-heading">Your workspaces</h2><p>Open a build to work in its app. You may be asked to sign in there.</p></div>
    </header>
    <ul className={styles.workspaceList}>
      {workspaces.map((workspace) => <li key={workspace.id}>
        <div>
          <span className={styles.statusPill} data-status={workspace.status}><i />{workspace.statusLabel}</span>
          <h3>{workspace.title}</h3>
        </div>
        <div className={styles.workspaceActions}>
          <Link className={styles.workspaceProgressLink} href={"/portal/builds/" + workspace.id}>
            View progress<span className={styles.srOnly}> for {workspace.title}</span>
          </Link>
          <BuildWorkspaceLink href={workspace.url} title={workspace.title} />
        </div>
      </li>)}
    </ul>
  </section>;
}
