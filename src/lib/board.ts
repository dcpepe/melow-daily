import "server-only";
import { db } from "./db";
import { dateToYmd } from "./dates";

// Plain, serializable shapes handed from server components to the board UI.

export type Owner = { id: string; email: string; name: string | null };

export type BoardTask = {
  id: string;
  title: string;
  columnId: string;
  sortOrder: number;
  priority: "P0" | "P1" | "P2" | null;
  dueDate: string | null;
  tags: string[];
  company: string | null;
  ownerIds: string[];
  source: string;
  checklistDone: number;
  checklistTotal: number;
  hasDescription: boolean;
  updatedAt: string;
};

export type BoardColumnData = { id: string; key: string; name: string; isDone: boolean };

export type BoardData = {
  columns: BoardColumnData[];
  tasks: BoardTask[];
  people: Owner[];
};

export async function getBoard(): Promise<BoardData> {
  const [columns, tasks, people] = await Promise.all([
    db.boardColumn.findMany({ orderBy: { sortOrder: "asc" } }),
    db.task.findMany({
      where: { archivedAt: null },
      orderBy: { sortOrder: "asc" },
      include: { owners: { select: { id: true } }, checklist: { select: { done: true } } },
    }),
    db.user.findMany({ orderBy: { email: "asc" }, select: { id: true, email: true, name: true } }),
  ]);
  return {
    columns: columns.map((c) => ({ id: c.id, key: c.key, name: c.name, isDone: c.isDone })),
    people,
    tasks: tasks.map((t) => ({
      id: t.id,
      title: t.title,
      columnId: t.columnId,
      sortOrder: t.sortOrder,
      priority: t.priority,
      dueDate: dateToYmd(t.dueDate),
      tags: t.tags,
      company: t.company,
      ownerIds: t.owners.map((o) => o.id),
      source: t.source,
      checklistDone: t.checklist.filter((c) => c.done).length,
      checklistTotal: t.checklist.length,
      hasDescription: t.description.trim().length > 0,
      updatedAt: t.updatedAt.toISOString(),
    })),
  };
}

export type TaskDetail = {
  id: string;
  title: string;
  description: string;
  columnId: string;
  priority: "P0" | "P1" | "P2" | null;
  dueDate: string | null;
  startDate: string | null;
  tags: string[];
  company: string | null;
  links: string[];
  ownerIds: string[];
  source: string;
  sourceUrl: string | null;
  createdAt: string;
  archivedAt: string | null;
  checklist: { id: string; text: string; done: boolean }[];
  comments: { id: string; body: string; author: string; createdAt: string }[];
  activity: { id: string; action: string; detail: string | null; who: string | null; createdAt: string }[];
};

function displayName(u: { name: string | null; email: string } | null) {
  if (!u) return null;
  return u.name?.split(/\s+/)[0] || u.email.split("@")[0];
}

export async function getTaskDetail(id: string): Promise<TaskDetail | null> {
  const t = await db.task.findUnique({
    where: { id },
    include: {
      owners: { select: { id: true } },
      checklist: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
      comments: { orderBy: { createdAt: "asc" }, include: { author: true } },
      activity: { orderBy: { createdAt: "desc" }, take: 50, include: { user: true } },
    },
  });
  if (!t) return null;
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    columnId: t.columnId,
    priority: t.priority,
    dueDate: dateToYmd(t.dueDate),
    startDate: dateToYmd(t.startDate),
    tags: t.tags,
    company: t.company,
    links: t.links,
    ownerIds: t.owners.map((o) => o.id),
    source: t.source,
    sourceUrl: t.sourceUrl,
    createdAt: t.createdAt.toISOString(),
    archivedAt: t.archivedAt?.toISOString() ?? null,
    checklist: t.checklist.map((c) => ({ id: c.id, text: c.text, done: c.done })),
    comments: t.comments.map((c) => ({
      id: c.id,
      body: c.body,
      author: displayName(c.author) || "Someone",
      createdAt: c.createdAt.toISOString(),
    })),
    activity: t.activity.map((a) => ({
      id: a.id,
      action: a.action,
      detail: a.detail,
      who: displayName(a.user),
      createdAt: a.createdAt.toISOString(),
    })),
  };
}

export type ArchivedTask = {
  id: string;
  title: string;
  columnName: string;
  wasDone: boolean;
  archivedAt: string;
  ownerIds: string[];
  tags: string[];
  company: string | null;
};

/** Archived tasks, most recently archived first. */
export async function getArchive(): Promise<ArchivedTask[]> {
  const tasks = await db.task.findMany({
    where: { archivedAt: { not: null } },
    orderBy: { archivedAt: "desc" },
    take: 500,
    include: { column: true, owners: { select: { id: true } } },
  });
  return tasks.map((t) => ({
    id: t.id,
    title: t.title,
    columnName: t.column.name,
    wasDone: t.column.isDone,
    archivedAt: t.archivedAt!.toISOString(),
    ownerIds: t.owners.map((o) => o.id),
    tags: t.tags,
    company: t.company,
  }));
}
