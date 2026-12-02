"use client";

import { useEffect, useState } from "react";
import type { BoardColumnData, Owner, TaskDetail } from "@/lib/board";
import {
  addChecklistItem,
  addComment,
  archiveTask,
  completeTask,
  deleteChecklistItem,
  loadTask,
  moveTask,
  reopenTask,
  restoreTasks,
  toggleChecklistItem,
  updateTask,
  type TaskPatch,
} from "@/lib/actions/tasks";
import { addDays, parseYmd, ymd } from "@/lib/dates";
import { canonicalTag, DEFAULT_TAGS } from "@/lib/quick-add";
import { Chip, firstName } from "./ui";
import { useUndo } from "./undo";
import { DoIt } from "./do-it";

const SOURCE_LABEL: Record<string, string> = {
  NOTION: "Imported from the Notion board",
  CALL: "From a call",
  EMAIL: "From an email",
  PROPOSAL: "Accepted from a proposal",
};

export function TaskPanel(props: {
  taskId: string;
  columns: BoardColumnData[];
  people: Owner[];
  todayYmd: string;
  knownTags: string[];
  onClose: () => void;
}) {
  const { taskId, onClose } = props;
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let alive = true;
    loadTask(taskId)
      .then((d) => {
        if (alive) setDetail(d);
      })
      .catch(() => {
        if (alive) setLoadError(true);
      });
    return () => {
      alive = false;
    };
  }, [taskId]);

  // After a save, re-read just this task. The board refreshes itself because
  // every action revalidates /board.
  const reload = async () => {
    try {
      setDetail(await loadTask(taskId));
    } catch {
      setLoadError(true);
    }
  };

  return (
    <aside
      aria-label="Task details"
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
      className="fixed inset-y-0 right-0 z-20 flex w-[min(480px,100%)] flex-col gap-3.5 overflow-y-auto border-l border-line bg-white px-[22px] pt-[18px] pb-10 shadow-[-10px_0_30px_rgba(0,0,0,0.08)]"
    >
      <div className="flex items-center justify-between">
        <span className="text-[13px] text-muted">
          {detail ? props.columns.find((c) => c.id === detail.columnId)?.name : "Loading…"}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-line-2 px-2.5 py-1 hover:border-acc"
          autoFocus
        >
          Close
        </button>
      </div>
      {loadError && <p className="text-danger">Could not load this task. Close and try again.</p>}
      {detail && <Editor key={detail.id} {...props} detail={detail} reload={reload} />}
    </aside>
  );
}

