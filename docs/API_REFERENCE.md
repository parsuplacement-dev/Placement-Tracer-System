# API Reference — Placement Tracer System

This reference describes the standalone Fastify API used by the Vite + React
application. All 43 Next.js API route files and their 54 effective HTTP method
declarations are represented in Fastify, including the plural response-path
aliases. Route coverage and type safety are verified; production data and
Google Drive parity still require staging acceptance before Next.js can be
retired.

## Base URLs

- Vite development server: `http://localhost:5173`
- Fastify development server: `http://localhost:3001`
- The Vite dev server proxies `/api` requests to Fastify.

On Vercel, the Vite assets and Fastify API are served from the same origin by
the root `server.ts` function. Configure `PUBLIC_APP_URL` for the canonical
production origin; preview deployments can use the Vercel deployment URL.

## Authentication and response format

The API reads the Supabase session from its server-managed auth cookies and
maintains an HTTP-only `tracer_session` marker cookie. Browser requests that
use the session must send credentials. State-changing requests from an
untrusted browser origin are rejected.

JSON success responses generally use `{ "success": true, "data": ... }`.
Failures use `{ "success": false, "message": "..." }`; some routes also return
structured fields such as `errors`, `code`, or pagination metadata. CSV,
XLSX, file-content, and OAuth redirect routes return their respective binary
or redirect responses rather than the JSON envelope.

## Route inventory

### Health

| Method | Path          | Access |
| ------ | ------------- | ------ |
| `GET`  | `/api/health` | Public |

### Authentication

| Method | Path                           | Purpose                                   |
| ------ | ------------------------------ | ----------------------------------------- |
| `GET`  | `/api/auth/google`             | Start Google sign-in                      |
| `GET`  | `/api/auth/google/callback`    | Complete sign-in and redirect             |
| `GET`  | `/api/auth/me`                 | Read the authenticated account            |
| `GET`  | `/api/auth/me-id`              | Read the authenticated account ID         |
| `POST` | `/api/auth/me-id`              | Compatibility alias for the account ID    |
| `POST` | `/api/auth/refresh`            | Refresh the Supabase session              |
| `POST` | `/api/auth/logout`             | Sign out and clear the session cookie     |
| `POST` | `/api/auth/role-change-notice` | Read and consume a role-change notice     |
| `POST` | `/api/auth/signup`             | Confirm the account name                  |
| `GET`  | `/api/auth/session-expired`    | Clear the session and redirect to sign-in |

### Google Drive OAuth setup

These are development-only, loopback-only setup routes. They return `404`
outside development or when accessed through a non-loopback hostname.

| Method | Path                              | Purpose                                         |
| ------ | --------------------------------- | ----------------------------------------------- |
| `GET`  | `/api/auth/google-drive`          | Start local Drive authorization                 |
| `GET`  | `/api/auth/google-drive/callback` | Validate OAuth state and return a refresh token |

### Admin studies

**Access:** Admin for changes; admin and coordinator for listing.

| Method   | Path                                           | Purpose                                   |
| -------- | ---------------------------------------------- | ----------------------------------------- |
| `GET`    | `/api/admin/studies`                           | List studies and published form versions  |
| `POST`   | `/api/admin/studies`                           | Create a study period                     |
| `PATCH`  | `/api/admin/studies/:studyId`                  | Change title and schedule                 |
| `PATCH`  | `/api/admin/studies/:studyId/status`           | Open or close a study                     |
| `POST`   | `/api/admin/studies/:studyId/archive`          | Archive a closed study                    |
| `DELETE` | `/api/admin/studies/:studyId`                  | Delete a study and its responses          |
| `POST`   | `/api/admin/studies/:studyId/responses/manual` | Create or resume a manual response import |

### Admin responses

**Access:** Admin and coordinator. Coordinators are limited to assigned
programs; inaccessible responses are returned as not found.

| Method   | Path                                        | Purpose                                  |
| -------- | ------------------------------------------- | ---------------------------------------- |
| `GET`    | `/api/admin/responses`                      | List and filter response summaries       |
| `GET`    | `/api/admin/responses/dashboard`            | Load role-scoped dashboard totals        |
| `GET`    | `/api/admin/responses/:responseId`          | Read response detail and ready documents |
| `PATCH`  | `/api/admin/responses/:responseId`          | Edit a manual response                   |
| `DELETE` | `/api/admin/responses/:responseId`          | Delete a response and its Drive data     |
| `PATCH`  | `/api/admin/responses/:responseId/import`   | Finalize or fail a manual import         |
| `POST`   | `/api/admin/responses/:responseId/organize` | Organize response files in Drive         |
| `GET`    | `/api/admin/responses/manual-draft`         | Resume the latest open manual draft      |
| `GET`    | `/api/admin/responses/export`               | Export filtered results as CSV or XLSX   |

