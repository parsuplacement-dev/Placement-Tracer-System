# Quick Start — Placement Tracer System

## Requirements

- Node.js 22.12 or newer
- npm
- Supabase project credentials for authenticated workflows
- Google Drive OAuth credentials for Drive workflows

## Install and configure

```sh
npm ci
Copy-Item .env.example .env
```

Fill in `.env` with the Supabase and Google Drive values. Keep real credentials
out of source control. The API reads `.env`; Vite only exposes variables
explicitly prefixed with `VITE_`, so never use that prefix for secrets.

## Database setup

For a new local Supabase stack:

```sh
npx supabase start
npx supabase db reset
```

For an existing hosted project, first inspect migration status and review each
pending migration against a staging project. Do not push migrations to
production without approval.

## Run locally

```sh
npm run dev
```

Open <http://localhost:5173>. Vite serves the React app and proxies `/api`
requests to Fastify on port 3001. The legacy Next.js app is optional and can be
started separately with `npm run dev:legacy` for comparison or rollback.

## Verify the setup

```sh
npm test
npm run test:api
npm run typecheck:vite
npm run typecheck:api
npm run build
```

The health endpoint is <http://localhost:3001/api/health>. Sign-in and live
database/Drive workflows require valid environment settings.

## Vercel deployment

Vercel detects the root `server.ts` Fastify entry. The checked-in `vercel.json`
runs the Vite build and bundles `dist/` with the Fastify function, which serves
the API, static assets, and SPA deep links from one origin. Configure the
environment variables in Vercel, then deploy a preview and test authentication,
response submission, uploads, exports, and Drive operations before production
cutover. Keep the legacy deployment available during the rollback period.

## Next steps

- [API_REFERENCE.md](API_REFERENCE.md) — endpoint contracts and authorization.
- [VITE-REACT-REWRITE-PLAN.md](VITE-REACT-REWRITE-PLAN.md) — migration status,
  Vercel model, and cutover gates.
- [design.md](design.md) — interface conventions.
- [README.md](../README.md) — operations, environment variables, and recovery.
