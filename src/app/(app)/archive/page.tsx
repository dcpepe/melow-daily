import { getArchive } from "@/lib/board";
import { db } from "@/lib/db";
import { requireUserOrRedirect } from "@/lib/session";
import { ymdInZone } from "@/lib/day-layout";
import { ArchiveList } from "@/components/archive-list";

export const dynamic = "force-dynamic";

export default async function ArchivePage() {
  const user = await requireUserOrRedirect();
  const [tasks, columns, people] = await Promise.all([
    getArchive(),
    db.boardColumn.findMany({ orderBy: { sortOrder: "asc" } }),
    db.user.findMany({ orderBy: { email: "asc" }, select: { id: true, email: true, name: true } }),
  ]);
  return (
    <ArchiveList
      tasks={tasks}
      columns={columns.map((c) => ({ id: c.id, key: c.key, name: c.name, isDone: c.isDone }))}
      people={people}
      todayYmd={ymdInZone(new Date(), user.timezone)}
    />
  );
}
