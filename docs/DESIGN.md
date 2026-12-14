# VK Infratec — Site Cash & Ledger Platform Design

**Status**: Approved for Phase 1 Implementation  
**Last Updated**: 2026-12-14

## 1. Understanding Summary

- **Purpose**: Replace paper site diaries and manual Excel data entry with a mobile-first web app (PWA) for **VK Infratec**, enabling supervisors to log daily money received and paid out directly into a central database, and enabling the Owner to audit everything in real time.
- **Users (Phase 1)**:
  - **Owner**: Full audit dashboard, supervisor/site balances, transaction filters, receipt photo viewer, audit log viewer, Excel/CSV export, and master-data administration (Supervisors + PIN reset, Sites, Categories, Heads).
  - **Supervisors**: Barely educated field staff on Android phones using a bilingual (**English + हिंदी**) ultra-simple entry flow with large buttons and minimal text.
  - **Workers**: Do not log in.
- **Core Transaction Fields**: `date` (`YYYY-MM-DD`), `site`, `type` (`received` | `paid`), `amount` (integer paise), `category`, `head` (e.g., `Petrol`), `payment_mode` (`cash` | `upi` | `bank`), `details` (e.g., `CG07AB1234`), optional `receipt` photo.
- **Explicit Non-Goals (Phase 1)**: Worker logins, SMS OTP, Owner-initiated push-credits (Phase 2), payroll/attendance/materials (future modules).

## 2. Assumptions & Non-Functional Requirements

- **Scale**: Up to ~100 supervisors, ~50 active sites, ~500–2,000 transactions/day.
- **Connectivity**: Site networks can be patchy; PWA caches app shell and queues pending entries + compressed receipt photos (~200 KB) in IndexedDB, syncing JSON first and receipt photo second with an idempotency key (`client_mutation_id`).
- **Security & Integrity**:
  - Mobile Number + 4-digit PIN (`PBKDF2` + per-user salt via Web Crypto API), `HttpOnly` signed session cookie (`HMAC-SHA256`), D1-backed PIN lockout (5 wrong attempts → 15-min lock).
  - Supervisors **cannot delete** transactions; edits allowed only within a 30-minute window on the same day, with every change recorded in `audit_logs` (`before_json` / `after_json`).
  - Receipt photos stored in private **Cloudflare R2** bucket, served only through authenticated API routes.
- **Hosting & Cost**: Single Cloudflare Worker + Static Assets + D1 + R2 on your Cloudflare domain (`$0/mo` free tier initially; `$5/mo` Workers Paid at higher volume).

## 3. Decision Log

| Decision | Choice | Alternatives Considered | Rationale |
|---|---|---|---|
| Stack | Single Vite + React PWA + Hono Worker + D1 + R2 | Monorepo / Supabase / VPS | Minimal cost ($0–5/mo), Cloudflare-native, zero workspace friction, modular folders for future apps |
| Money Representation | Integer `amount_paise` (`> 0`) | Floating-point rupees | Eliminates rounding errors (`kaizen` Poka-Yoke) |
| Duplicate Prevention | Required `client_mutation_id` UUID (`UNIQUE` in D1) | Client-side debounce only | Guarantees patchy-network retries never double-record |
| PIN Lockout | D1 `failed_attempts` & `locked_until` | In-memory rate limiting | Stateless Workers isolates don't share memory |
| Receipt Upload | Two-step: JSON txn first, compressed R2 photo second | Single multipart upload | Slow 2G/3G photo upload never blocks saving the cash entry |
| Auth | Phone + 4-digit PIN (Owner-managed) | SMS OTP / Passwords | Zero SMS cost, minimal friction for low-literacy users |
| Audit Policy | No supervisor deletes; 30-min edit window + `audit_logs` | Free edits or completely immutable | Corrects quick typos while preserving full Owner audit trail |

## 4. Database Schema (Cloudflare D1 / SQLite)

- `users`: `id`, `name`, `phone` (UNIQUE), `pin_hash`, `pin_salt`, `role` (`owner` | `supervisor`), `failed_attempts`, `locked_until`, `is_active`, `created_at`
- `sites`: `id`, `name`, `code` (UNIQUE), `is_active`, `created_at`
- `supervisor_sites`: `supervisor_id`, `site_id` (composite PK)
- `categories`: `id`, `name_en`, `name_hi`, `sort_order`, `is_active`
- `heads`: `id`, `category_id`, `name_en`, `name_hi`, `sort_order`, `is_active`
- `transactions`: `id`, `client_mutation_id` (UNIQUE), `supervisor_id`, `site_id`, `type` (`received` | `paid`), `amount_paise`, `mode` (`cash` | `upi` | `bank`), `txn_date`, `category_id`, `head_id`, `details`, `receipt_key`, `created_at`, `updated_at`
  - Indexes on `(supervisor_id, txn_date)`, `(site_id, txn_date)`, `(txn_date, type)`.
- `audit_logs`: `id`, `entity_type`, `entity_id`, `actor_id`, `action`, `before_json`, `after_json`, `created_at`

## 5. Concise Implementation Plan

1. Initialize private GitHub repo `RaghavKhandelwal31/vkinfratec` and project scaffold (Vite + React + Tailwind + Hono + `@cloudflare/vite-plugin` + Drizzle + Vitest).
2. Create D1 schema, SQL migrations, seed script (Owner, sample sites, bilingual categories/heads like Fuel/Petrol), and auth utilities (`PBKDF2`, `HMAC-SHA256` cookies, lockout).
3. Build Hono API modules (`auth`, `ledger`, `receipts`, `admin`, `export`) with Zod validation, RBAC, and audit logging.
4. Build bilingual (`EN`/`हिंदी`) Supervisor PWA: PIN keypad login, Green/Red transaction form with 1-tap visual confirmation, client-side image compression, IndexedDB offline outbox, and recent entries with 30-min edit window.
5. Build Owner Dashboard: summary balances by supervisor & site, filterable ledger, receipt modal, audit log viewer, CSV/Excel export, and Master Data CRUD.
6. Verify with `tsc --noEmit`, Vitest unit/API tests, production `vite build`, `/graphify`, and push to `origin/main`.
