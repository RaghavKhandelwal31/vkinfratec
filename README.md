# VK Infratec — Site Cash & Ledger PWA

Mobile-first daily cash/payment ledger for **VK Infratec**, built on a minimal-cost Cloudflare stack (**Workers + Static Assets + D1 + R2**).

## Features (Phase 1)

- **Ultra-simple bilingual UI (`English` / `हिंदी`)** designed for low-literacy field supervisors
- **Mobile Number + 4-Digit PIN** authentication (`PBKDF2` + `HMAC-SHA256` `HttpOnly` cookie + D1-backed 5-attempt lockout)
- **Green (Received) / Red (Payment)** bottom thumb-zone buttons with 1-tap confirmation
- **Offline-capable PWA** with IndexedDB outbox, idempotent `clientMutationId` retries, and two-step compressed bill photo uploads to R2
- **Tamper-evident Owner Audit**: Supervisors cannot delete entries (30-min edit window only), every create/edit/PIN reset is recorded in `audit_logs`, and Owner can export UTF-8 Excel CSV

## Default Starter Credentials (Local / Fresh DB)

- **Owner**: Phone `9999999999`, PIN `1234`
- **Sample Supervisor**: Phone `9876543210`, PIN `1111`

> Change the Owner PIN after first login in production.

## Local Development

```bash
npm install
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev
```

## Production Deployment on Your Cloudflare Domain

1. Create D1 database and R2 bucket in your Cloudflare account:
   ```bash
   npx wrangler d1 create vkinfratec-db
   npx wrangler r2 bucket create vkinfratec-receipts
   ```
2. Update `database_id` in `wrangler.jsonc` with the ID printed by `wrangler d1 create`.
3. Set your production session secret:
   ```bash
   npx wrangler secret put SESSION_SECRET
   ```
4. Apply D1 migrations and deploy:
   ```bash
   npm run db:migrate:remote
   npm run deploy
   ```
5. Attach your Cloudflare custom domain (e.g., `ledger.yourdomain.com`) in **Workers & Pages → vkinfratec → Settings → Domains & Routes**.
