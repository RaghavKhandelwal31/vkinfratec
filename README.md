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

### Try the app on demo data (`npm run dev:local`)

`npm run dev:local` starts the real app and the real API on an in-memory database filled with demo sites, machines, workers and entries (`scripts/dev-local/`). It never touches Supabase, and everything resets when you stop it. It listens on all network addresses, so a phone on the same Wi-Fi can open `http://<this-PC's-IP>:5173`.

| Login | PIN | Who |
|---|---|---|
| 9999999999 | 1234 | Vikram sir (Owner) |
| 9876543210 | 1111 | Ramesh: new design, cash + site work, cash counts on |
| 9876543212 | 3333 | Mahesh (मुंशी): new design, site work only |
| 9876543211 | 2222 | Suresh: current design |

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

Applied filenames are recorded in `public.schema_migrations` (with Row Level Security enabled) in the same transaction that applies each file, so re-running is safe and idempotent. `--dry-run` is read-only: it never creates `schema_migrations`.

`npm run db:generate` (drizzle-kit) only writes a reference diff into the gitignored `drizzle-kit-out/` folder; copy what you need into a new numbered `drizzle-pg/*.sql` file.

### `0007_idempotency_and_indexes.sql`

Adds the `idempotency_keys` table and a few partial indexes. Code from this release keeps working if it is deployed before this migration (creates simply aren't de-duplicated until the table exists), but apply the migration first as usual.

For **production** migrations when `DATABASE_URL` is not set locally, apply the exact SQL of the new file through the Supabase MCP `apply_migration` tool **before** deploying the code, then insert the matching `.sql` filename row into `public.schema_migrations` (and confirm RLS is enabled on all public tables) so `npm run db:migrate:pg` stays accurate.

## First Owner Account

No default login accounts or PINs are seeded automatically. Create or reset an Owner account in the Postgres database named by `DATABASE_URL` using the interactive script (`scripts/create-owner.ts`). It prompts for the 4-digit PIN securely without storing it in git or shell history, and, like the migration runner, refuses to run unless you confirm the exact database host:

```bash
npm run owner:create -- --confirm-target=<database-host>
npm run owner:reset-pin -- --confirm-target=<database-host>
```

`owner:create` only works while no Owner exists. `owner:reset-pin` also clears PIN lockouts and signs out that Owner's existing sessions.

## Data Safety Rules (API)

- **Safe retries (`Idempotency-Key` header):** `POST /api/admin/handovers`, `/api/ledger/cash-counts`, `/api/salary/payees`, `/api/salary/payments`, `/api/ops/machine-logs`, `/api/ops/fuel`, and `/api/ops/materials` accept an optional `Idempotency-Key` (8–80 letters, digits, `-` or `_`). Send a fresh random key for each new record and reuse it when retrying; a retry returns the saved record (`200`, `idempotent: true`) instead of creating a duplicate. Reusing a key for a different request or person returns `409 IDEMPOTENCY_CONFLICT`. Cash entries keep using `clientMutationId`.
- **Photos never overwrite:** storage keys include a hash of the photo, so re-sending the same photo succeeds without change, the Owner can replace a photo (the old file is kept), and supervisors still cannot replace one. Photo uploads accept a raw image body or a multipart form with a `file` field.
- **All-or-nothing changes:** creating or editing a person (with their sites), creating money records with their audit row, and deleting people or sites each run in one database transaction. Deletes that other records still depend on return `409 HISTORY_PROTECTED` (or `HAS_REPORTEES`) and change nothing.
- **Viewer needs Cash access:** a supervisor's Viewer access (and Salary View and Cash Counts) only applies while their own Cash access is on; turning Cash off clears them. Owner accounts cannot be disabled.

## Simplification Switches & Last Active

- **Optional Cash Counts (`users.cash_count_start_at`):** Cash counts are **off by default** (`NULL`) for every supervisor so new or existing supervisors are never marked overdue or shown hidden balances unless the Owner explicitly turns **Cash Counts: ON** in **Manage**. Enabling it sets `cash_count_start_at` to that moment, making the first weekly count due **7 days later** (unless a surprise count is requested). Turning it back off keeps all existing counts and history visible to the Owner while removing reminders, handover blocks, and Daily Summary pending items.
- **Minimal Supervisor Menu:** By default, a supervisor with no special flags or history sees only **New Entry** and **My Entries**. **Handovers** appears once they have any pending or past handover, **Daily Work** only with Daily Work access, **Salary** only for a linked payee, **Salary Cash** only when a courier job is waiting, **Review Others** only for a reviewer, and **Cash Count** only when enabled by the Owner.
- **Viewer Excel downloads:** a supervisor with Viewer access sees the **Download Excel** button in the read-only All Entries screen and gets everyone's entries with the screen's filters (`GET /api/admin/export.csv`). With **Salary View** on, they can also download the salary Excel (`GET /api/salary/export.csv`). Blind count rule: while the Viewer's own cash count is due, the ledger download pauses (`409 OWN_COUNT_PENDING`) until they submit the count.
- **New design for supervisors (`app_settings` key `new_ui_user_ids`):** the Owner turns **New design: ON** per supervisor in **Manage** (audited). That person then gets the simple Hindi-first screens in `src/client/simple/`: Home with the money buttons and a to-do list, My Entries, Site Work as a daily checklist (attendance, each machine, diesel/material arrived or used, stock left, past 7 days), and Me. The choice is read once at app start or login, so a background refresh never swaps screens in the middle of a form. Salary, salary-cash delivery and Review Others still open in the current design, and **Me → Use the current design** switches for the rest of the session (a banner leads back). No migration is needed; the list lives in the existing `app_settings` table.
- **Money from Vikram sir, written by the supervisor:** when Vikram sir has no time to enter a handover, the supervisor records it in the new design (**Money In → From Vikram sir**: cash, UPI or bank, with an optional slip photo). It counts in their balance and cash count at once, saved as a `received` entry with `received_source = 'owner_handover'`, `verification_status = 'unverified'` and no linked `cash_handovers` row. Vikram sir sees these at the top of his **Daily Summary** and ticks each one (`POST /api/admin/transactions/:id/verify`), or taps ✗ to send the supervisor a question. Only the Owner can tick. To keep the same money from counting twice, the supervisor is stopped (`409 HANDOVER_WAITING`) while Vikram sir's own handover of that amount waits for their "Yes, got it", and Vikram sir is asked first (`409 POSSIBLE_DUPLICATE`; send `allowPossibleDuplicate: true` for different money) when he enters a handover matching an amount the supervisor wrote within 7 days.
- **Last Active (`users.last_seen_at`):** Updated non-blockingly at most once every 10 minutes per authenticated user via a conditional `UPDATE`, and visible **only** to the Owner inside **Manage** in India time (`Asia/Kolkata`) or `Never`.

## Production Deployment (Vercel)

Production deploys **only** through Vercel using the **Vercel CLI** from a clean checkout (the Vercel project is **not** Git-linked, so pushing to `main` does not trigger automatic deployments). `npm run deploy` is intentionally disabled so nobody accidentally deploys to the legacy Cloudflare target.

1. **Database first:** Back up production tables outside the repository, then apply any new `drizzle-pg/*.sql` migration through the Supabase MCP `apply_migration` tool and record its exact `.sql` filename in `public.schema_migrations`.
2. **Code second (clean checkout):** Create a detached `git worktree` of the reviewed commit outside the repository, copy only `.vercel/project.json` into it, run `npx vercel --prod --yes` from that folder, and delete the temporary worktree afterwards so no local or untracked files are uploaded.
3. Verify read-only endpoints after deployment:
   - `/` returns `200` and serves the updated `/assets/*.js` and `/assets/*.css` hashes
   - `/sw.js` returns `200` with the expected cache version
   - `/api/health` returns `200`
   - `/api/auth/session` returns `200` with `{"user":null}`
   - `/api/ops/bootstrap` returns `401`

## Rollback

- **Code rollback:** Promote the previous known-good production deployment in the Vercel dashboard (Deployments → Promote to Production) or via `vercel rollback` / Vercel MCP. Verify that the previous asset filenames are served again. Additive schema migrations keep older code compatible.
- **Database rollback:** Never run destructive resets automatically. Use Supabase Dashboard backups / Point-in-Time Recovery (if enabled on your plan) or restore from a saved backup outside the repository after confirming maintenance mode so new entries are not lost.

## Backups

- Export periodic logical SQL backups from Supabase (`pg_dump` or Supabase Dashboard backups) and store them encrypted outside the repository.
- Periodically copy receipt/slip images from the private `vkinfratec-receipts` Storage bucket to cold backup storage.
- Remember that free-tier Supabase projects pause after 7 days of inactivity and can be resumed from the Supabase Dashboard.

## Legacy Cloudflare Stack

The repository retains `wrangler.jsonc` and historical D1 migrations (`drizzle/`) purely as a read-only archive from before the Vercel + Supabase migration:

- Custom domain routes claiming `vkinfratec.com` have been removed from `wrangler.jsonc`.
- Legacy D1 migration scripts were renamed to `npm run legacy:d1-migrate-local` and `npm run legacy:d1-migrate-remote`.
- `npm run deploy` prints a warning and exits with status `1`.
