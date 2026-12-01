# Melow Daily

The founders' daily cockpit: one board for Pepe and Alex today, and in later
phases their calls, Granola notes and the tasks Claude proposes from them.
Built from the [Melow Daily build brief](https://claude.ai/artifact/NEtoWYv23RgmVV5bwovQTY);
screens follow the [clickable prototype](https://claude.ai/artifact/FZJzw2LRVR8y5YG3G32zNe).

## What works now (phase 1: Board)

- Google sign-in, limited to melow.ai accounts on `ALLOWED_EMAILS`.
- Kanban board: Inbox, To do, Doing today, Waiting, In review, Done. Drag and
  drop between and within columns; filter by owner. Both founders see changes
  within 15 seconds.
- Quick add: `Call Nordvolt CFO fri p1 #sales @alex` reads the due date,
  priority, tag and owner.
- Task editor: title, description, status, owners, due and start dates,
  priority, tags, company, checklist, links, comments and full history.
- One-time import of the Pepe + Alex Notion board.

Phase 2 adds Google Calendar and tasks Claude proposes from Granola calls (set `ANTHROPIC_API_KEY`,
then "Connect Granola" on Today); Gmail and "Do it" drafts come next. See the brief.

## Stack

Next.js 16 (App Router) on Vercel (`fra1`), Postgres on Supabase (Frankfurt)
through Prisma 6, Tailwind 4. No auth library: Google OpenID Connect with PKCE
(`src/lib/google.ts`) and a signed session cookie (`src/lib/session.ts`).

## Run locally

```bash
cp .env.example .env   # fill in the values
npm install
npx prisma migrate deploy && npm run db:seed
npm run dev
```

Checks before pushing: `npm run lint`, `npm test`, `npm run build`.

## Deploy

Vercel builds with `prisma migrate deploy && prisma db seed && next build`
(`vercel.json`). The database variables come from connecting the Supabase
project under Project > Storage. Set the rest from `.env.example` (except
`NOTION_TOKEN`) in the Vercel project.

## Import the Notion board

1. In Notion, create an internal integration and share the Pepe + Alex Kanban
   with it.
2. Run against the production database (`vercel env pull` gives you the
   database variables):

```bash
NOTION_TOKEN=... npm run import:notion -- --dry-run
NOTION_TOKEN=... npm run import:notion
```

Done cards are skipped unless you add `--include-done`. Re-running skips cards
already imported.
