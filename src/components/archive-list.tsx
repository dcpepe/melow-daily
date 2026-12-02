"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ArchivedTask, BoardColumnData, Owner } from "@/lib/board";
import { archiveTask, restoreTasks } from "@/lib/actions/tasks";
import { TaskPanel } from "./task-panel";
import { StatusRing, firstName, initials } from "./ui";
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
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-2.5">
        <h1 className="text-[15px] font-bold">Archive</h1>
        <span className="text-muted">{tasks.length} tasks</span>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search by title, company or tag"
          aria-label="Search the archive"
          className="ml-auto w-[min(320px,100%)] rounded-full bg-chip px-3.5 py-1.5 text-[13px] outline-none placeholder:text-muted focus:bg-white focus:outline-1 focus:outline-acc max-[700px]:ml-0"
        />
      </div>
      <p className="px-4 pt-3 pb-1 text-[13px] text-muted">Tasks you archived or cleared from Done. Restore puts a task back where it was.</p>

      {error && (
        <p role="alert" className="mx-4 rounded-lg bg-danger-bg px-3 py-2 text-[13.5px] text-danger">
          {error}
        </p>
      )}

      {tasks.length === 0 ? (
        <p className="px-4 py-2 text-muted">Nothing archived yet. Clear on the Done column of the Board moves done tasks here.</p>
      ) : shown.length === 0 ? (
        <p className="px-4 py-2 text-muted">No archived task matches.</p>
      ) : (
        <ul className="py-1">
          {shown.map((t) => {
            const owners = t.ownerIds.map((id) => people.find((p) => p.id === id)).filter(Boolean) as Owner[];
            return (
              <li key={t.id} className="mx-2 flex min-h-9 items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 hover:bg-hover">
                <StatusRing status={t.wasDone ? "done" : "todo"} />
                <button type="button" onClick={() => setOpenId(t.id)} className="min-w-0 flex-1 text-left">
                  <span className="block truncate">{t.title}</span>
                  <span className="flex flex-wrap items-center gap-x-2 text-[12px] text-muted">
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
                        className="inline-flex h-[18px] w-[18px] items-center justify-center rounded-full bg-acc-bg text-[10.5px] font-bold text-acc-ink"
                      >
                        {initials(o)}
                      </span>
                    ))}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => restore(t)}
                  className="shrink-0 rounded-full border border-line-2 px-3 py-1 text-[12.5px] hover:border-faint"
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
