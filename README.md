# Winvestment Deal Tracker

Replacement for the old Winvestment deal tracker. Same look, real per-person logins, a proper database, live updates, and a history of who changed what.

## Stack
- Next.js 15 (App Router, TypeScript), hosted on Vercel
- Supabase: Postgres database, logins, row-level security, realtime

## Run it locally
```bash
npm install
npx supabase start          # needs Docker; prints local keys (already in .env.local for the CLI defaults)
npx supabase db reset       # applies supabase/migrations
npm run dev
```
The first account created becomes an admin. Admins add everyone else from the ADMIN button.

## Permissions
| | User | Admin |
|---|---|---|
| View, add, edit deals | ✓ | ✓ |
| Delete deals | | ✓ |
| Manage people, import, download backups | | ✓ |
| WinFin, monthly P&L, platform logins | | ✓ |

Rules live in `supabase/migrations` (row-level security), not just in the screens.

## Importing from the old tracker
ADMIN → Import → choose the old tracker's JSON export. Deals with the same id are replaced, so it can be re-run with newer exports until switch-over. Every upload is also stored whole in the `imports` table.

## Deal emails
Each deal has its own address; emails CC'd or forwarded there are filed on the deal and searchable. Setup and details: [docs/deal-emails.md](docs/deal-emails.md).

## Where things are
- `src/lib/dealModel.ts`: stages, checklist, next task, last activity, alerts
- `src/lib/legacyImport.ts`: old JSON export → new tables
- `src/components/`: screens
- `src/lib/email/`: reading and filing incoming deal emails
- `email-worker/`: the Cloudflare email worker
- `supabase/migrations/`: database tables and permissions

Never commit real data or keys. `/data/` and `.env*` are git-ignored.
