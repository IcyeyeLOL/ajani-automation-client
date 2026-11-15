import "server-only";

import { WhopClient } from "@whop/sdk";

export function whopConfig() {
  const token = process.env.WHOP_API_KEY?.trim();
  const accountId = process.env.WHOP_ACCOUNT_ID?.trim();
  const productId = process.env.WHOP_BUILD_PRODUCT_ID?.trim();
  const webhookKey = process.env.WHOP_WEBHOOK_SECRET?.trim();
  return token && accountId?.startsWith("biz_") && productId?.startsWith("prod_") && webhookKey
    ? { token, accountId, productId, webhookKey, sandbox: process.env.WHOP_SANDBOX === "true" }
    : null;
}

export function whopClient(config: NonNullable<ReturnType<typeof whopConfig>>) {
  return new WhopClient({
    token: config.token, apiVersionDate: "2026-11-13-1", timeoutInSeconds: 10,
    ...(config.sandbox ? { baseUrl: "https://sandbox-api.whop.com/api/v1" } : {}),
  });
}

export function whopCheckoutUrl(value: string, sandbox: boolean) {
  try {
    const origin = sandbox ? "https://sandbox.whop.com" : "https://whop.com";
    const url = new URL(value, origin);
    return url.origin === origin && !url.username && !url.password && url.pathname.startsWith("/checkout/")
      ? url.href : null;
  } catch {
    return null;
  }
}

export function usdCents(money: { amount: string; currency: string } | null) {
  if (!money || money.currency !== "usd" || !/^\d{1,8}(?:\.\d{1,2})?$/.test(money.amount)) return null;
  const [whole, fraction = ""] = money.amount.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return cents > 0 && cents <= 2147483647 ? cents : null;
}
