# Deal emails

Every deal has its own email address, made from its street address plus a short random code,
for example `1234-oak-st-k7f3@<deal email domain>`. Anyone can CC or forward an email there, and the
email and its attachments show up on the deal (📧 Emails section in the deal, and the 📧 Emails tab
for searching every deal at once).

## How it works

```
Gmail ──► Cloudflare Email Routing (catch-all) ──► email-worker/worker.js
                                                    │ 1. POST /api/inbound-email/start   → logs it, returns a one-time upload link
                                                    │ 2. PUT raw .eml to Supabase Storage (no Vercel 4.5 MB limit)
                                                    └ 3. POST /api/inbound-email/process → files it on the deal
```

- **Forwarded emails** (Gmail, Outlook, Apple Mail) are filed under the original sender, date and
  subject; the person who forwarded it is shown. "Forward as attachment" files each attached email.
  Forward headers have no time zone, so the forwarder's time zone is assumed.
- **Duplicates**: the same email is filed once per deal, whether it is CC'd twice, re-delivered, or
  forwarded by two different people.
- **Unknown addresses**: filed as *Unfiled*. Only admins see these, in the Emails tab ("Unfiled only"),
  and can file each one on a deal.
- **Failures**: the raw email is saved before filing, so nothing is lost. Admins see failed
  deliveries at the top of the Emails tab with a *Try again* button.
- **Search** covers subject, people, body, attachment names, and the text inside PDFs and text files.
- **Attachments** are stored once by content in the private `deal-emails` bucket and opened through
  one-minute links, only for people who can see the email.

## Who sees what

| | User | Admin |
|---|---|---|
| Emails on deals, search, open attachments | ✓ | ✓ |
| Emails marked "Admins only" (e.g. shows the assignment fee) | | ✓ |
| Unfiled emails, failed deliveries, original .eml | | ✓ |
| Move an email to another deal, mark admins only, delete | | ✓ |

Rules are enforced in the database (`supabase/migrations/20261130000000_deal_emails.sql`).

## Setup (one time)

Email Routing only offers a catch-all (needed for one address per deal) on a domain's **apex**, and the
domain's DNS has to be on Cloudflare. So deal mail uses a whole domain: the new app domain works,
because the team's own mailboxes stay on their Google Workspace domain.

1. **Domain on Cloudflare.** Create a free Cloudflare account and add the new domain (easiest: buy it
   at Cloudflare Registrar, which sells at cost). If the app is on that domain too, point it at Vercel in
   Cloudflare DNS with the records Vercel shows (proxy off / grey cloud).
2. **Database.** Run `supabase/migrations/20261130000000_deal_emails.sql` (Supabase → SQL Editor). It
   adds the tables, gives every existing deal its address, and creates the private storage bucket.
3. **Vercel env vars** (Project → Settings → Environment Variables, Production), then redeploy:
   - `NEXT_PUBLIC_INBOUND_EMAIL_DOMAIN` = the domain, e.g. `example.com`
   - `INBOUND_EMAIL_SECRET` = a long random string (generate with `openssl rand -hex 32`)
4. **Worker.** Cloudflare → Workers & Pages → Create → Worker → name it `winvest-deal-email` → Edit
   code → paste `email-worker/worker.js` → Deploy. Then Settings → Variables and Secrets:
   - `APP_URL` = the app's address, e.g. `https://app.example.com`
   - `INBOUND_EMAIL_SECRET` (type Secret) = the same value as in Vercel
   - `VERCEL_BYPASS` (Secret, optional) = only if Vercel Deployment Protection is on for that URL:
     Vercel → Settings → Deployment Protection → Protection Bypass for Automation
5. **Email Routing.** Cloudflare → the domain → Email → Email Routing → Get started / Enable
   (it adds the MX and SPF records). Routing rules → Catch-all address → Action **Send to a Worker** →
   `winvest-deal-email` → Enabled.
6. **Test.** Open a deal, copy its address, and CC it on an email with a PDF. It should appear on the
   deal within a few seconds. Send one to `nobody@<domain>` and check it shows under Unfiled.

## Costs

- Cloudflare Email Routing: free, unlimited inbound, 25 MiB per email.
- Cloudflare Workers: free plan should do (the worker does almost no work itself). If the worker log
  shows `EXCEEDED_CPU`, switch to Workers Paid ($5/month).
- Supabase Storage: included in the Pro plan's storage (100 GB), then about $0.021 per GB-month.
- Vercel: the two calls per email are normal function runs.

## Later: "gather the Johnson emails and send them to …"

The data is ready for it: emails, people and attachment text are searchable per deal
(`search_deal_emails`), and each file has a stable id. Sending to outside addresses should be
admins only and logged (a new `email_sends` table), and the sender needs Cloudflare Email Sending
(Workers Paid) or another sending service.
