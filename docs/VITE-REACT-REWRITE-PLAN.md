# Vite + React Rewrite Plan

> **Status:** The Vite/Fastify migration is now the sole application build. The
> legacy Next.js app and its build configuration have been removed; older
> rollback and retention notes below are historical and no longer apply.

## Recommendation

Treat the migration as a staged replacement, not a one-shot rewrite. The Vite SPA and Fastify API now cover the discovered UI and API routes. Vercel is the deployment platform and Supabase remains the auth/database provider. Keep the Next.js deployment available as rollback until the Vercel Fastify preview and production acceptance gates pass.

## Branch strategy, rollback, and safety

- `main` is the destination for the Vite + React rewrite. Develop and validate the migration there in small, reviewable commits; do not treat this as a one-shot folder replacement.
- `nextjs-backup` preserves the committed Next.js baseline. Keep this branch available (and push it to the remote when access permits) until the Vite app has passed production acceptance and the rollback window has closed. Do not merge Vite changes into this backup branch.
- The backup branch points to the committed baseline; it does not contain uncommitted working-tree edits. Commit or otherwise back up any valuable uncommitted changes before switching branches or restoring files. The current uncommitted progress-indicator and docs-organization changes should be reviewed and committed on `main` as part of the migration history.
- To return to the preserved Next.js baseline, first protect any wanted uncommitted work, then check out `nextjs-backup` (or restore its files onto `main` in a deliberate rollback commit). Avoid `git reset --hard` unless all local work is backed up.
- A Git rollback restores source code only. A deployment rollback also requires the old deployment and compatible API to remain available; Git cannot reverse external state or database migrations. Keep database changes additive until the rollback window closes.

## Current system inventory

- UI: Next.js App Router pages and client components under `app/` and `components/`.
- API: Next.js route handlers under `app/api/`, including auth, alumni responses, admin workflows, exports, and file management.
- Backend integrations: Supabase and Google OAuth/Drive; database and authorization behavior must remain server-side.
- Shared frontend/backend code: `lib/`, `types/`, and `supabase/`.
- Form workflow: multi-step graduate tracer form with draft recovery, validation, document uploads, and submission.

Before implementation, inventory every route, middleware/proxy behavior, server-only module, environment variable, role check, redirect, upload/export path, and scheduled/background responsibility. Confirm production behavior with stakeholders and tests.

## Target architecture (no SSR)

- `src/main.tsx` and `src/`: Vite-served React SPA, client-side routes, layouts, and browser-only providers. No Next.js runtime, React Server Components, or server rendering.
- `backend/`: Fastify route plugins and the shared SPA-serving helper. Keep these out of Vercel's reserved root `api/` directory, which turns files there into individual functions.
- `server.js`: Vercel Fastify entrypoint, serving the API and built Vite assets from one same-origin function. `npm run build` emits its backend modules as JavaScript under the ignored `server-build/` directory so Vercel can package them with the function.
- Shared domain modules should be framework-independent. Remove Next-only imports such as `next/headers`, `next/navigation`, `NextRequest`, and `NextResponse` as each slice is ported.
- Fastify route schemas validate request data and responses; authentication and authorization remain on the API server.
- Supabase service credentials, Google OAuth secrets, Drive access, exports, and privileged operations stay exclusively in the API process.
- Keep `types/` and survey validation schemas shared only when their imports are browser-safe; never ship secrets or service-role logic to the browser.

Use a client router (for example, React Router) and define typed API contracts before porting routes. `VITE_` variables are public; they may contain only frontend-safe settings such as an API base URL.

## Layout and responsive design direction

- Preserve the existing Next.js page layouts, responsive navigation, themes, motion settings, and PWA behavior in the Vite SPA. This migration is a framework port, not a visual redesign.
- Retain the original desktop collapsible sidebar and mobile bottom navigation, auth-page composition, page content, and route-specific role visibility.
- Validate the layout at narrow and wide breakpoints, including sidebar behavior, scrolling, focus states, and reduced-motion preferences. Avoid horizontal overflow and preserve existing touch behavior.

## Current migration status

The Next.js baseline has been published as `origin/nextjs-backup`. On `main`, Vite is the frontend build target and Fastify has equivalents for all 43 discovered Next.js API route files and their 54 effective HTTP method declarations. All 16 discovered UI pages now have Vite/React routes; the SPA no longer forwards unported routes to Next.js. A Vercel `server.js` entry serves the built SPA, client-side deep links, and Fastify API from one function; its TypeScript backend modules are emitted to JavaScript during the build. Local tests cover SPA fallback, static caching, security headers, Vite service-worker behavior, and Vercel deployment-origin handling; verify the deployment bundle and preview after changes.

