import { requireUserOrRedirect } from "@/lib/session";
import { db } from "@/lib/db";
import { Sidebar } from "@/components/sidebar";
import { UndoProvider } from "@/components/undo";
import { TimezoneSync } from "@/components/timezone-sync";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUserOrRedirect();
  const todayCount = await db.task.count({
    where: {
      archivedAt: null,
      column: { key: "doing" },
      OR: [{ owners: { some: { id: user.id } } }, { owners: { none: {} } }],
    },
  });
  return (
    <UndoProvider>
      <TimezoneSync stored={user.timezone} />
      <div className="flex min-h-screen max-[700px]:flex-col">
        <Sidebar email={user.email} name={user.name} todayCount={todayCount} />
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </UndoProvider>
  );
}
