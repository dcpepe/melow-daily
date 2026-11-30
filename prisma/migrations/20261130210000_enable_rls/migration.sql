-- Supabase publishes tables in the public schema through its REST API.
-- Melow Daily only talks to the database through Prisma as the table owner,
-- which RLS does not restrict. Enabling RLS with no policies blocks the API
-- roles (anon, authenticated) from every table.
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BoardColumn" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Task" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ChecklistItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TaskComment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TaskActivity" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "_TaskOwners" ENABLE ROW LEVEL SECURITY;
-- Prisma's own bookkeeping table. Guarded: it does not exist when Prisma
-- replays migrations into a shadow database (prisma migrate dev / diff).
DO $$
BEGIN
  IF to_regclass('public."_prisma_migrations"') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public."_prisma_migrations" ENABLE ROW LEVEL SECURITY';
  END IF;
END $$;
