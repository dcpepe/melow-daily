"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ArchivedTask, BoardColumnData, Owner } from "@/lib/board";
import { archiveTask, restoreTasks } from "@/lib/actions/tasks";
import { TaskPanel } from "./task-panel";
import { firstName, initials } from "./ui";
import { useUndo } from "./undo";

// Archived tasks: search them, open one, or put it back on the board.

export function ArchiveList({
  tasks,
  columns,
  people,
  todayYmd,
}: {
  tasks: ArchivedTask[];
  columns: BoardColumnData[];
  people: Owner[];
  todayYmd: string;
}) {
  const router = useRouter();
  const showUndo = useUndo();
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return tasks.filter((t) => {
      if (hidden.includes(t.id)) return false;
      const hay = [t.title, t.company ?? "", ...t.tags, t.columnName].join(" ").toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [tasks, q, hidden]);

  function restore(t: ArchivedTask) {
    setHidden((h) => [...h, t.id]);
    startTransition(async () => {
      try {
        await restoreTasks([t.id]);
        showUndo(`Restored to ${t.columnName}: ${t.title}`, async () => {
          await archiveTask(t.id);
          setHidden((h) => h.filter((x) => x !== t.id));
        });
        setError(null);
      } catch {
        setHidden((h) => h.filter((x) => x !== t.id));
        setError("Could not restore that task. Try again.");
      }
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-4 px-8 pt-7 max-[600px]:px-4">
      <div>
        <h1 className="text-[28px] font-bold tracking-[-0.01em]">Archive</h1>
        <p className="mt-1 text-muted">
          Tasks you archived or cleared from Done. Restore puts a task back in the column it was in.
        </p>
      </div>

      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search by title, company or tag"
        aria-label="Search the archive"
        className="w-full max-w-[520px] rounded-lg border border-line-2 px-3 py-2"
      />

      {error && (
        <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-[13.5px] text-danger">
          {error}
        </p>
      )}

      {tasks.length === 0 ? (
        <p className="text-muted">Nothing archived yet.</p>
      ) : shown.length === 0 ? (
        <p className="text-muted">No archived task matches.</p>
      ) : (
        <ul className="rounded-[10px] border border-line">
          {shown.map((t) => {
            const owners = t.ownerIds.map((id) => people.find((p) => p.id === id)).filter(Boolean) as Owner[];
            return (
              <li key={t.id} className="flex items-center gap-3 border-t border-[#f0f0ed] px-4 py-2.5 first:border-t-0">
                <button type="button" onClick={() => setOpenId(t.id)} className="min-w-0 flex-1 text-left">
                  <span className="block truncate font-bold hover:underline">{t.title}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted">
                    <span className={t.wasDone ? "text-ok" : ""}>{t.wasDone ? "Done" : `Was in ${t.columnName}`}</span>
                    <span>
                      Archived{" "}
                      {new Date(t.archivedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                    </span>
                    {t.company && <span>{t.company}</span>}
                    {t.tags.length > 0 && <span>{t.tags.map((x) => "#" + x).join(" ")}</span>}
                    {owners.map((o) => (
                      <span
                        key={o.id}
                        title={firstName(o)}
                        className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#ede6d6] text-[11px] font-bold text-gold-dark"
                      >
                        {initials(o)}
                      </span>
                    ))}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => restore(t)}
                  className="shrink-0 rounded-lg border border-line-2 px-3 py-1.5 text-[13.5px] hover:border-gold"
                >
                  Restore
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {openId && (
        <TaskPanel
          key={openId}
          taskId={openId}
          columns={columns}
          people={people}
          todayYmd={todayYmd}
          knownTags={[]}
          onClose={() => {
            setOpenId(null);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
