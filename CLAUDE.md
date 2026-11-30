# Melow Daily

Founders' daily cockpit (Pepe and Alex). Next.js 16 App Router + Prisma 6 on
Supabase Postgres (project `melow-daily`, eu-central-1), deployed on Vercel (`fra1`).
Spec: the Melow Daily build brief (claude.ai/artifact/NEtoWYv23RgmVV5bwovQTY).

- Phase 1 (shipped): Google sign-in, kanban board, task editor, quick add, Notion import.
- Phase 2 (next): Google Calendar + Granola + Gmail sync, Claude-proposed tasks
  with accept/edit/deny, "Do it" drafts. Nothing is ever sent without a click.

## Conventions

- White UI, Arial, muted gold `#B89A5E` as the only accent (tokens in `src/app/globals.css`).
  No em dashes in UI copy.
- Due dates are calendar days: Postgres `DATE`, passed as `YYYY-MM-DD` strings
  (`src/lib/dates.ts`). "Today" is computed on the server in the user's time zone.
- Every mutation lives in `src/lib/actions/tasks.ts`: check the session, validate,
  write one `TaskActivity` row, `revalidatePath("/board")`.
- Auth is ours, no library: `src/lib/google.ts` (OIDC + PKCE) and `src/lib/session.ts`.
  Access = `ALLOWED_DOMAIN` + `ALLOWED_EMAILS`, re-checked on every request.
- Schema changes: edit `prisma/schema.prisma`, add a migration (`npx prisma migrate dev`),
  never edit an applied migration. Vercel runs `prisma migrate deploy && prisma db seed`.
- Every new table needs `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` in its migration:
  Supabase exposes the public schema over its REST API, and the app only uses Prisma.

## Before pushing

`npm run lint`, `npm test`, `npm run build`. Develop on a branch and open a PR to `main`.
Never commit `.env` or secrets; they live in Vercel environment variables.
