"use server";

import { revalidatePath } from "next/cache";
import type { Priority } from "@prisma/client";
import { db } from "../db";
import { requireUser } from "../session";
import { getTaskDetail, type TaskDetail } from "../board";
import { ymdToDate } from "../dates";

// Every mutation checks the session, writes one activity row and refreshes
// the board. The UI updates optimistically and then re-reads the board.

const PRIORITIES = new Set(["P0", "P1", "P2"]);
const GAP = 1024;

function cleanText(s: unknown, max: number) {
  if (typeof s !== "string") throw new Error("Expected text");
  return s.trim().slice(0, max);
}

function cleanList(v: unknown, maxItems: number, maxLen: number) {
  if (!Array.isArray(v)) throw new Error("Expected a list");
  const out: string[] = [];
  for (const x of v) {
    const s = cleanText(x, maxLen);
    if (s && !out.includes(s)) out.push(s);
  }
  return out.slice(0, maxItems);
}

async function log(taskId: string, userId: string, action: string, detail?: string) {
  await db.taskActivity.create({ data: { taskId, userId, action, detail: detail ?? null } });
}

async function columnById(id: string) {
  const col = await db.boardColumn.findUnique({ where: { id } });
  if (!col) throw new Error("Unknown column");
  return col;
}

export async function loadTask(id: string): Promise<TaskDetail | null> {
  await requireUser();
  return getTaskDetail(id);
}

export async function createTask(input: {
  title: string;
  columnId?: string;
  dueDate?: string | null;
  priority?: string | null;
  tags?: string[];
  ownerIds?: string[];
  description?: string;
}) {
  const user = await requireUser();
  const title = cleanText(input.title, 300);
  if (!title) throw new Error("A task needs a title");

  const column = input.columnId
    ? await columnById(input.columnId)
    : await db.boardColumn.findUniqueOrThrow({ where: { key: "todo" } });
  const top = await db.task.findFirst({
    where: { columnId: column.id, archivedAt: null },
    orderBy: { sortOrder: "asc" },
    select: { sortOrder: true },
  });
  const ownerIds = input.ownerIds?.length ? cleanList(input.ownerIds, 10, 40) : [user.id];
  const priority = input.priority && PRIORITIES.has(input.priority) ? (input.priority as Priority) : null;

  const task = await db.task.create({
    data: {
      title,
      description: input.description ? cleanText(input.description, 20_000) : "",
      columnId: column.id,
      sortOrder: top ? top.sortOrder - GAP : GAP,
      priority,
      dueDate: ymdToDate(input.dueDate ?? null),
      tags: input.tags ? cleanList(input.tags, 20, 40) : [],
      owners: { connect: ownerIds.map((id) => ({ id })) },
      createdById: user.id,
      completedAt: column.isDone ? new Date() : null,
    },
  });
  await log(task.id, user.id, "Created", `in ${column.name}`);
  revalidatePath("/board");
  return { id: task.id };
}

/** Moves a task to `index` within a column (0 = top), between its neighbours. */
export async function moveTask(taskId: string, columnId: string, index: number) {
  const user = await requireUser();
  const [task, column] = await Promise.all([
    db.task.findUniqueOrThrow({ where: { id: taskId }, include: { column: true } }),
    columnById(columnId),
  ]);
  const siblings = await db.task.findMany({
    where: { columnId, archivedAt: null, id: { not: taskId } },
    orderBy: { sortOrder: "asc" },
    select: { sortOrder: true },
  });
  const i = Math.max(0, Math.min(index, siblings.length));
  const prev = siblings[i - 1]?.sortOrder;
  const next = siblings[i]?.sortOrder;
  const sortOrder =
    prev !== undefined && next !== undefined ? (prev + next) / 2
    : prev !== undefined ? prev + GAP
    : next !== undefined ? next - GAP
    : GAP;

  await db.task.update({
    where: { id: taskId },
    data: {
      columnId,
      sortOrder,
      completedAt: column.isDone ? (task.completedAt ?? new Date()) : null,
    },
  });
  if (task.columnId !== columnId) {
    await log(taskId, user.id, "Moved", `${task.column.name} to ${column.name}`);
  }
  revalidatePath("/board");
  revalidatePath("/today");
}

