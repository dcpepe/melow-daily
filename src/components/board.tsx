"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { BoardColumnData, BoardData, BoardTask, Owner } from "@/lib/board";
import { clearDone, completeTask, moveTask, reopenTask, restoreTasks } from "@/lib/actions/tasks";
import { useUndo } from "./undo";
import { DuePill, firstName, initials } from "./ui";
import { QuickAdd } from "./quick-add";
import { TaskPanel } from "./task-panel";

type Items = Record<string, string[]>; // column id -> task ids, in board order

function group(data: BoardData): Items {
  const items: Items = Object.fromEntries(data.columns.map((c) => [c.id, [] as string[]]));
  for (const t of data.tasks) items[t.columnId]?.push(t.id);
  return items;
}

const REFRESH_MS = 15_000;

export function Board({ data, meId, todayYmd }: { data: BoardData; meId: string; todayYmd: string }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [base, setBase] = useState(data);
  const [items, setItems] = useState<Items>(() => group(data));
  const [activeId, setActiveId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [owner, setOwner] = useState<string>("all"); // all | user id | none
  const [error, setError] = useState<string | null>(null);
  const showUndo = useUndo();

  // New server data replaces local order, except mid-drag.
  if (data !== base && !activeId) {
    setBase(data);
    setItems(group(data));
  }

  const byId = useMemo(() => new Map(data.tasks.map((t) => [t.id, t])), [data.tasks]);
  const people = data.people;

  // Keep both founders' boards in step: re-read the board every 15 s.
  useEffect(() => {
    const t = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, REFRESH_MS);
    return () => clearInterval(t);
  }, [router]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const visible = (id: string) => {
    const t = byId.get(id);
    if (!t) return false;
    if (owner === "all") return true;
    if (owner === "none") return t.ownerIds.length === 0;
    return t.ownerIds.includes(owner);
  };

  const findContainer = (id: string) => (id in items ? id : Object.keys(items).find((k) => items[k].includes(id)));

  function onDragStart(e: DragStartEvent) {
    setActiveId(String(e.active.id));
  }

  function onDragOver(e: DragOverEvent) {
    const over = e.over?.id;
    if (!over) return;
    const activeKey = String(e.active.id);
    const from = findContainer(activeKey);
    const to = findContainer(String(over));
    if (!from || !to || from === to) return;
    setItems((prev) => {
      const target = prev[to].filter((x) => x !== activeKey);
      const overIndex = target.indexOf(String(over));
      const at = overIndex >= 0 ? overIndex : target.length;
      return {
        ...prev,
        [from]: prev[from].filter((x) => x !== activeKey),
        [to]: [...target.slice(0, at), activeKey, ...target.slice(at)],
      };
    });
  }

  function onDragEnd(e: DragEndEvent) {
    const id = String(e.active.id);
    setActiveId(null);
    const over = e.over?.id ? String(e.over.id) : null;
    const col = findContainer(id);
    if (!col) return;
    let list = items[col];
    if (over && over !== id && list.includes(over)) {
      list = arrayMove(list, list.indexOf(id), list.indexOf(over));
      setItems((prev) => ({ ...prev, [col]: list }));
    }
    const original = byId.get(id);
    const index = list.indexOf(id);
    const originalIndex = original ? group(base)[original.columnId].indexOf(id) : -1;
    if (original && original.columnId === col && originalIndex === index) return;

    startTransition(async () => {
      try {
        await moveTask(id, col, index);
        setError(null);
      } catch {
        setError("Could not save that move. The board was reloaded.");
        router.refresh();
      }
    });
  }

  const doneCol = data.columns.find((c) => c.isDone);

  /** Circle on a card: done, or (in Done) back to To do. Both can be undone. */
  function toggleDone(id: string) {
    const t = byId.get(id);
    const from = findContainer(id);
    if (!t || !from || !doneCol) return;
    const toDone = from !== doneCol.id;
    const todoCol = data.columns.find((c) => c.key === "todo");
    const to = toDone ? doneCol.id : (todoCol?.id ?? from);
    setItems((prev) => ({
      ...prev,
      [from]: prev[from].filter((x) => x !== id),
      [to]: [id, ...prev[to].filter((x) => x !== id)],
    }));
    startTransition(async () => {
      try {
        if (toDone) {
          const before = await completeTask(id);
          showUndo(`Done: ${t.title}`, () => reopenTask(id, before));
        } else {
          const before = { columnId: t.columnId, sortOrder: t.sortOrder };
          await reopenTask(id);
          showUndo(`Moved back to To do: ${t.title}`, () => reopenTask(id, before));
        }
        setError(null);
      } catch {
        setError("Could not save that. The board was reloaded.");
      }
      router.refresh();
    });
  }

  function onClearDone() {
    startTransition(async () => {
      try {
        const ids = await clearDone();
        if (ids.length) {
          showUndo(`Cleared ${ids.length} done ${ids.length === 1 ? "task" : "tasks"}. Find them in Archive.`, () =>
            restoreTasks(ids),
          );
        }
        setError(null);
      } catch {
        setError("Could not clear Done. Try again.");
      }
      router.refresh();
    });
  }

  const active = activeId ? byId.get(activeId) : null;

  return (
    <div className="flex flex-col gap-3.5 px-8 pt-7 max-[600px]:px-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold tracking-[-0.01em]">Board</h1>
          <p className="mt-1 text-muted">Drag cards between columns. Click a card to open it.</p>
        </div>
        <div role="group" aria-label="Filter by owner" className="flex flex-wrap gap-1.5">
          <FilterChip on={owner === "all"} onClick={() => setOwner("all")}>
            All
          </FilterChip>
          {people.map((p) => (
            <FilterChip key={p.id} on={owner === p.id} onClick={() => setOwner(p.id)}>
              {p.id === meId ? "Me" : firstName(p)}
            </FilterChip>
          ))}
          <FilterChip on={owner === "none"} onClick={() => setOwner("none")}>
            Unassigned
          </FilterChip>
        </div>
      </div>

      <QuickAdd
        people={people}
        meId={meId}
        todayYmd={todayYmd}
        doingColumnId={data.columns.find((c) => c.key === "doing")?.id}
        todoColumnId={data.columns.find((c) => c.key === "todo")?.id}
        knownTags={data.tasks.flatMap((t) => t.tags)}
      />

      {error && (
        <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-[13.5px] text-danger">
          {error}
        </p>
      )}

      <div className="overflow-x-auto pb-3">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragStart={onDragStart}
          onDragOver={onDragOver}
          onDragEnd={onDragEnd}
          onDragCancel={() => {
            setActiveId(null);
            setItems(group(base));
          }}
        >
          <div className="flex w-max items-start gap-3">
            {data.columns.map((c) => (
              <Column
                key={c.id}
                column={c}
                ids={items[c.id].filter(visible)}
                byId={byId}
                people={people}
                todayYmd={todayYmd}
                openId={openId}
                onOpen={setOpenId}
                onToggleDone={toggleDone}
                onClear={c.isDone ? onClearDone : undefined}
              />
            ))}
          </div>
          <DragOverlay>
            {active ? <CardBody task={active} people={people} todayYmd={todayYmd} lifted /> : null}
          </DragOverlay>
        </DndContext>
      </div>

      {openId && byId.has(openId) && (
        <TaskPanel
          key={openId}
          taskId={openId}
          columns={data.columns}
          people={people}
          todayYmd={todayYmd}
          knownTags={[...new Set(data.tasks.flatMap((t) => t.tags))]}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  );
}

function FilterChip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={
        "rounded-full border px-2.5 py-1 text-[13px] " +
        (on ? "border-gold bg-gold-bg font-bold text-gold-dark" : "border-line bg-white text-[#333]")
      }
    >
      {children}
    </button>
  );
}

function Column({
  column,
  ids,
  byId,
  people,
  todayYmd,
  openId,
  onOpen,
  onToggleDone,
  onClear,
}: {
  column: BoardColumnData;
  ids: string[];
  byId: Map<string, BoardTask>;
  people: Owner[];
  todayYmd: string;
  openId: string | null;
  onOpen: (id: string) => void;
  onToggleDone: (id: string) => void;
  onClear?: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id });
  return (
    <section
      ref={setNodeRef}
      aria-label={column.name}
      className={
        "flex min-h-[460px] w-[268px] flex-col gap-2 rounded-[10px] border p-2.5 " +
        (isOver ? "border-gold-line bg-[#fbf8f2]" : "border-line bg-panel")
      }
    >
      <div className="flex items-baseline justify-between gap-2 px-1 pt-0.5 pb-1">
        <span className="font-bold">{column.name}</span>
        <span className="flex items-baseline gap-2.5">
          {onClear && ids.length > 0 && (
            <button
              type="button"
              onClick={onClear}
              title="Move every task in Done to the Archive"
              className="text-[13px] text-muted underline hover:text-ink"
            >
              Clear
            </button>
          )}
          <span className="text-muted">{ids.length}</span>
        </span>
      </div>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        {ids.map((id) => {
          const t = byId.get(id);
          return t ? (
            <SortableCard
              key={id}
              task={t}
              people={people}
              todayYmd={todayYmd}
              selected={openId === id}
              done={column.isDone}
              onOpen={() => onOpen(id)}
              onToggleDone={() => onToggleDone(id)}
            />
          ) : null;
        })}
      </SortableContext>
    </section>
  );
}

