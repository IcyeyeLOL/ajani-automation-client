import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { whopCheckoutUrl, whopClient, whopConfig } from "@/lib/billing/whop";
import { hasClerkCredentials } from "@/lib/clerk/config";
import { provisionClerkWorkspace } from "@/lib/clerk/provisioning";
import { appUrl } from "@/lib/notifications/build-message";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function POST(request: Request, { params }: RouteContext<"/portal/builds/[buildId]/checkout">) {
  const config = whopConfig();
  if (!config || !hasClerkCredentials()) return new Response("Checkout is unavailable.", { status: 503 });
  const { buildId } = await params;
  if (!z.guid().safeParse(buildId).success) return new Response("Build not found.", { status: 404 });
  const origin = new URL(appUrl()).origin;
  if (request.headers.get("origin") !== origin) return new Response("Invalid checkout origin.", { status: 403 });

  const session = await auth();
  if (!session.userId) return new Response("Sign in to open checkout.", { status: 401 });
  try {
    const { organizationId } = await provisionClerkWorkspace(session.userId, session.orgId ?? null);
    const db = createSupabaseAdminClient();
    const { data: build, error: buildError } = await db.from("build_requests")
      .select("id,status,paid_at,stripe_checkout_session_id,whop_checkout_id,whop_checkout_url,whop_checkout_amount_cents")
      .eq("id", buildId).eq("organization_id", organizationId).maybeSingle();
    if (buildError) throw buildError;
    if (!build) return new Response("Build not found.", { status: 404 });
    const unavailable = () => Response.redirect(new URL(`/portal/builds/${buildId}?checkout=unavailable`, origin), 303);
    if (build.paid_at || build.stripe_checkout_session_id || build.status !== "quoted") return unavailable();

    const { data: quote, error: quoteError } = await db.from("build_request_quotes")
      .select("amount_cents,currency").eq("build_request_id", buildId).eq("review_status", "approved").maybeSingle();
    if (quoteError) throw quoteError;
    if (!quote || quote.currency !== "usd" || !Number.isSafeInteger(quote.amount_cents) || quote.amount_cents <= 0) return unavailable();
    const form = await request.formData();
    if (form.get("amountCents") !== String(quote.amount_cents)) return unavailable();

    if (build.whop_checkout_id) {
      const checkout = typeof build.whop_checkout_url === "string" && whopCheckoutUrl(build.whop_checkout_url, config.sandbox);
      return checkout && build.whop_checkout_amount_cents === quote.amount_cents ? Response.redirect(checkout, 303) : unavailable();
    }

    const checkout = await whopClient(config).checkoutConfigurations.create({
      account_id: config.accountId,
      mode: "payment",
      redirect_url: `${origin}/portal/billing`,
      metadata: { ajani_build_id: buildId },
      variant: {
        product_id: config.productId,
        title: "Ajani build delivery",
        description: "Payment for the custom build in your approved Ajani Flow quote. Track delivery in your Ajani Flow client portal.",
        currency: "usd",
        initial_price: quote.amount_cents / 100,
        billing_type: "one_time",
        visibility: "hidden",
        force_create_new_plan: true,
        stock: 1,
        unlimited_stock: false,
      },
    }, { idempotencyKey: `ajani-build-${buildId}-${quote.amount_cents}` });
    const checkoutUrl = checkout.purchase_url && whopCheckoutUrl(checkout.purchase_url, config.sandbox);
    if (!checkoutUrl || checkout.account_id !== config.accountId || !checkout.id.startsWith("ch_")) {
      throw new Error("invalid_whop_checkout");
    }

    const { data: saved, error } = await db.rpc("attach_whop_checkout", {
      p_build: buildId, p_organization: organizationId, p_id: checkout.id,
      p_url: checkoutUrl, p_amount: quote.amount_cents,
    });
    if (error) throw error;
    return saved === true ? Response.redirect(checkoutUrl, 303) : unavailable();
  } catch {
    return Response.redirect(new URL(`/portal/builds/${buildId}?checkout=unavailable`, origin), 303);
  }
}
