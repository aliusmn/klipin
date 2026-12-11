# Midtrans (payments)

Klipin uses **Midtrans Snap**, a payment page hosted by Midtrans (QRIS, e-wallets, virtual accounts, cards). The code
is in `apps/api/src/lib/midtrans.ts` and `apps/api/src/routes/billing.ts`. The pricing model is in [PRICING.md](PRICING.md).

Payment flow:

1. The user picks a plan or top-up on the billing page.
2. The API creates a Snap transaction and redirects the user to Midtrans.
3. Midtrans calls the webhook `POST ${PUBLIC_URL}/api/billing/midtrans/notify`. Klipin verifies the **SHA-512
   signature**, then **re-checks the status with the Midtrans Core API** before granting a plan or credits. The
   notification body is never trusted on its own.
4. After paying, the user returns to `/w/<id>/billing?order=…`. That page also asks the API to check the status
   (`/billing/payments/:orderId/sync`), so the payment is recorded even if the webhook has not arrived.

## Stage A: sandbox

1. Sign up at https://dashboard.midtrans.com and switch to the **Sandbox** environment (toggle at the top left).
2. **Settings → Access Keys** → copy the **Server Key** (starts with `SB-Mid-server-`).
3. Fill in `.env`:
   ```env
   MIDTRANS_SERVER_KEY=SB-Mid-server-...
   MIDTRANS_IS_PRODUCTION=false
   ```
   Then run `docker compose -f docker-compose.dev.yml up -d`.
4. **Webhook (optional locally):** Midtrans cannot reach `localhost`. The check when the user returns from the payment
   page is enough for testing. To test the webhook too, turn on the [tunnel](dev-tunnel.md) and set
   **Settings → Payment → Notification URL** to `https://<dev-domain>/api/billing/midtrans/notify`.
5. **Pay with the simulator:** choose a method on the Snap page, then complete it at
   https://simulator.sandbox.midtrans.com (QRIS, VA, …) or with a test card from the Midtrans docs.
6. Check the billing page history and, as the operator, `/admin` (an admin account, see the README).
7. **Referral:** sign up a second account through the first account's invite link, then make a first payment with the
   second account. The inviter gets 200 credits and the invitee 100.

## Stage B: production

1. Complete the Midtrans account activation (business details, bank account, documents) until **Production** is active.
2. Take the production Server Key and set:
   ```env
   MIDTRANS_SERVER_KEY=Mid-server-...
   MIDTRANS_IS_PRODUCTION=true
   ```
3. Set the production **Notification URL**: `https://yourdomain.com/api/billing/midtrans/notify`.
4. Enable the payment methods you want under **Settings → Payment**.
5. Make one small real transaction, then check the history and the admin dashboard.
