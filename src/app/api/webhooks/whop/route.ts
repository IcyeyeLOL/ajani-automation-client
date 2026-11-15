import { unwrapWebhook } from "@whop/sdk/helpers";
import { z } from "zod";
import { usdCents, whopClient, whopConfig } from "@/lib/billing/whop";
import { readLimitedText } from "@/lib/http/read-limited-json";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const eventSchema = z.object({
  type: z.string(),
  data: z.object({ id: z.string().regex(/^pay_[a-zA-Z0-9]+$/).max(100) }),
});

export async function POST(request: Request) {
  const config = whopConfig();
  if (!config) return new Response(null, { status: 503 });
  const body = await readLimitedText(request, 512 * 1024);
  if (body.status !== "ok") return new Response(null, { status: body.status === "too_large" ? 413 : 400 });

  let event: Record<string, unknown>;
  try {
    event = unwrapWebhook(body.text, { headers: Object.fromEntries(request.headers), key: config.webhookKey });
  } catch {
    return new Response(null, { status: 401 });
  }
  if (event?.type !== "payment.succeeded") return new Response(null, { status: 204 });
  const parsed = eventSchema.safeParse(event);
  if (!parsed.success) return new Response(null, { status: 400 });

  try {
    const payment = await whopClient(config).payments.retrieve({ id: parsed.data.data.id });
    const buildId = z.guid().safeParse(payment.metadata?.ajani_build_id);
    if (payment.account_id !== config.accountId || payment.product_id !== config.productId || !buildId.success) return new Response(null, { status: 204 });
    const subtotal = usdCents(payment.subtotal);
    const total = usdCents(payment.total);
    if (payment.status !== "paid" || payment.promo_code_id || !payment.paid_at || !payment.checkout_configuration_id || !subtotal || !total) {
      throw new Error("invalid_whop_payment");
    }

    const { data, error } = await createSupabaseAdminClient().rpc("record_whop_build_payment", {
      p_build: buildId.data, p_payment: payment.id, p_checkout: payment.checkout_configuration_id,
      p_subtotal: subtotal, p_total: total, p_paid_at: payment.paid_at,
    });
    if (error || data !== true) throw new Error("whop_payment_not_reconciled");
    return new Response(null, { status: 204 });
  } catch {
    console.error("Whop payment reconciliation failed", { paymentId: parsed.data.data.id });
    return new Response(null, { status: 503 });
  }
}