function SortableCard({
  task,
  people,
  todayYmd,
  selected,
  done,
  onOpen,
  onToggleDone,
}: {
  task: BoardTask;
  people: Owner[];
  todayYmd: string;
  selected: boolean;
  done: boolean;
  onOpen: () => void;
  onToggleDone: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id });
  return (
    <div
      ref={setNodeRef}
      className="relative"
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.35 : undefined,
      }}
    >
      {/* A sibling of the card, not inside it, so a click never starts a drag or opens the card. */}
      <button
        type="button"
        aria-label={done ? `Move "${task.title}" back to To do` : `Mark "${task.title}" done`}
        title={done ? "Not done" : "Mark done"}
        onClick={onToggleDone}
        className={
          "absolute top-[11px] left-[10px] z-[1] grid h-[18px] w-[18px] place-items-center rounded-full " +
          (done ? "border border-gold bg-gold text-white" : "border-[1.5px] border-gold bg-white hover:bg-gold-bg")
        }
      >
        {done && (
          <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <path d="M2.5 6.2l2.3 2.3 4.7-5" />
          </svg>
        )}
      </button>
      <button
        type="button"
        {...attributes}
        {...listeners}
        onClick={onOpen}
        className={
          "block w-full cursor-grab rounded-lg bg-white py-2.5 pr-[11px] pl-[36px] text-left shadow-[0_1px_1px_rgba(0,0,0,0.04)] " +
          (selected ? "border-2 border-gold " : "border border-line hover:border-line-2 ") +
          (done ? "text-muted" : "")
        }
      >
        <CardBody task={task} people={people} todayYmd={todayYmd} done={done} />
      </button>
    </div>
  );
}

