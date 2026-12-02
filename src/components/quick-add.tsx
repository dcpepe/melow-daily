"use client";

import { useMemo, useState, useTransition } from "react";
import type { Owner } from "@/lib/board";
import { createTask } from "@/lib/actions/tasks";
import { dueLabel, parseYmd } from "@/lib/dates";
import { parseQuickAdd } from "@/lib/quick-add";
import { firstName } from "./ui";

export function QuickAdd({
  people,
  meId,
  todayYmd,
  doingColumnId,
  todoColumnId,
  knownTags,
}: {
  people: Owner[];
  meId: string;
  todayYmd: string;
  doingColumnId?: string;
  todoColumnId?: string;
  knownTags: string[];
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const today = parseYmd(todayYmd);
  const parsed = useMemo(() => parseQuickAdd(text, parseYmd(todayYmd), people, knownTags), [text, todayYmd, people, knownTags]);
  const ownerIds = parsed.ownerIds.length ? parsed.ownerIds : [meId];

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!parsed.title || pending) return;
    startTransition(async () => {
      try {
        await createTask({
          title: parsed.title,
          dueDate: parsed.due,
          priority: parsed.priority,
          tags: parsed.tags,
          ownerIds,
          columnId: parsed.due === todayYmd ? doingColumnId : todoColumnId,
        });
        setText("");
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not add the task.");
      }
    });
  }

  const hints = text.trim()
    ? [
        parsed.due ? dueLabel(parsed.due, today) : null,
        parsed.priority,
        ...parsed.tags.map((t) => "#" + t),
        ...ownerIds.map((id) => {
          const p = people.find((x) => x.id === id);
          return p ? (id === meId ? "Me" : firstName(p)) : null;
        }),
      ].filter(Boolean)
    : [];

  return (
    <form onSubmit={submit} className="flex flex-col gap-1.5">
      <div className="flex flex-wrap gap-2">
        <label htmlFor="quick-add" className="sr-only">
          New task
        </label>
        <input
          id="quick-add"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Add a task: Call Nordvolt CFO fri p1 #sales @alex"
          autoComplete="off"
          className="min-h-8 flex-[1_1_220px] rounded-full bg-chip px-3.5 text-[13px] outline-none placeholder:text-muted focus:bg-white focus:outline-1 focus:outline-acc"
        />
        <button
          type="submit"
          disabled={!parsed.title || pending}
          className="min-h-8 rounded-full bg-acc px-3.5 text-[13px] font-bold text-white disabled:opacity-40"
        >
          {pending ? "Adding…" : "Add"}
        </button>
      </div>
      {hints.length > 0 && (
        <div className="flex flex-wrap gap-1.5 text-[12.5px] text-muted" aria-live="polite">
          <span>Will add:</span>
          {hints.map((h, i) => (
            <span key={i} className="rounded-full bg-acc-bg px-2 text-acc-ink">
              {h}
            </span>
          ))}
        </div>
      )}
      {error && <p className="text-[13px] text-danger">{error}</p>}
    </form>
  );
}