Vite renders client-side only: async Next.js server pages and layouts are not part of the Vite runtime, and page data is requested from Fastify so database access and secrets remain server-side. No `use server` directives or Server Actions were found. The legacy Next.js app remains available as a reference and rollback path; its SSR code is not used by Vite. The Vercel entry packages `dist/` with the Fastify function so the API and SPA remain same-origin. This is not yet a verified production cutover: live Supabase and Google Drive workflows, preview deployment behavior, and role-scoped acceptance remain gates. Keep Next.js and its deployment available until those checks pass. Use `npm run dev:legacy` for temporary comparison, `npm run dev:api` for the local API, and `npm run dev` for Vite plus Fastify.

The Drive index mirrors metadata, not binary file contents. Routine refreshes use a persisted Google Drive Changes API cursor; full crawling is reserved for bootstrap and cursor recovery. Browsing refreshes at most once every 30 seconds per API process, and admins can call `POST /api/admin/files/sync`. Apply `supabase/migrations/20261201000000_add_google_drive_sync_state.sql` before deployment.

## Migration phases and gates

1. **Baseline and protect** — keep `main` as the Vite destination and preserve its current committed Next.js baseline on `nextjs-backup` (push the backup branch when possible). Protect valuable uncommitted work before branch changes. Capture route/API inventory, environment configuration, current tests, and deployment behavior. Record representative auth, survey, admin, file, and export acceptance flows. **Route inventories and Vite page coverage completed; staging parity inventory remains in progress.**
2. **Backend boundary** — separate API responsibilities from page rendering. Define API contracts, session/token strategy, CORS/CSRF rules, role enforcement, and error formats. Verify all privileged work remains server-side.
3. **Vite shell** — establish the client-only Vite entry, client router, providers, styling, aliases, error/loading boundaries, and environment validation. **Vite shell, PWA metadata, route handling, and error boundary are in place; the production build passes.**
4. **Vertical slices** — all discovered API route methods and all 16 UI pages now have Fastify/Vite implementations. Continue service-backed contract tests for the migrated routes. Preserve authorization and behavior, keep the original sign-in appearance, and retain Next.js only as the rollback/reference app until acceptance.
5. **Parity and security** — compare every route and API workflow against the baseline; test draft recovery, upload progress/errors, CSV/XLSX exports, OAuth callbacks, role boundaries, and mobile layouts. Run dependency/security audits and production builds.
6. **Cutover** — deploy the single Fastify/Vite function to a Vercel preview, validate data and auth against the existing Supabase project, then use a controlled production switch. Keep `nextjs-backup`, the Next.js deployment, and compatible API available through the rollback window.
7. **Retirement** — remove Next.js files/dependencies only after acceptance, production monitoring, and an agreed rollback window. Apply database changes additively first; defer destructive migrations until rollback is no longer needed.

## Dependency cleanup approach

Do not remove packages based only on package names or an incomplete text search. Check direct imports, dynamic imports, CLI scripts, configuration files, generated components, and lockfile relationships. Remove only confirmed-unused direct dependencies, then regenerate the lockfile with the package manager and run lint, typecheck, tests, and production build. Re-run this audit after the migration because Vite will replace Next.js-specific tooling while some current UI, Supabase, Google, export, and form dependencies may remain in use.

## Done criteria

- Every current page and API capability has an equivalent tested Vite/Fastify destination; no runtime route relies on Next.js.
- Authorization and secrets are enforced on the server, not merely hidden in the UI.
- Existing data works without a destructive schema cutover.
- CI builds and tests the Vite app and API; staging parity, monitoring, and rollback have been exercised.
- Next.js and its dependencies are removed only after the rollback window closes.

## Vercel deployment notes

- `vercel.json` explicitly selects the Fastify preset rather than allowing the retained Next.js config to determine the framework. Vercel detects the root `server.js` and routes the deployment through one Fastify function. Keep Fastify source under `backend/`, not the reserved root `api/` directory. The build emits JavaScript modules under `server-build/`; confirm the Vercel function bundle includes those modules and the Vite assets in `dist/`.
- The Fastify static plugin serves the generated assets and returns `index.html` for HTML deep links, while unknown `/api` requests remain API 404s.
- Fastify Helmet carries over the legacy CSP and browser security headers; the service worker receives no-store/revalidation and root-scope headers.
- `VERCEL_URL` and `VERCEL_PROJECT_PRODUCTION_URL` are included in the origin allow-list. Set `PUBLIC_APP_URL` for the canonical production origin; for previews, leave it unset or set a preview-specific value. Add custom origins to `CORS_ORIGINS`.
- The in-memory rate limiter is per Vercel function instance. It preserves behavior but is not a distributed enforcement mechanism; use Vercel Firewall or a shared store for production-wide limits.
- This selected deployment shape preserves same-origin cookies but routes static responses through the Fastify function. Confirm performance and behavior on a Vercel preview before cutover.
- Official references: [Fastify on Vercel](https://vercel.com/docs/frameworks/backend/fastify), [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite), and [Vercel Node.js Functions](https://vercel.com/docs/functions/runtimes/node-js).