function CardBody({
  task,
  people,
  todayYmd,
  lifted,
  done,
}: {
  task: BoardTask;
  people: Owner[];
  todayYmd: string;
  lifted?: boolean;
  done?: boolean;
}) {
  const owners = task.ownerIds.map((id) => people.find((p) => p.id === id)).filter(Boolean) as Owner[];
  const body = (
    <>
      <span
        className={
          "block text-[14px] font-bold " + (done ? "text-muted line-through decoration-[#c9c9c4]" : "text-ink")
        }
      >
        {task.title}
      </span>
      <span className="mt-2 flex flex-wrap items-center gap-[5px]">
        {owners.map((o) => (
          <span
            key={o.id}
            title={firstName(o)}
            className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#ede6d6] text-[11px] font-bold text-gold-dark"
          >
            {initials(o)}
          </span>
        ))}
        {task.dueDate && !done && <DuePill due={task.dueDate} todayYmd={todayYmd} />}
        {task.priority && (
          <span className="rounded border border-line px-[5px] text-[12px] text-[#333]">{task.priority}</span>
        )}
        {task.tags.length > 0 && (
          <span className="text-[12px] text-muted">{task.tags.map((t) => "#" + t).join(" ")}</span>
        )}
        {task.checklistTotal > 0 && (
          <span className="text-[12px] text-muted">
            {task.checklistDone} of {task.checklistTotal}
          </span>
        )}
      </span>
    </>
  );
  if (!lifted) return body;
  return (
    <div className="w-[246px] rotate-1 cursor-grabbing rounded-lg border border-gold bg-white px-[11px] py-2.5 shadow-lg">
      {body}
    </div>
  );
}