export type TaskPatch = {
  title?: string;
  description?: string;
  priority?: string | null;
  dueDate?: string | null;
  startDate?: string | null;
  tags?: string[];
  company?: string | null;
  links?: string[];
  ownerIds?: string[];
};

export async function updateTask(id: string, patch: TaskPatch) {
  const user = await requireUser();
  const data: Record<string, unknown> = {};
  const changes: string[] = [];

  if (patch.title !== undefined) {
    const title = cleanText(patch.title, 300);
    if (!title) throw new Error("A task needs a title");
    data.title = title;
    changes.push("title");
  }
  if (patch.description !== undefined) {
    data.description = cleanText(patch.description, 20_000);
    changes.push("description");
  }
  if (patch.priority !== undefined) {
    if (patch.priority !== null && !PRIORITIES.has(patch.priority)) throw new Error("Bad priority");
    data.priority = patch.priority;
    changes.push(`priority ${patch.priority ?? "cleared"}`);
  }
  if (patch.dueDate !== undefined) {
    data.dueDate = ymdToDate(patch.dueDate);
    changes.push(`due ${patch.dueDate ?? "cleared"}`);
  }
  if (patch.startDate !== undefined) {
    data.startDate = ymdToDate(patch.startDate);
    changes.push(`start ${patch.startDate ?? "cleared"}`);
  }
  if (patch.tags !== undefined) {
    data.tags = cleanList(patch.tags, 20, 40);
    changes.push("tags");
  }
  if (patch.company !== undefined) {
    data.company = patch.company === null ? null : cleanText(patch.company, 120) || null;
    changes.push("company");
  }
  if (patch.links !== undefined) {
    const links = cleanList(patch.links, 20, 2000);
    for (const l of links) {
      if (!/^https?:\/\//i.test(l)) throw new Error("Links must start with http:// or https://");
    }
    data.links = links;
    changes.push("links");
  }
  if (patch.ownerIds !== undefined) {
    const ids = cleanList(patch.ownerIds, 10, 40);
    data.owners = { set: ids.map((oid) => ({ id: oid })) };
    changes.push("owners");
  }
  if (!changes.length) return;

  await db.task.update({ where: { id }, data });
  await log(id, user.id, "Edited", changes.join(", "));
  revalidatePath("/board");
}

function revalidateAll() {
  revalidatePath("/board");
  revalidatePath("/today");
  revalidatePath("/archive");
}

/** Where a task sat before a change, so Undo can put it back exactly. */
export type TaskPlace = { columnId: string; sortOrder: number };

/** Moves a task to the top of Done. Returns where it was, for Undo. */
export async function completeTask(id: string): Promise<TaskPlace> {
  const user = await requireUser();
  const [task, done] = await Promise.all([
    db.task.findUniqueOrThrow({ where: { id }, include: { column: true } }),
    db.boardColumn.findFirstOrThrow({ where: { isDone: true }, orderBy: { sortOrder: "asc" } }),
  ]);
  const before = { columnId: task.columnId, sortOrder: task.sortOrder };
  if (task.column.isDone) return before;
  const top = await db.task.findFirst({
    where: { columnId: done.id, archivedAt: null },
    orderBy: { sortOrder: "asc" },
    select: { sortOrder: true },
  });
  await db.task.update({
    where: { id },
    data: { columnId: done.id, sortOrder: top ? top.sortOrder - GAP : GAP, completedAt: new Date() },
  });
  await log(id, user.id, "Marked done", `from ${task.column.name}`);
  revalidateAll();
  return before;
}

/**
 * Takes a task out of Done. With `place` (Undo) it goes back exactly where it
 * was; without, to the top of To do.
 */
export async function reopenTask(id: string, place?: TaskPlace) {
  const user = await requireUser();
  const task = await db.task.findUniqueOrThrow({ where: { id }, include: { column: true } });
  let target: { columnId: string; sortOrder: number };
  if (place) {
    await columnById(place.columnId);
    target = { columnId: place.columnId, sortOrder: Number(place.sortOrder) };
  } else {
    const todo = await db.boardColumn.findUniqueOrThrow({ where: { key: "todo" } });
    const top = await db.task.findFirst({
      where: { columnId: todo.id, archivedAt: null },
      orderBy: { sortOrder: "asc" },
      select: { sortOrder: true },
    });
    target = { columnId: todo.id, sortOrder: top ? top.sortOrder - GAP : GAP };
  }
  const column = await columnById(target.columnId);
  await db.task.update({
    where: { id },
    data: { ...target, completedAt: column.isDone ? (task.completedAt ?? new Date()) : null },
  });
  await log(id, user.id, place ? "Done undone" : "Reopened", `to ${column.name}`);
  revalidateAll();
}

export async function archiveTask(id: string) {
  const user = await requireUser();
  await db.task.update({ where: { id }, data: { archivedAt: new Date() } });
  await log(id, user.id, "Archived");
  revalidateAll();
}

/** Brings archived tasks back to the column they were in. */
export async function restoreTasks(ids: string[]) {
  const user = await requireUser();
  const list = cleanList(ids, 500, 40);
  const res = await db.task.updateMany({ where: { id: { in: list }, archivedAt: { not: null } }, data: { archivedAt: null } });
  if (res.count) {
    await db.taskActivity.createMany({
      data: list.map((taskId) => ({ taskId, userId: user.id, action: "Restored from the archive", detail: null })),
    });
  }
  revalidateAll();
  return res.count;
}

/** "Clear" on the Done column: archives every task in Done. Returns their ids, for Undo. */
export async function clearDone() {
  const user = await requireUser();
  const tasks = await db.task.findMany({
    where: { archivedAt: null, column: { isDone: true } },
    select: { id: true },
  });
  const ids = tasks.map((t) => t.id);
  if (!ids.length) return ids;
  await db.task.updateMany({ where: { id: { in: ids } }, data: { archivedAt: new Date() } });
  await db.taskActivity.createMany({
    data: ids.map((taskId) => ({ taskId, userId: user.id, action: "Archived", detail: "cleared from Done" })),
  });
  revalidateAll();
  return ids;
}

export async function addChecklistItem(taskId: string, text: string) {
  const user = await requireUser();
  const t = cleanText(text, 300);
  if (!t) return;
  const count = await db.checklistItem.count({ where: { taskId } });
  await db.checklistItem.create({ data: { taskId, text: t, sortOrder: count } });
  await log(taskId, user.id, "Checklist item added", t);
  revalidatePath("/board");
}

export async function toggleChecklistItem(id: string) {
  const user = await requireUser();
  const item = await db.checklistItem.findUniqueOrThrow({ where: { id } });
  await db.checklistItem.update({ where: { id }, data: { done: !item.done } });
  await log(item.taskId, user.id, item.done ? "Checklist item reopened" : "Checklist item done", item.text);
  revalidatePath("/board");
}

export async function deleteChecklistItem(id: string) {
  const user = await requireUser();
  const item = await db.checklistItem.delete({ where: { id } });
  await log(item.taskId, user.id, "Checklist item removed", item.text);
  revalidatePath("/board");
}

export async function addComment(taskId: string, body: string) {
  const user = await requireUser();
  const b = cleanText(body, 5000);
  if (!b) return;
  await db.taskComment.create({ data: { taskId, authorId: user.id, body: b } });
  await log(taskId, user.id, "Commented");
}
