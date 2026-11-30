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
import { moveTask } from "@/lib/actions/tasks";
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
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const visible = (id: string) => {
    const t = byId.get(id);
    if (!t) return false;
    if (owner === "all") return true;
    if (owner === "none") return t.ownerIds.length === 0;
    return t.ownerIds.includes(owner);
  };

  const findContainer = (id: string) =>
    id in items ? id : Object.keys(items).find((k) => items[k].includes(id));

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

  const active = activeId ? byId.get(activeId) : null;

  return (
    <div className="flex flex-col gap-3.5 px-8 pt-7 max-[600px]:px-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold tracking-[-0.01em]">Board</h1>
          <p className="mt-1 text-muted">Drag cards between columns. Click a card to open it.</p>
        </div>
        <div role="group" aria-label="Filter by owner" className="flex flex-wrap gap-1.5">
          <FilterChip on={owner === "all"} onClick={() => setOwner("all")}>All</FilterChip>
          {people.map((p) => (
            <FilterChip key={p.id} on={owner === p.id} onClick={() => setOwner(p.id)}>
              {p.id === meId ? "Me" : firstName(p)}
            </FilterChip>
          ))}
          <FilterChip on={owner === "none"} onClick={() => setOwner("none")}>Unassigned</FilterChip>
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
}: {
  column: BoardColumnData;
  ids: string[];
  byId: Map<string, BoardTask>;
  people: Owner[];
  todayYmd: string;
  openId: string | null;
  onOpen: (id: string) => void;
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
      <div className="flex justify-between px-1 pt-0.5 pb-1">
        <span className="font-bold">{column.name}</span>
        <span className="text-muted">{ids.length}</span>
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
              dim={column.isDone}
              onOpen={() => onOpen(id)}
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
  dim,
  onOpen,
}: {
  task: BoardTask;
  people: Owner[];
  todayYmd: string;
  selected: boolean;
  dim: boolean;
  onOpen: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.35 : undefined }}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        onClick={onOpen}
        className={
          "block w-full cursor-grab rounded-lg bg-white px-[11px] py-2.5 text-left shadow-[0_1px_1px_rgba(0,0,0,0.04)] " +
          (selected ? "border-2 border-gold " : "border border-line hover:border-line-2 ") +
          (dim ? "opacity-60" : "")
        }
      >
        <CardBody task={task} people={people} todayYmd={todayYmd} />
      </button>
    </div>
  );
}

function CardBody({
  task,
  people,
  todayYmd,
  lifted,
}: {
  task: BoardTask;
  people: Owner[];
  todayYmd: string;
  lifted?: boolean;
}) {
  const owners = task.ownerIds.map((id) => people.find((p) => p.id === id)).filter(Boolean) as Owner[];
  const body = (
    <>
      <span className="block text-[14px] font-bold text-ink">{task.title}</span>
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
        {task.dueDate && <DuePill due={task.dueDate} todayYmd={todayYmd} />}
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
