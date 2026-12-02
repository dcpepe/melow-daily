# Melow Daily

Founders' daily cockpit (Pepe and Alex). Next.js 16 App Router + Prisma 6 on
Supabase Postgres (project `melow-daily`, eu-central-1), deployed on Vercel (`fra1`).
Spec: the Melow Daily build brief (claude.ai/artifact/NEtoWYv23RgmVV5bwovQTY).

- Phase 1 (shipped): Google sign-in, kanban board, task editor, quick add, Notion import.
- Phase 2 (in progress): Google Calendar sync + Today view (done); Granola proposals with
  accept/edit/deny (done); "Do it" for accepted Email and Meeting tasks (done); next Gmail
  reading. Nothing is ever sent without a click.

## Conventions

- Look: Linear structure with a soft, ChatGPT-like surface. White, cool greys, one blue accent
  `#2f6fe4` (tokens in `src/app/globals.css`: `acc`, `acc-bg`, `acc-ink`, `chip`, `hover`, `wait`,
  `rev`). Arial, 13.5px rows, rounded-full pills, no card borders where space will do.
  Status circles (`StatusRing` in `src/components/ui.tsx`) mark each column; icons via `Icon`.
  No visible keyboard hints. No Join buttons. No em dashes in UI copy.
- Due dates are calendar days: Postgres `DATE`, passed as `YYYY-MM-DD` strings
  (`src/lib/dates.ts`). "Today" is computed on the server in the user's time zone, which follows
  the browser (`src/components/timezone-sync.tsx` updates `User.timezone` when you travel).
- Today (`src/components/today-view.tsx`): one-line rows in sections To review (grouped by call),
  Doing today, Overdue, Coming up; a details panel on the right shows the selected row or, with
  nothing selected, the schedule as a thin timeline (bottom sheet on phones). Hidden keys:
  J/K move, A add, D dismiss, X done, Enter open, Esc close; G then T/B/A/C switches page.
- "Do it" (`src/components/do-it.tsx`, `src/lib/actions/drafts.ts`): for a task accepted from a
  call, Email tasks get a Claude draft (`src/lib/draft-email.ts`, stored in `Draft`, editable)
  opened with a Gmail compose link; Meeting tasks get a prefilled Google Calendar link
  (`src/lib/do-it.ts`). Links carry `authuser` so the right Google account opens. No Gmail scope.
- Connections (`/connections`): Google Calendar, Granola and Claude status with connect,
  refresh and disconnect. Granola sign-in returns there.
- Every mutation lives in `src/lib/actions/tasks.ts`: check the session, validate,
  write one `TaskActivity` row, `revalidatePath("/board")`.
- Closing tasks: the circle on a card, "Mark done" in the task panel and the tick on Today all call
  `completeTask` (top of Done) and show the app-wide undo bar (`src/components/undo.tsx`, 6 s).
  Done tasks stay in Done until "Clear" on the Done column archives them. Archived tasks are never
  deleted: `/archive` lists them with search and Restore (back to the column they were in).
- Auth is ours, no library: `src/lib/google.ts` (OIDC + PKCE) and `src/lib/session.ts`.
  Access = `ALLOWED_DOMAIN` + `ALLOWED_EMAILS`, re-checked on every request.
- Schema changes: edit `prisma/schema.prisma`, add a migration (`npx prisma migrate dev`),
  never edit an applied migration. Only production deploys migrate and seed
  (`scripts/migrate-if-production.mjs`); PR previews share the production database and
  run against the schema already on main, so a preview of a schema PR can error until merged.
- Google sign-in also grants read-only calendar access (one step, no separate connect flow);
  `?consent=1` on `/api/auth/google/start` re-asks to recover a lost calendar token.
- Google tokens are encrypted with `TOKEN_ENCRYPTION_KEY` (`src/lib/token-crypto.ts`).
  Calendar sync (`src/lib/calendar-sync.ts`) runs on Today load when older than 5 min and on Refresh;
  `GOOGLE_CALENDAR_API_BASE` points it at a fake API for local end-to-end tests.
- Granola proposals: each user connects Granola over MCP ("Connect Granola" on Today; OAuth with
  dynamic client registration via `@modelcontextprotocol/sdk`, sign-in stored encrypted in
  `GranolaConnection`, `src/lib/granola-auth.ts`). Works on every Granola plan; no API key.
  `src/lib/granola-mcp.ts` calls `search_meetings` / `get_meetings`; `src/lib/granola-parse.ts`
  parses their XML-like text. `src/lib/granola-sync.ts` runs via `after()` on Today load (5 min
  staleness, last 3 days, at most 2 notes read by Claude per run, each note once, claimed atomically).
  Prompt + Zod schema in `src/lib/proposal-extract.ts` (confidence 70+, at most 3 per call, open
  tasks passed in to avoid duplicates); actions in `src/lib/actions/proposals.ts`; single denials
  feed back into the prompt ("Dismiss all" does not). The review list shows calls from the last 3 days. `GRANOLA_MCP_URL` and `ANTHROPIC_BASE_URL` point at fakes for
  local end-to-end tests.
- Every new table needs `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` in its migration:
  Supabase exposes the public schema over its REST API, and the app only uses Prisma.

## Before pushing

`npm run lint`, `npm test`, `npm run build`. Develop on a branch and open a PR to `main`.
Never commit `.env` or secrets; they live in Vercel environment variables.
