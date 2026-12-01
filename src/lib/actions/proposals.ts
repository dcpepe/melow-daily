"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { db } from "../db";
import { requireUser } from "../session";
import { ymdToDate, dateToYmd } from "../dates";
import { ymdInZone } from "../day-layout";
import { syncGranola } from "../granola-sync";
import { resolveOwnerId } from "../proposals";

// Accept turns a proposal into a board task; Deny records why, and the last
// denials are shown to Claude next time so it learns what not to propose.

const GAP = 1024;

async function ownProposal(id: string, userId: string) {
  const p = await db.proposal.findUnique({ where: { id }, include: { note: true } });
  if (!p || p.userId !== userId) throw new Error("Proposal not found");
  if (p.status !== "PROPOSED") throw new Error("Already decided");
  return p;
}

export async function acceptProposal(
  id: string,
  edits: { title?: string; dueDate?: string | null; ownerIds?: string[] } = {},
) {
  const user = await requireUser();
  const p = await ownProposal(id, user.id);
  const title = (edits.title ?? p.title).trim().slice(0, 300);
  if (!title) throw new Error("A task needs a title");
  const due = edits.dueDate !== undefined ? edits.dueDate : dateToYmd(p.dueDate);
  const users = await db.user.findMany({ select: { id: true, name: true, email: true } });
  const ownerIds = edits.ownerIds?.length
    ? edits.ownerIds.filter((oid) => users.some((u) => u.id === oid)).slice(0, 10)
    : [resolveOwnerId(p.ownerHint, p.note.userId, users)];

  const today = ymdInZone(new Date(), user.timezone);
  const column = await db.boardColumn.findUniqueOrThrow({ where: { key: due && due <= today ? "doing" : "todo" } });
  const top = await db.task.findFirst({
    where: { columnId: column.id, archivedAt: null },
    orderBy: { sortOrder: "asc" },
    select: { sortOrder: true },
  });
  const description = [
    `Proposed from the call "${p.note.title}".`,
    `Why: ${p.reason}`,
    p.recipient ? `For: ${p.recipient}` : null,
  ]
    .filter(Boolean)
    .join("\n\n");

  const task = await db.$transaction(async (tx) => {
    const t = await tx.task.create({
      data: {
        title,
        description,
        columnId: column.id,
        sortOrder: top ? top.sortOrder - GAP : GAP,
        dueDate: ymdToDate(due),
        tags: p.tag ? [p.tag] : [],
        company: p.company,
        source: "PROPOSAL",
        sourceUrl: p.note.webUrl,
        owners: { connect: ownerIds.map((oid) => ({ id: oid })) },
        createdById: user.id,
      },
    });
    await tx.taskActivity.create({
      data: { taskId: t.id, userId: user.id, action: "Created", detail: `from a proposal, in ${column.name}` },
    });
    const claimed = await tx.proposal.updateMany({
      where: { id, status: "PROPOSED" },
      data: { status: "ACCEPTED", taskId: t.id, decidedAt: new Date(), title },
    });
    if (claimed.count !== 1) throw new Error("Already decided"); // a double click lost the race
    return t;
  });

  revalidatePath("/today");
  revalidatePath("/board");
  return { taskId: task.id };
}

export async function denyProposal(id: string, reason: string) {
  const user = await requireUser();
  await ownProposal(id, user.id);
  await db.proposal.updateMany({
    where: { id, status: "PROPOSED" },
    data: { status: "DENIED", denyReason: reason.trim().slice(0, 200) || null, decidedAt: new Date() },
  });
  revalidatePath("/today");
}

/** "Dismiss all" on a call: denies every open proposal from it at once. */
export async function dismissProposals(ids: string[]) {
  const user = await requireUser();
  await db.proposal.updateMany({
    where: { id: { in: ids.slice(0, 50) }, userId: user.id, status: "PROPOSED" },
    // A bulk dismiss says little about each item, so it is not fed back to Claude as a preference.
    data: { status: "DENIED", denyReason: "Dismissed with the call", decidedAt: new Date() },
  });
  revalidatePath("/today");
}

/** Undo a deny or a dismiss (only while still denied). */
export async function restoreProposals(ids: string[]) {
  const user = await requireUser();
  await db.proposal.updateMany({
    where: { id: { in: ids.slice(0, 50) }, userId: user.id, status: "DENIED" },
    data: { status: "PROPOSED", denyReason: null, decidedAt: null },
  });
  revalidatePath("/today");
}

export async function restoreProposal(id: string) {
  return restoreProposals([id]);
}

/** Undo an accept: the new task goes to the archive and the proposal is back for review. */
export async function undoAccept(id: string) {
  const user = await requireUser();
  const p = await db.proposal.findUnique({ where: { id } });
  if (!p || p.userId !== user.id || p.status !== "ACCEPTED") return;
  await db.$transaction(async (tx) => {
    if (p.taskId) {
      await tx.task.update({ where: { id: p.taskId }, data: { archivedAt: new Date() } });
      await tx.taskActivity.create({ data: { taskId: p.taskId, userId: user.id, action: "Archived", detail: "accept undone" } });
    }
    await tx.proposal.update({ where: { id }, data: { status: "PROPOSED", taskId: null, decidedAt: null } });
  });
  revalidatePath("/today");
  revalidatePath("/board");
}

/** "Check Granola": pull now; reading notes continues after the response. */
export async function refreshProposals() {
  const user = await requireUser();
  after(() => syncGranola(user.id, { force: true }));
  revalidatePath("/today");
}

/** Forget the Granola sign-in. Proposals already made stay. */
export async function disconnectGranola() {
  const user = await requireUser();
  await db.granolaConnection.deleteMany({ where: { userId: user.id } });
  revalidatePath("/today");
  revalidatePath("/connections");
}
