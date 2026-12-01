"use client";

import { useState, useTransition } from "react";
import { completeTask, reopenTask } from "@/lib/actions/tasks";
import { useUndo } from "./undo";
import { DuePill } from "./ui";

type Item = { id: string; title: string; dueDate: string | null; priority: string | null };

export function DoingToday({ tasks, todayYmd }: { tasks: Item[]; todayYmd: string }) {
  const showUndo = useUndo();
  const [hidden, setHidden] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const visible = tasks.filter((t) => !hidden.includes(t.id));

  if (!visible.length) {
    return <p className="py-2 text-[14px] text-muted">Nothing in Doing today. Pick something from the board.</p>;
  }
  return (
    <ul>
      {error && <li className="py-1 text-[13px] text-danger">{error}</li>}
      {visible.map((t) => (
        <li key={t.id} className="grid grid-cols-[28px_minmax(0,1fr)] items-start gap-2 border-t border-[#f0f0ed] py-2 first:border-t-0">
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
                } catch {
                  setHidden((h) => h.filter((x) => x !== t.id));
                  setError("Could not mark that done. Try again.");
                }
              });
            }}
            className="mt-0.5 h-[22px] w-[22px] rounded-full border-[1.5px] border-gold bg-white hover:bg-gold-bg"
          />
          <div>
            <div>{t.title}</div>
            {(t.dueDate || t.priority) && (
              <div className="mt-0.5 flex gap-1.5">
                {t.dueDate && <DuePill due={t.dueDate} todayYmd={todayYmd} />}
                {t.priority && <span className="rounded border border-line px-[5px] text-[12px]">{t.priority}</span>}
              </div>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
