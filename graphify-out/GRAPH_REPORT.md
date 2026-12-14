# Graph Report - vkinfratec  (2026-12-14)

## Corpus Check
- Corpus is ~17,944 words - fits in a single context window. You may not need a graph.

## Summary
- 252 nodes · 581 edges · 11 communities (8 shown, 3 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 6 edges (avg confidence: 0.87)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- D1 Schema & Server Routes
- Package Dependencies & Config
- Supervisor & Owner UI Components
- Client App Shell & Navigation
- Auth Crypto, Seed & D1 Test Shim
- TypeScript Compiler Options
- NPM Build & Migration Scripts
- Owner Admin Actions & Handlers
- Architecture & Design Rationale
- PWA Shell & Brand Icon
- Offline Service Worker

## God Nodes (most connected - your core abstractions)
1. `App()` - 15 edges
2. `apiJson()` - 15 edges
3. `compilerOptions` - 15 edges
4. `Lang` - 12 edges
5. `scripts` - 10 edges
6. `drizzle-orm` - 10 edges
7. `SupervisorEntry()` - 10 edges
8. `lucide-react` - 9 edges
9. `react` - 9 edges
10. `OwnerAdmin()` - 9 edges

## Surprising Connections (you probably didn't know these)
- `PWA Entry Shell & Fonts` --references--> `VK Ledger Brand Icon (Slate + Amber + Emerald)`  [EXTRACTED]
  index.html → public/icon.svg
- `Cloudflare Workers + D1 + R2 Deployment` --references--> `VK Infratec Site Cash & Ledger Platform`  [INFERRED]
  README.md → docs/DESIGN.md
- `App()` --calls--> `SupervisorEntry()`  [EXTRACTED]
  src/client/App.tsx → src/client/components/SupervisorEntry.tsx
- `App()` --calls--> `SupervisorHistory()`  [EXTRACTED]
  src/client/App.tsx → src/client/components/SupervisorHistory.tsx
- `handleLogout()` --calls--> `apiJson()`  [EXTRACTED]
  src/client/App.tsx → src/client/lib/api.ts

## Import Cycles
- None detected.

## Communities (11 total, 3 thin omitted)

### Community 0 - "D1 Schema & Server Routes"
Cohesion: 0.09
Nodes (43): drizzle-orm, hono, auditLogs, categories, heads, sites, supervisorSites, transactions (+35 more)

### Community 1 - "Package Dependencies & Config"
Cohesion: 0.07
Nodes (38): dependencies, drizzle-orm@^0.41.0, hono@^4.7.4, lucide-react@^0.475.0, react@^19.1.0, react-dom@^19.1.0, zod@^3.24.2, devDependencies (+30 more)

### Community 2 - "Supervisor & Owner UI Components"
Cohesion: 0.14
Nodes (31): lucide-react, AdminOverview, OwnerAdminProps, OwnerDashboard(), OwnerDashboardProps, MODE_OPTIONS, SupervisorEntry(), handlePhotoPick() (+23 more)

### Community 3 - "Client App Shell & Navigation"
Cohesion: 0.10
Nodes (26): react, ActiveTab, App(), handleLogout(), OwnerAdmin, OwnerDashboard, FilterState, KEYPAD_KEYS (+18 more)

### Community 4 - "Auth Crypto, Seed & D1 Test Shim"
Cohesion: 0.13
Nodes (15): ensureStarterSeed(), constantTimeEqual(), fromBase64Url(), hashPin(), importHmacKey(), SessionTokenPayload, signSessionToken(), toBase64Url() (+7 more)

### Community 5 - "TypeScript Compiler Options"
Cohesion: 0.10
Nodes (19): compilerOptions, esModuleInterop, isolatedModules, jsx, lib, module, moduleResolution, noEmit (+11 more)

### Community 6 - "NPM Build & Migration Scripts"
Cohesion: 0.20
Nodes (10): scripts, build, db:generate, db:migrate:local, db:migrate:remote, deploy, dev, preview (+2 more)

### Community 7 - "Owner Admin Actions & Handlers"
Cohesion: 0.56
Nodes (10): OwnerAdmin(), flash(), handleCreateHead(), handleCreateSite(), handleCreateUser(), handleResetPin(), handleToggleUser(), handleUnlockUser() (+2 more)

## Knowledge Gaps
- **3 isolated node(s):** `Cloudflare Workers + D1 + R2 Deployment`, `PWA Entry Shell & Fonts`, `VK Ledger Brand Icon (Slate + Amber + Emerald)`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 76 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **3 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `lucide-react` connect `Supervisor & Owner UI Components` to `Package Dependencies & Config`, `Client App Shell & Navigation`?**
  _High betweenness centrality (0.072) - this node is a cross-community bridge._
- **What connects `Cloudflare Workers + D1 + R2 Deployment`, `PWA Entry Shell & Fonts`, `VK Ledger Brand Icon (Slate + Amber + Emerald)` to the rest of the system?**
  _3 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `D1 Schema & Server Routes` be split into smaller, more focused modules?**
  _Cohesion score 0.08959899749373433 - nodes in this community are weakly interconnected._
- **Why does `react` connect `Client App Shell & Navigation` to `Package Dependencies & Config`, `Supervisor & Owner UI Components`?**
  _High betweenness centrality (0.071) - this node is a cross-community bridge._
- **Should `Package Dependencies & Config` be split into smaller, more focused modules?**
  _Cohesion score 0.06736353077816493 - nodes in this community are weakly interconnected._
- **Why does `scripts` connect `NPM Build & Migration Scripts` to `Package Dependencies & Config`?**
  _High betweenness centrality (0.063) - this node is a cross-community bridge._
- **Should `Supervisor & Owner UI Components` be split into smaller, more focused modules?**
  _Cohesion score 0.1378048780487805 - nodes in this community are weakly interconnected._