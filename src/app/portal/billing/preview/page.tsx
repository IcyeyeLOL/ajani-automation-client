import Link from "next/link";
import { notFound } from "next/navigation";
import { portalSampleMode } from "@/lib/portal/dashboard";
import styles from "../../portal.module.css";

export default async function BillingPreview({ searchParams }: PageProps<"/portal/billing/preview">) {
  if (!portalSampleMode()) notFound();
  const paid = (await searchParams).payment === "sample";
  return <div className={styles.page}>
    <header className={styles.pageHeader}>
      <div>
        <p className={styles.eyebrow}>Sample client · Checkout preview</p>
        <h1>{paid ? "Payment confirmed" : "Ajani Build Services"}</h1>
        <span>{paid ? "This is how a confirmed payment looks in the portal." : "One-time payment for the custom build in your approved Ajani Flow quote."}</span>
      </div>
    </header>
    <div className={styles.dataNotice} role="status">Simulation. This page does not contact Whop or charge a card.</div>
    <section className={styles.workspaceSection} aria-label="Sample payment">
      <h2>{paid ? "Sample payment record" : "Approved build quote"}</h2>
      <p>Lead intake and booking handoff</p>
      <p><strong>$1,000.00 USD</strong> · {paid ? "Paid" : "One-time payment"}</p>
      {paid
        ? <Link className={styles.workspaceLink} href="/portal/billing/preview">Restart checkout preview</Link>
        : <Link className={styles.workspaceLink} href="/portal/billing/preview?payment=sample">Simulate successful payment</Link>}
    </section>
  </div>;
}
