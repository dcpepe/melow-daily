"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { BoardColumnData, Owner } from "@/lib/board";
import { completeTask, reopenTask } from "@/lib/actions/tasks";
import { TaskPanel } from "./task-panel";
import { DuePill } from "./ui";
import { useUndo } from "./undo";

export type ListTask = {
  id: string;
  title: string;
  dueDate: string | null;
  priority: string | null;
  columnName: string;
  showColumn?: boolean; // e.g. "Waiting" next to a task that is not in Doing today
};

/** A short task list for Today: tick to finish (with undo), click to open. */
export function TaskList({
  tasks,
  todayYmd,
  empty,
  limit,
  columns,
  people,
}: {
  tasks: ListTask[];
  todayYmd: string;
  empty: string;
  limit?: number;
  columns: BoardColumnData[];
  people: Owner[];
}) {
  const router = useRouter();
  const showUndo = useUndo();
  const [hidden, setHidden] = useState<string[]>([]);
  const [all, setAll] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const visible = tasks.filter((t) => !hidden.includes(t.id));
  const shown = limit && !all ? visible.slice(0, limit) : visible;

  return (
    <>
      {visible.length === 0 ? (
        <p className="py-1.5 text-[13.5px] text-muted">{empty}</p>
      ) : (
        <ul>
          {error && <li className="py-1 text-[13px] text-danger">{error}</li>}
          {shown.map((t) => (
            <li key={t.id} className="grid grid-cols-[26px_minmax(0,1fr)] items-start gap-2 border-t border-[#f3f3f0] py-2 first:border-t-0">
              <button
                type="button"
                aria-label={`Mark "${t.title}" done`}
                onClick={() => {
                  setHidden((h) => [...h, t.id]);
                  startTransition(async () => {
                    try {
                      const before = await completeTask(t.id);
                      showUndo(`Done: ${t.title}`, async () => {
                        await reopenTask(t.id, before);
                        setHidden((h) => h.filter((x) => x !== t.id));
                      });
                      setError(null);
                    } catch {
                      setHidden((h) => h.filter((x) => x !== t.id));
                      setError("Could not mark that done. Try again.");
                    }
                  });
                }}
                className="mt-px h-[20px] w-[20px] rounded-full border-[1.5px] border-gold bg-white hover:bg-gold-bg"
              />
              <button type="button" onClick={() => setOpenId(t.id)} className="min-w-0 text-left">
                <span className="block text-[14.5px] leading-snug hover:underline">{t.title}</span>
                {(t.dueDate || t.priority || t.showColumn) && (
                  <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[12.5px] text-muted">
                    {t.dueDate && <DuePill due={t.dueDate} todayYmd={todayYmd} />}
                    {t.priority && <span className="rounded border border-line px-[5px] text-[12px] text-[#333]">{t.priority}</span>}
                    {t.showColumn && <span>{t.columnName}</span>}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {limit && visible.length > limit && (
        <button type="button" onClick={() => setAll(!all)} className="mt-1 text-[13px] text-muted underline hover:text-ink">
          {all ? "Show fewer" : `Show all ${visible.length}`}
        </button>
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
    </>
  );
}
