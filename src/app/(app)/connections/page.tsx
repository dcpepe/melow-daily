import { db } from "@/lib/db";
import { requireUserOrRedirect } from "@/lib/session";
import { claudeConfigured } from "@/lib/granola-sync";
import { Connections } from "@/components/connections";

export const dynamic = "force-dynamic";

export default async function ConnectionsPage({ searchParams }: { searchParams: Promise<{ granola?: string }> }) {
  const { granola: result } = await searchParams;
  const user = await requireUserOrRedirect();
  const [google, granola, notes] = await Promise.all([
    db.connection.findUnique({ where: { userId_provider: { userId: user.id, provider: "google" } } }),
    db.granolaConnection.findUnique({ where: { userId: user.id } }),
    db.granolaNote.count({ where: { userId: user.id } }),
  ]);
  const time = (d: Date | null | undefined) =>
    d
      ? new Intl.DateTimeFormat("en-GB", { timeZone: user.timezone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(d)
      : null;
  return (
    <Connections
      result={result ?? null}
      google={
        google
          ? { status: google.status, account: google.accountEmail, syncedAt: time(google.lastSyncedAt), error: google.lastSyncError }
          : null
      }
      granola={
        granola
          ? { status: granola.status, syncedAt: time(granola.lastSyncedAt), error: granola.lastSyncError, notes }
          : null
      }
      claude={claudeConfigured()}
    />
  );
}
