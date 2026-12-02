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
import { DuePill, StatusRing, firstName, initials } from "./ui";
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
    <div className="flex h-screen flex-col max-[700px]:h-auto">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-2.5">
        <h1 className="text-[15px] font-bold">Board</h1>
        <span className="text-muted">{data.tasks.filter((t) => !data.columns.find((c) => c.id === t.columnId)?.isDone).length} open</span>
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
        <div className="ml-auto w-[min(420px,100%)] max-[700px]:ml-0">
      <QuickAdd
        people={people}
        meId={meId}
        todayYmd={todayYmd}
        doingColumnId={data.columns.find((c) => c.key === "doing")?.id}
        todoColumnId={data.columns.find((c) => c.key === "todo")?.id}
        knownTags={data.tasks.flatMap((t) => t.tags)}
      />
        </div>
      </div>

      {error && (
        <p role="alert" className="mx-4 mt-2 rounded-lg bg-danger-bg px-3 py-2 text-[13.5px] text-danger">
          {error}
        </p>
      )}

      <div className="flex-1 overflow-auto px-4 pt-3 pb-4">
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
          <div className="flex w-max items-start gap-2.5">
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
        "rounded-full px-2.5 py-[3px] text-[12.5px] " +
        (on ? "bg-acc-bg font-bold text-acc-ink" : "bg-chip text-muted hover:text-ink")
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
        "flex min-h-[420px] w-[264px] flex-col gap-1.5 rounded-[14px] p-2 " +
        (isOver ? "bg-acc-bg outline-2 outline-acc" : "bg-panel")
      }
    >
      <div className="flex items-center gap-2 px-1.5 pt-1 pb-1.5 text-[13px]">
        <StatusRing status={column.key} />
        <span className="font-bold">{column.name}</span>
        <span className="text-muted">{ids.length}</span>
        <span className="ml-auto flex items-baseline gap-2.5">
          {onClear && ids.length > 0 && (
            <button
              type="button"
              onClick={onClear}
              title="Move every task in Done to the Archive"
              className="text-[12.5px] text-muted hover:text-ink"
            >
              Clear
            </button>
          )}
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
              status={column.key}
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
  status,
  onOpen,
  onToggleDone,
}: {
  task: BoardTask;
  people: Owner[];
  todayYmd: string;
  selected: boolean;
  done: boolean;
  status: string;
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
        className="group absolute top-[11px] left-[10px] z-[1] grid h-[16px] w-[16px] place-items-center rounded-full"
      >
        <StatusRing status={status} className="group-hover:bg-acc-bg" />
      </button>
      <button
        type="button"
        {...attributes}
        {...listeners}
        onClick={onOpen}
        className={
          "block w-full cursor-grab rounded-[10px] bg-white py-2 pr-2.5 pl-[32px] text-left shadow-[0_1px_1px_rgba(0,0,0,0.02)] " +
          (selected ? "border border-acc shadow-[0_0_0_1px_var(--color-acc)] " : "border border-line hover:border-line-2 ") +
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
          "block text-[13.5px] leading-snug " + (done ? "text-muted line-through decoration-[#c3c9d3]" : "text-ink")
        }
      >
        {task.title}
      </span>
      <span className="mt-1.5 flex flex-wrap items-center gap-[5px] empty:hidden">
        {owners.map((o) => (
          <span
            key={o.id}
            title={firstName(o)}
            className="inline-flex h-[18px] w-[18px] items-center justify-center rounded-full bg-acc-bg text-[10.5px] font-bold text-acc-ink"
          >
            {initials(o)}
          </span>
        ))}
        {task.dueDate && !done && <DuePill due={task.dueDate} todayYmd={todayYmd} />}
        {task.priority && (
          <span className="rounded-full bg-chip px-2 text-[12px] text-muted">{task.priority}</span>
        )}
        {task.tags.length > 0 && (
          task.tags.map((t) => (
            <span key={t} className="rounded-full bg-chip px-2 text-[12px] text-muted">
              {t}
            </span>
          ))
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
    <div className="w-[246px] rotate-1 cursor-grabbing rounded-[10px] border border-acc bg-white px-2.5 py-2 shadow-lg">
      {body}
    </div>
  );
}