The list and export routes accept `page`, `limit`, `search`, `study`, `program`,
`source`, `status`, `employmentStatus`, `sort`, and `direction`. The export
route accepts `format=csv` (default) or `format=xlsx`.

### Admin accounts

**Access:** Admin-only operations.

| Method   | Path                         | Purpose                                 |
| -------- | ---------------------------- | --------------------------------------- |
| `GET`    | `/api/admin/accounts`        | List accounts                           |
| `GET`    | `/api/admin/accounts/export` | Export accounts                         |
| `GET`    | `/api/admin/accounts/:id`    | Read an account                         |
| `PATCH`  | `/api/admin/accounts/:id`    | Update account settings and assignments |
| `DELETE` | `/api/admin/accounts/:id`    | Delete an account                       |

### Admin audit events

**Access:** Admin-only.

| Method | Path                             | Purpose                      |
| ------ | -------------------------------- | ---------------------------- |
| `GET`  | `/api/admin/audit-events`        | List and filter audit events |
| `GET`  | `/api/admin/audit-events/export` | Export audit events          |

### Admin files

**Access:** Admin-only.

| Method   | Path                               | Purpose                                   |
| -------- | ---------------------------------- | ----------------------------------------- |
| `GET`    | `/api/admin/files`                 | Browse indexed Drive files                |
| `POST`   | `/api/admin/files/sync`            | Incrementally synchronize the Drive index |
| `POST`   | `/api/admin/files/folder`          | Create a managed folder                   |
| `GET`    | `/api/admin/files/folders`         | List folders                              |
| `POST`   | `/api/admin/files/generate`        | Run the managed file-generation operation |
| `POST`   | `/api/admin/files/initialize`      | Initialize the managed Drive hierarchy    |
| `POST`   | `/api/admin/files/upload`          | Upload a file                             |
| `PATCH`  | `/api/admin/files/:fileId`         | Move or update a managed file             |
| `DELETE` | `/api/admin/files/:fileId`         | Delete a managed file                     |
| `GET`    | `/api/admin/files/:fileId/content` | Read file content                         |

The index mirrors Drive file metadata; it does not copy file contents into
Supabase Storage. Initial setup and expired cursors use a full crawl. Routine
refreshes use the Drive Changes API and a cursor/lease stored in Supabase.
Browsing refreshes at most once every 30 seconds per API process; admins can
request an immediate refresh with `POST /api/admin/files/sync`.

### Alumni responses and forms

**Access:** Alumni-only.

| Method   | Path                              | Purpose                                              |
| -------- | --------------------------------- | ---------------------------------------------------- |
| `GET`    | `/api/alumni/dashboard`           | Load the user's study status and response history    |
| `GET`    | `/api/alumni/responses`           | Load the user's current and previous tracer response |
| `GET`    | `/api/forms/:slug/active`         | Load an open form and the user's response            |
| `GET`    | `/api/studies/:studyId/response`  | Read the user's response for a study                 |
| `PUT`    | `/api/studies/:studyId/response`  | Save a draft or submit a response                    |
| `DELETE` | `/api/studies/:studyId/response`  | Delete the user's response and its Drive data        |
| `GET`    | `/api/studies/:studyId/responses` | Plural alias for the singular response route         |
| `PUT`    | `/api/studies/:studyId/responses` | Plural alias for the singular response route         |
| `DELETE` | `/api/studies/:studyId/responses` | Plural alias for the singular response route         |

Response saves validate fields against the selected form version, validate
required survey fields on submission, and support `expectedUpdatedAt` to
detect conflicting edits.

### Form-response documents

**Access:** The response owner or staff authorized to manage that response.

| Method   | Path                                                                           | Purpose                                  |
| -------- | ------------------------------------------------------------------------------ | ---------------------------------------- |
| `POST`   | `/api/form-responses/:responseId/documents`                                    | Retired upload path; returns `410 Gone`  |
| `POST`   | `/api/form-responses/:responseId/documents/upload-session`                     | Start or resume a resumable Drive upload |
| `POST`   | `/api/form-responses/:responseId/documents/upload-session/:sessionId/finalize` | Verify and finalize an uploaded document |
| `DELETE` | `/api/form-responses/:responseId/documents/:documentId`                        | Delete a response document               |

## Migration and acceptance status

All discovered Next.js API route methods are registered in Fastify; the
legacy Next.js app remains available as a reference and rollback path. API and
Vite typechecks and Fastify route/authentication and SPA-serving tests pass.
The single-function Vercel setup is configured, but a preview deployment and
Supabase-backed business workflows, live Google Drive upload/export behavior,
and role-scoped staging parity still need end-to-end acceptance before the
legacy Next.js runtime is removed. Apply the
`20261201000000_add_google_drive_sync_state.sql` migration before deploying
incremental Drive synchronization.