function Editor({
  detail,
  columns,
  people,
  todayYmd,
  knownTags,
  onClose,
  reload,
}: {
  detail: TaskDetail;
  columns: BoardColumnData[];
  people: Owner[];
  todayYmd: string;
  knownTags: string[];
  onClose: () => void;
  reload: () => Promise<void>;
}) {
  const [title, setTitle] = useState(detail.title);
  const [description, setDescription] = useState(detail.description);
  const [company, setCompany] = useState(detail.company ?? "");
  const [newTag, setNewTag] = useState("");
  const [newLink, setNewLink] = useState("");
  const [newItem, setNewItem] = useState("");
  const [comment, setComment] = useState("");
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(0);
  const pending = saving > 0;
  const showUndo = useUndo();
  const isDone = columns.find((c) => c.id === detail.columnId)?.isDone ?? false;
  const archived = detail.archivedAt !== null;

  const today = parseYmd(todayYmd);
  const run = async (fn: () => Promise<unknown>) => {
    setSaving((n) => n + 1);
    try {
      await fn();
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save that change.");
    } finally {
      setSaving((n) => n - 1);
      await reload();
    }
  };
  const save = (patch: TaskPatch) => run(() => updateTask(detail.id, patch));

  const tagOptions = [...new Set([...DEFAULT_TAGS, ...knownTags, ...detail.tags])];
  const dueChoices: { label: string; value: string | null }[] = [
    { label: "Today", value: todayYmd },
    { label: "Tomorrow", value: ymd(addDays(today, 1)) },
    { label: "In 3 days", value: ymd(addDays(today, 3)) },
    {
      label: "Next week",
      value: ymd(addDays(today, (8 - today.getDay()) % 7 || 7)),
    },
    { label: "No date", value: null },
  ];

  return (
    <div className="flex flex-col gap-4">
      {archived ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-panel px-3 py-2.5 text-[13.5px]">
          <span className="text-muted">
            Archived on{" "}
            {new Date(detail.archivedAt!).toLocaleDateString("en-GB", {
              day: "numeric",
              month: "short",
              year: "numeric",
            })}
            .
          </span>
          <button
            type="button"
            disabled={pending}
            onClick={async () => {
              await run(() => restoreTasks([detail.id]));
              showUndo(`Restored: ${detail.title}`, () => archiveTask(detail.id));
            }}
            className="rounded-lg bg-ink px-3 py-1.5 font-bold text-white disabled:opacity-50"
          >
            Restore to the board
          </button>
        </div>
      ) : (
        <div>
          <button
            type="button"
            disabled={pending}
            onClick={async () => {
              if (isDone) {
                const before = { columnId: detail.columnId, sortOrder: 0 };
                await run(() => reopenTask(detail.id));
                showUndo(`Moved back to To do: ${detail.title}`, () => completeTask(detail.id).then(() => before));
              } else {
                let before: Awaited<ReturnType<typeof completeTask>> | null = null;
                await run(async () => {
                  before = await completeTask(detail.id);
                });
                if (before) {
                  const place = before;
                  showUndo(`Done: ${detail.title}`, () => reopenTask(detail.id, place));
                }
              }
            }}
            className={
              "inline-flex items-center gap-2 rounded-lg px-3 py-1.5 font-bold disabled:opacity-50 " +
              (isDone ? "border border-line-2 bg-white text-ink" : "bg-ink text-white")
            }
          >
            <span
              aria-hidden
              className={
                "grid h-4 w-4 place-items-center rounded-full " +
                (isDone ? "border border-acc bg-acc" : "border-[1.5px] border-white")
              }
            />
            {isDone ? "Reopen" : "Mark done"}
          </button>
        </div>
      )}

      {!archived && <DoIt taskId={detail.id} />}

      <div>
        <label htmlFor="task-title" className="mb-1 block text-[13px] text-muted">
          Title
        </label>
        <input
          id="task-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => title.trim() && title !== detail.title && save({ title })}
          className="w-full rounded-lg border border-line-2 px-2.5 py-2 text-[17px] font-bold"
        />
      </div>

      <div>
        <label htmlFor="task-desc" className="mb-1 block text-[13px] text-muted">
          Description
        </label>
        <textarea
          id="task-desc"
          rows={5}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onBlur={() => description !== detail.description && save({ description })}
          placeholder="Context, next steps, links"
          className="w-full resize-y rounded-lg border border-line-2 px-2.5 py-2"
        />
      </div>

      <div className="grid grid-cols-[84px_minmax(0,1fr)] items-start gap-x-3 gap-y-3">
        <span className="pt-1 text-[13px] text-muted">Status</span>
        <div className="flex flex-wrap gap-[5px]">
          {columns.map((c) => (
            <Chip
              key={c.id}
              on={detail.columnId === c.id}
              disabled={pending}
              onClick={() => detail.columnId !== c.id && run(() => moveTask(detail.id, c.id, 0))}
            >
              {c.name}
            </Chip>
          ))}
        </div>

        <span className="pt-1 text-[13px] text-muted">Owners</span>
        <div className="flex flex-wrap gap-[5px]">
          {people.map((p) => {
            const on = detail.ownerIds.includes(p.id);
            return (
              <Chip
                key={p.id}
                on={on}
                disabled={pending}
                onClick={() =>
                  save({
                    ownerIds: on ? detail.ownerIds.filter((x) => x !== p.id) : [...detail.ownerIds, p.id],
                  })
                }
              >
                {firstName(p)}
              </Chip>
            );
          })}
        </div>

        <span className="pt-1 text-[13px] text-muted">Due</span>
        <div className="flex flex-wrap items-center gap-[5px]">
          {dueChoices.map((d) => (
            <Chip
              key={d.label}
              on={detail.dueDate === d.value}
              disabled={pending}
              onClick={() => save({ dueDate: d.value })}
            >
              {d.label}
            </Chip>
          ))}
          <label className="sr-only" htmlFor="task-due">
            Due date
          </label>
          <input
            id="task-due"
            type="date"
            value={detail.dueDate ?? ""}
            onChange={(e) => save({ dueDate: e.target.value || null })}
            className="rounded-lg border border-line px-2 py-0.5 text-[13px]"
          />
        </div>

        <span className="pt-1 text-[13px] text-muted">Start</span>
        <div>
          <label className="sr-only" htmlFor="task-start">
            Start date
          </label>
          <input
            id="task-start"
            type="date"
            value={detail.startDate ?? ""}
            onChange={(e) => save({ startDate: e.target.value || null })}
            className="rounded-lg border border-line px-2 py-0.5 text-[13px]"
          />
          <span className="ml-2 text-[12.5px] text-muted">Hidden from Today until then</span>
        </div>

        <span className="pt-1 text-[13px] text-muted">Priority</span>
        <div className="flex flex-wrap gap-[5px]">
          {(["P0", "P1", "P2"] as const).map((p) => (
            <Chip
              key={p}
              on={detail.priority === p}
              disabled={pending}
              onClick={() => save({ priority: detail.priority === p ? null : p })}
            >
              {p}
            </Chip>
          ))}
        </div>

        <span className="pt-1 text-[13px] text-muted">Tags</span>
        <div className="flex flex-wrap items-center gap-[5px]">
          {tagOptions.map((t) => {
            const on = detail.tags.includes(t);
            return (
              <Chip
                key={t}
                on={on}
                disabled={pending}
                onClick={() =>
                  save({
                    tags: on ? detail.tags.filter((x) => x !== t) : [...detail.tags, t],
                  })
                }
              >
                #{t}
              </Chip>
            );
          })}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const t = canonicalTag(newTag, tagOptions);
              if (t && !detail.tags.includes(t)) save({ tags: [...detail.tags, t] });
              setNewTag("");
            }}
          >
            <label className="sr-only" htmlFor="new-tag">
              New tag
            </label>
            <input
              id="new-tag"
              value={newTag}
              onChange={(e) => setNewTag(e.target.value)}
              placeholder="New tag"
              className="w-24 rounded-full border border-dashed border-line-2 px-2.5 py-0.5 text-[13px]"
            />
          </form>
        </div>

        <label htmlFor="task-company" className="pt-1 text-[13px] text-muted">
          Company
        </label>
        <input
          id="task-company"
          value={company}
          onChange={(e) => setCompany(e.target.value)}
          onBlur={() => company !== (detail.company ?? "") && save({ company: company || null })}
          placeholder="e.g. Halcyon Bank"
          className="rounded-lg border border-line px-2.5 py-1"
        />
      </div>

      <section>
        <h3 className="mb-1 text-[13px] text-muted">Checklist</h3>
        {detail.checklist.map((c) => (
          <div key={c.id} className="group flex items-center gap-2 py-[3px]">
            <button
              type="button"
              onClick={() => run(() => toggleChecklistItem(c.id))}
              aria-label={c.done ? `Mark "${c.text}" not done` : `Mark "${c.text}" done`}
              aria-pressed={c.done}
              className={
                "h-[18px] w-[18px] shrink-0 rounded " +
                (c.done ? "border border-acc bg-acc" : "border-[1.5px] border-[#b9b9b4] bg-white")
              }
            />
            <span className={"flex-1 " + (c.done ? "text-faint line-through" : "")}>{c.text}</span>
            <button
              type="button"
              onClick={() => run(() => deleteChecklistItem(c.id))}
              className="text-[12.5px] text-muted opacity-0 group-hover:opacity-100 focus:opacity-100"
            >
              Remove
            </button>
          </div>
        ))}
        <form
          className="mt-1.5 flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            const t = newItem.trim();
            if (t) run(() => addChecklistItem(detail.id, t));
            setNewItem("");
          }}
        >
          <label className="sr-only" htmlFor="new-item">
            New checklist item
          </label>
          <input
            id="new-item"
            value={newItem}
            onChange={(e) => setNewItem(e.target.value)}
            placeholder="Add an item"
            className="flex-1 rounded-lg border border-line-2 px-2.5 py-1.5"
          />
          <button type="submit" className="rounded-lg border border-line-2 px-3">
            Add
          </button>
        </form>
      </section>

      <section>
        <h3 className="mb-1 text-[13px] text-muted">Links</h3>
        {detail.links.map((l) => (
          <div key={l} className="flex items-center gap-2 py-[3px]">
            <a href={l} target="_blank" rel="noopener noreferrer" className="flex-1 truncate text-acc-ink underline">
              {l}
            </a>
            <button
              type="button"
              onClick={() => save({ links: detail.links.filter((x) => x !== l) })}
              className="text-[12.5px] text-muted"
            >
              Remove
            </button>
          </div>
        ))}
        <form
          className="mt-1.5 flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            const l = newLink.trim();
            if (l) save({ links: [...detail.links, l] });
            setNewLink("");
          }}
        >
          <label className="sr-only" htmlFor="new-link">
            New link
          </label>
          <input
            id="new-link"
            type="url"
            value={newLink}
            onChange={(e) => setNewLink(e.target.value)}
            placeholder="https://"
            className="flex-1 rounded-lg border border-line-2 px-2.5 py-1.5"
          />
          <button type="submit" className="rounded-lg border border-line-2 px-3">
            Add
          </button>
        </form>
      </section>

      {SOURCE_LABEL[detail.source] && (
        <p className="text-[13px] text-muted">
          {SOURCE_LABEL[detail.source]}
          {detail.sourceUrl && (
            <>
              {" "}
              <a href={detail.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">
                Open source
              </a>
            </>
          )}
        </p>
      )}

      <section>
        <h3 className="mb-1 text-[13px] text-muted">Comments</h3>
        {detail.comments.map((c) => (
          <div key={c.id} className="border-t border-[#f0f0ed] py-2">
            <div className="text-[12.5px] text-muted">
              {c.author},{" "}
              {new Date(c.createdAt).toLocaleString("en-GB", {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </div>
            <div className="whitespace-pre-wrap">{c.body}</div>
          </div>
        ))}
        <form
          className="mt-1.5 flex flex-col gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            const b = comment.trim();
            if (b) run(() => addComment(detail.id, b));
            setComment("");
          }}
        >
          <label className="sr-only" htmlFor="new-comment">
            Comment
          </label>
          <textarea
            id="new-comment"
            rows={2}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Write a comment for Pepe or Alex"
            className="rounded-lg border border-line-2 px-2.5 py-1.5"
          />
          <button type="submit" className="self-start rounded-lg border border-line-2 px-3 py-1">
            Comment
          </button>
        </form>
      </section>

      <section>
        <h3 className="mb-1 text-[13px] text-muted">History</h3>
        {detail.activity.map((a) => (
          <div key={a.id} className="border-t border-[#f0f0ed] py-1 text-[13px]">
            <span className="font-bold">{a.who ?? "Someone"}</span> {a.action.toLowerCase()}
            {a.detail ? `: ${a.detail}` : ""}
            <span className="text-muted">
              {", "}
              {new Date(a.createdAt).toLocaleString("en-GB", {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </span>
          </div>
        ))}
      </section>

      {error && (
        <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-[13.5px] text-danger">
          {error}
        </p>
      )}

      {!archived && (
        <div className="flex gap-2 border-t border-line pt-3">
          {!confirmArchive ? (
            <button
              type="button"
              onClick={() => setConfirmArchive(true)}
              className="rounded-lg border border-line px-3 py-1.5 text-danger"
            >
              Archive task
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={async () => {
                  await run(() => archiveTask(detail.id));
                  onClose();
                  showUndo(`Archived: ${detail.title}. Find it in Archive.`, () => restoreTasks([detail.id]));
                }}
                className="rounded-lg bg-danger px-3 py-1.5 font-bold text-white"
              >
                Yes, archive it
              </button>
              <button
                type="button"
                onClick={() => setConfirmArchive(false)}
                className="rounded-lg border border-line-2 px-3 py-1.5"
              >
                Keep it
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
