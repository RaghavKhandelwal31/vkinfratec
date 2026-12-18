# Graph Report - vkinfratec  (2026-12-18)

## Corpus Check
- 62 files · ~75,977 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 520 nodes · 1428 edges · 22 communities (17 shown, 5 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 17 edges (avg confidence: 0.86)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Community 0
- Community 1
- Community 2
- Community 3
- Community 4
- Community 5
- Community 6
- Community 7
- Community 8
- Community 9
- Community 10
- Community 11
- Community 12
- Community 13
- Community 14
- Community 15
- Community 16
- Community 17
- Community 18
- Community 19
- Community 20
- Community 21

## God Nodes (most connected - your core abstractions)
1. `apiJson()` - 53 edges
2. `App()` - 35 edges
3. `Lang` - 33 edges
4. `formatINR()` - 26 edges
5. `OwnerAdmin()` - 19 edges
6. `rupeesToPaise()` - 19 edges
7. `lucide-react` - 17 edges
8. `react` - 17 edges
9. `SalaryOwnerPanel()` - 17 edges
10. `SiteItem` - 17 edges

## Surprising Connections (you probably didn't know these)
- `PWA Entry Shell & Fonts` --references--> `VK Ledger Brand Icon (Slate + Amber + Emerald)`  [EXTRACTED]
  index.html → public/icon.svg
- `Cloudflare Workers + D1 + R2 Deployment` --references--> `VK Infratec Site Cash & Ledger Platform`  [INFERRED]
  README.md → docs/DESIGN.md
- `createOwnerRecord()` --calls--> `hashPin()`  [EXTRACTED]
  scripts/create-owner.ts → src/server/lib/crypto.ts
- `createOwnerPinResetRecord()` --calls--> `hashPin()`  [EXTRACTED]
  scripts/create-owner.ts → src/server/lib/crypto.ts
- `handleSubmit()` --calls--> `rupeesToPaise()`  [EXTRACTED]
  src/client/components/CashCountPanel.tsx → src/shared/money.ts

## Import Cycles
- None detected.

## Communities (22 total, 5 thin omitted)

### Community 0 - "Community 0"
Cohesion: 0.08
Nodes (75): lucide-react, react, ActiveTab, CashCountPanelProps, CorrectionRequestModal(), handleSubmit(), CorrectionRequestModalProps, CourierSalaryCardProps (+67 more)

### Community 1 - "Community 1"
Cohesion: 0.06
Nodes (44): assertNoEnvPin(), BLOCKED_PIN_ENV_VARS, buildFirstOwnerInsertSql(), buildOwnerResetPinSql(), buildWranglerD1Args(), createOwnerPinResetRecord(), createOwnerRecord(), DbTarget (+36 more)

### Community 2 - "Community 2"
Cohesion: 0.09
Nodes (46): App(), handleClaimLegacy(), handleDiscardOutbox(), handleLoginSuccess(), handleLogout(), handleRetryRejected(), handleDiscardClick(), handleConfirmSave() (+38 more)

### Community 3 - "Community 3"
Cohesion: 0.08
Nodes (45): CashCountPanel(), handleAcceptBaseline(), handleConfirmVoid(), handleRequestSurprise(), handleSubmit(), DailyReviewPanel(), handleChecked(), handleQuerySubmit() (+37 more)

### Community 4 - "Community 4"
Cohesion: 0.12
Nodes (23): categories, heads, supervisorSites, transactionReviews, findHandoverForTransaction(), buildLedgerFilter(), fetchReviewHistoryMap(), LedgerFilterActor (+15 more)

### Community 5 - "Community 5"
Cohesion: 0.08
Nodes (24): compilerOptions, esModuleInterop, isolatedModules, jsx, lib, module, moduleResolution, noEmit (+16 more)

### Community 6 - "Community 6"
Cohesion: 0.12
Nodes (23): CancelHandoverSchema, CreateCategorySchema, CreateHandoverSchema, CreateHeadSchema, CreateSiteSchema, CreateTransactionInput, CreateUserSchema, DateYmdSchema (+15 more)

### Community 7 - "Community 7"
Cohesion: 0.19
Nodes (18): drizzle-orm, hono, users, app, createApp(), attachAuth(), getSessionSecret(), isHttpsRequest() (+10 more)

### Community 8 - "Community 8"
Cohesion: 0.14
Nodes (19): devDependencies, @cloudflare/workers-types@^4.20250405.0, tailwindcss@^4.0.14, @types/react@^19.1.0, @types/react-dom@^19.1.0, typescript@^5.8.2, vitest@^3.0.9, wrangler@^4.10.0 (+11 more)

### Community 9 - "Community 9"
Cohesion: 0.13
Nodes (17): CourierSalaryCard(), handleConfirm(), handleDepositSubmit(), openDeposit(), PayeeSalaryPanel(), handlePayeeConfirm(), formatPayMonth(), formatSalaryMethodLabel() (+9 more)

### Community 10 - "Community 10"
Cohesion: 0.16
Nodes (16): appSettings, auditLogs, cashHandovers, correctionRequests, transactions, AuditEntry, prepareAuditOnce(), cancelPendingOrDisputedHandover() (+8 more)

### Community 11 - "Community 11"
Cohesion: 0.17
Nodes (17): cashCountRequests, cashCounts, salaryPayments, computeExpectedCashBalance(), getSupervisorCashCountMeta(), hasPendingCashHandover(), WEEKLY_COUNT_INTERVAL_MS, computeSalarySummaries() (+9 more)

### Community 12 - "Community 12"
Cohesion: 0.17
Nodes (12): scripts, build, db:generate, db:migrate:local, db:migrate:remote, deploy, dev, owner:create (+4 more)

### Community 13 - "Community 13"
Cohesion: 0.18
Nodes (10): salaryPayees, sites, recordAudit(), csvCell(), requireOwner(), ALLOWED_IMAGE_TYPES, CancelSalaryPaymentSchema, CreateSalaryPayeeSchema (+2 more)

### Community 14 - "Community 14"
Cohesion: 0.18
Nodes (9): dependencies, drizzle-orm@^0.41.0, hono@^4.7.4, lucide-react@^0.475.0, react@^19.1.0, react-dom@^19.1.0, zod@^3.24.2, react-dom (+1 more)

### Community 15 - "Community 15"
Cohesion: 0.18
Nodes (3): node:sqlite, DatabaseSync, StatementSync

### Community 16 - "Community 16"
Cohesion: 0.20
Nodes (8): @cloudflare/vite-plugin@^1.0.4, @tailwindcss/vite@^4.0.14, vite@^6.2.2, @vitejs/plugin-react@^4.3.4, @cloudflare/vite-plugin, @tailwindcss/vite, vite, @vitejs/plugin-react

## Knowledge Gaps
- **3 isolated node(s):** `Cloudflare Workers + D1 + R2 Deployment`, `PWA Entry Shell & Fonts`, `VK Ledger Brand Icon (Slate + Amber + Emerald)`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 138 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **5 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `apiJson()` connect `Community 3` to `Community 0`, `Community 9`, `Community 2`?**
  _High betweenness centrality (0.094) - this node is a cross-community bridge._
- **Are the 2 inferred relationships involving `App()` (e.g. with `isPendingLogout()` and `setPendingLogout()`) actually correct?**
  _`App()` has 2 INFERRED edges - model-reasoned connections that need verification._
- **What connects `Cloudflare Workers + D1 + R2 Deployment`, `PWA Entry Shell & Fonts`, `VK Ledger Brand Icon (Slate + Amber + Emerald)` to the rest of the system?**
  _3 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Community 0` be split into smaller, more focused modules?**
  _Cohesion score 0.07557586141252617 - nodes in this community are weakly interconnected._
- **Why does `todayIST()` connect `Community 0` to `Community 1`, `Community 3`, `Community 4`, `Community 6`, `Community 9`?**
  _High betweenness centrality (0.042) - this node is a cross-community bridge._
- **Should `Community 1` be split into smaller, more focused modules?**
  _Cohesion score 0.06041986687147977 - nodes in this community are weakly interconnected._
- **Why does `react` connect `Community 0` to `Community 8`, `Community 14`?**
  _High betweenness centrality (0.039) - this node is a cross-community bridge._