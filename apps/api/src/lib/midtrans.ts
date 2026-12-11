import crypto from "node:crypto";
import { config } from "../config.js";

/**
 * Midtrans Snap (hosted payment page: QRIS, e-wallets, virtual accounts, cards).
 * Flow: create transaction → redirect the user to redirect_url → Midtrans calls our notification URL
 * (`${PUBLIC_URL}/api/billing/midtrans/notify`, set it in the Midtrans dashboard) → we re-check the status
 * through the Core API before granting anything.
 */

const snapBase = () => (config.midtrans.isProduction ? "https://app.midtrans.com" : "https://app.sandbox.midtrans.com");
const apiBase = () => (config.midtrans.isProduction ? "https://api.midtrans.com" : "https://api.sandbox.midtrans.com");
const authHeader = () => `Basic ${Buffer.from(`${config.midtrans.serverKey}:`).toString("base64")}`;

export const midtransConfigured = () => Boolean(config.midtrans.serverKey);

export type SnapItem = { id: string; name: string; price: number; quantity: number };

export async function createSnapTransaction(opts: {
  orderId: string;
  amount: number;
  items: SnapItem[];
  customer: { name: string; email: string };
  finishUrl: string;
}): Promise<{ token: string; redirectUrl: string }> {
  const res = await fetch(`${snapBase()}/snap/v1/transactions`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", authorization: authHeader() },
    body: JSON.stringify({
      transaction_details: { order_id: opts.orderId, gross_amount: opts.amount },
      item_details: opts.items.map((i) => ({ ...i, name: i.name.slice(0, 50) })),
      customer_details: { first_name: opts.customer.name.slice(0, 50), email: opts.customer.email },
      callbacks: { finish: opts.finishUrl },
      expiry: { unit: "hours", duration: 24 },
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { token?: string; redirect_url?: string; error_messages?: string[] };
  if (!res.ok || !body.token || !body.redirect_url) {
    throw new Error(`Midtrans ${res.status}: ${body.error_messages?.join("; ") ?? "gagal membuat transaksi"}`);
  }
  return { token: body.token, redirectUrl: body.redirect_url };
}

export type MidtransStatus = {
  order_id: string;
  status_code: string;
  gross_amount: string;
  transaction_status: string;
  fraud_status?: string;
  payment_type?: string;
  transaction_id?: string;
  signature_key?: string;
};

/** Authoritative status straight from Midtrans (never trust the notification body alone). */
export async function fetchTransactionStatus(orderId: string): Promise<MidtransStatus | null> {
  const res = await fetch(`${apiBase()}/v2/${encodeURIComponent(orderId)}/status`, {
    headers: { accept: "application/json", authorization: authHeader() },
  });
  const body = (await res.json().catch(() => null)) as MidtransStatus | null;
  // Unknown orders come back as HTTP 200 with status_code "404" (the user never opened the payment page).
  if (!res.ok || !body || body.status_code === "404") return null;
  return body;
}

/** signature_key = SHA512(order_id + status_code + gross_amount + server_key). */
export function verifySignature(n: MidtransStatus): boolean {
  if (!n.signature_key || !config.midtrans.serverKey) return false;
  const expected = crypto
    .createHash("sha512")
    .update(`${n.order_id}${n.status_code}${n.gross_amount}${config.midtrans.serverKey}`)
    .digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(n.signature_key);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Map a Midtrans transaction status to ours. */
export function outcome(s: MidtransStatus): "paid" | "pending" | "failed" | "expired" | "canceled" | "refunded" {
  switch (s.transaction_status) {
    case "settlement":
      return "paid";
    case "capture":
      // Card payments: "challenge" means the fraud check holds it for manual review in the dashboard.
      return s.fraud_status === "accept" ? "paid" : "pending";
    case "pending":
    case "authorize":
      return "pending";
    case "expire":
      return "expired";
    case "cancel":
      return "canceled";
    case "refund":
    case "partial_refund":
    case "chargeback":
    case "partial_chargeback":
      return "refunded";
    default:
      return "failed"; // deny, failure
  }
}

export function newOrderId() {
  return `KLP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}
