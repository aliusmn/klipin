# Email (SMTP)

Email is used for:

- account verification (links last 24 hours);
- password reset (1 hour);
- product notifications, which users can turn off on the Account page:
  - clip rendered;
  - automatic post failed;
  - workspace credits running low.
- plan expiry reminders to the workspace owner, configured per workspace (workspace settings → "Pengingat langganan").
  These ignore the Account toggle above because they are billing notices.

## Development

Docker dev sends every email to **Mailpit**; nothing is actually delivered. The inbox is at http://localhost:8026.
The `SMTP_*` variables in `.env` are ignored by the dev compose file.

Without Docker: leave `SMTP_HOST` empty and the links are printed to the API log.

## Production

Any SMTP provider works: Brevo, Mailgun, Amazon SES, Resend, Postmark, or Gmail with an *app password* (low volume only).

```env
SMTP_HOST=smtp-relay.brevo.com
SMTP_PORT=587
SMTP_SECURE=false          # true for port 465
SMTP_USER=...
SMTP_PASS=...
MAIL_FROM="Klipin Studio <no-reply@yourdomain.com>"
REQUIRE_EMAIL_VERIFICATION=true
```

Checklist:

1. Verify the sending domain with the provider and add **SPF**, **DKIM** and **DMARC** DNS records. Without them, mail
   lands in spam or is rejected.
2. `MAIL_FROM` must use the verified domain.
3. Test the full flow: sign up → verification email → click the link; then forgot password → reset.
4. `REQUIRE_EMAIL_VERIFICATION=true` locks the studio until the link is clicked. Enable it only once SMTP is proven to work.
