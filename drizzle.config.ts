import { defineConfig } from 'drizzle-kit';

// Migrations are hand-written in drizzle-pg/ and applied by scripts/migrate-pg.mjs.
// `npm run db:generate` only writes a reference diff into drizzle-kit-out/ (gitignored);
// copy what you need into a new numbered drizzle-pg/*.sql file. Never point this at drizzle/
// (the legacy Cloudflare D1 archive).
export default defineConfig({
  schema: './src/server/db/schema.ts',
  out: './drizzle-kit-out',
  dialect: 'postgresql',
});
