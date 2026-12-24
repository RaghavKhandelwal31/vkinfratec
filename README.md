# VK Infratec — Site Cash, Daily Work & Salary PWA

Mobile-first bilingual (`English` / `हिंदी`) ledger, site operations (**Daily Work**), and salary tracking PWA for **VK Infratec**, deployed on **Vercel + Supabase (Postgres + Storage)**.

## Architecture

- **Frontend:** React 19 + Vite 6 + Tailwind v4 PWA (`dist/client`, service worker precaching all built JS/CSS chunks).
- **API:** Hono server bundled to `api/_bundle.js` via `scripts/bundle-api.mjs`, running as a Vercel serverless function.
- **Database:** Supabase Postgres 17 via Drizzle ORM (`drizzle-pg/*.sql`), Row Level Security enabled on every public table.
- **Private Storage:** Supabase Storage bucket (`vkinfratec-receipts`, private) for bill photos, material challan slips, salary proofs, and deposit slips.

## Environment Variables

Configure these environment variables in Vercel (Production / Preview) and in your local `.env.local` (never commit values):

- `DATABASE_URL` — Supabase Postgres connection string (Supavisor transaction pooler port `6543` for Vercel runtime, or direct/session URL for migrations).
- `SESSION_SECRET` — Random secret of at least **32 characters** used to sign `HttpOnly` HMAC-SHA256 session cookies.
- `SUPABASE_URL` — Supabase project HTTPS URL.
- `SUPABASE_SERVICE_ROLE_KEY` — Server-only Supabase service role key (alternative name accepted: `SUPABASE_SECRET_KEY`). Never expose this to the client or prefix it with `VITE_`.
- `SUPABASE_STORAGE_BUCKET` — Private Storage bucket name (defaults to `vkinfratec-receipts`).

See `.dev.vars.example` for a blank template listing variable names without values.

## Local Development

**Requirements:** Node.js **>= 22.19.0**.

```bash
npm ci
npm run typecheck
npm test
npm run build
npm run dev
```

Automated tests run completely offline against an isolated in-memory Postgres 17 instance (`@electric-sql/pglite`) and never contact live Supabase or Vercel.

## Postgres Migrations (`drizzle-pg/`)

Never edit an already-applied migration file. Add a new numbered SQL file in `drizzle-pg/`.

Always preview pending migrations first with `--dry-run`:

```bash
npm run db:migrate:pg -- --dry-run
```

Apply migrations only when you explicitly confirm the exact database hostname from `DATABASE_URL`:

```bash
npm run db:migrate:pg -- --confirm-target=<database-host>
```

Applied filenames are recorded in the `schema_migrations` table, so re-running is safe and idempotent.

## First Owner Account

No default login accounts or PINs are seeded automatically. Create or reset an Owner account using the interactive script (`scripts/create-owner.ts`), which prompts for the 4-digit PIN securely without storing it in git or shell history:

```bash
npm run owner:create
npm run owner:reset-pin
```

## Production Deployment (Vercel)

Production deploys **only** through Vercel. `npm run deploy` is intentionally disabled so nobody accidentally deploys to the legacy Cloudflare target.

1. Push reviewed commits to your branch or merge into `main` (Vercel auto-deploys connected branches, or run `npx vercel deploy --prod` manually when authorized).
2. Confirm any new `drizzle-pg/*.sql` migrations have been reviewed, backed up, and applied before promoting code that relies on new columns/tables.
3. Verify read-only endpoints after deployment:
   - `/` returns `200`
   - `/sw.js` returns `200` with the expected cache version
   - `/api/health` returns `200`
   - `/api/auth/session` returns `200` with `{"user":null}`
   - `/api/ops/bootstrap` returns `401`

## Rollback

- **Code rollback:** Promote the previous known-good deployment in the Vercel dashboard (Deployments → Promote to Production) or via `vercel rollback`. Additive schema migrations keep older code compatible.
- **Database rollback:** Never run destructive resets automatically. Use Supabase Dashboard backups / Point-in-Time Recovery (if enabled on your plan) or restore from an exported SQL backup after confirming maintenance mode so new entries are not lost.

## Backups

- Export periodic logical SQL backups from Supabase (`pg_dump` or Supabase Dashboard backups) and store them encrypted outside the repository.
- Periodically copy receipt/slip images from the private `vkinfratec-receipts` Storage bucket to cold backup storage.
- Remember that free-tier Supabase projects pause after 7 days of inactivity and can be resumed from the Supabase Dashboard.

## Legacy Cloudflare Stack

The repository retains `wrangler.jsonc` and historical D1 migrations (`drizzle/`) purely as a read-only archive from before the Vercel + Supabase migration:

- Custom domain routes claiming `vkinfratec.com` have been removed from `wrangler.jsonc`.
- Legacy D1 migration scripts were renamed to `npm run legacy:d1-migrate-local` and `npm run legacy:d1-migrate-remote`.
- `npm run deploy` prints a warning and exits with status `1`.
