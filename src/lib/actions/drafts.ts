"use server";

import { db } from "../db";
import { requireUser } from "../session";
import { ymdInZone } from "../day-layout";
import { externalPeople } from "../do-it";
import { writeEmailDraft } from "../draft-email";

// "Do it" for tasks accepted from a call: draft the email, or prefill an invite.

export type DoIt =
  | { kind: "none" }
  | { kind: "email"; account: string; draft: { to: string[]; subject: string; body: string } | null; people: { name: string | null; email: string }[] }
  | { kind: "meeting"; account: string; title: string; guests: string[]; details: string };

type Attendee = { name: string | null; email: string };

async function source(taskId: string) {
  return db.proposal.findFirst({
    where: { taskId, status: "ACCEPTED" },
    include: { note: true, user: { select: { name: true, email: true, timezone: true } } },
  });
}

const domainOf = (email: string) => email.split("@")[1] ?? "";

export async function getDoIt(taskId: string): Promise<DoIt> {
  const user = await requireUser();
  const [p, draft] = await Promise.all([source(taskId), db.draft.findUnique({ where: { taskId } })]);
  if (!p || (p.action !== "EMAIL" && p.action !== "MEETING")) return { kind: "none" };
  const people = externalPeople((p.note.attendees as Attendee[]) ?? [], domainOf(user.email));
  if (p.action === "MEETING") {
    return {
      kind: "meeting",
      account: user.email,
      title: p.title,
      guests: people.map((a) => a.email),
      details: `${p.reason}\n\nFollow-up from: ${p.note.title}`,
    };
  }
  return {
    kind: "email",
    account: user.email,
    draft: draft ? { to: draft.to, subject: draft.subject, body: draft.body } : null,
    people,
  };
}

export async function draftEmail(taskId: string) {
  const user = await requireUser();
  const p = await source(taskId);
  if (!p || p.action !== "EMAIL") throw new Error("This task has no email to draft");
  const task = await db.task.findUniqueOrThrow({ where: { id: taskId }, select: { title: true } });
  const attendees = (p.note.attendees as Attendee[]) ?? [];
  const d = await writeEmailDraft({
    task: task.title,
    reason: p.reason,
    recipient: p.recipient,
    company: p.company,
    call: { title: p.note.title, date: ymdInZone(p.note.meetingAt, user.timezone), content: p.note.content },
    attendees,
    sender: user.name?.split(/\s+/)[0] || user.email.split("@")[0],
  });
  if (!d) throw new Error("Claude could not draft this one");
  // Nobody matched: suggest the outside attendees so the To line is not empty.
  if (!d.to.length) d.to = externalPeople(attendees, domainOf(user.email)).map((a) => a.email).slice(0, 3);
  const saved = await db.draft.upsert({ where: { taskId }, update: d, create: { taskId, ...d } });
  await db.taskActivity.create({ data: { taskId, userId: user.id, action: "Email drafted", detail: saved.subject } });
  return { to: saved.to, subject: saved.subject, body: saved.body };
}

export async function saveDraft(taskId: string, d: { to: string[]; subject: string; body: string }) {
  await requireUser();
  const clean = { to: d.to.map((e) => e.trim()).filter(Boolean).slice(0, 10), subject: d.subject.slice(0, 200), body: d.body.slice(0, 8000) };
  await db.draft.upsert({ where: { taskId }, update: clean, create: { taskId, ...clean } });
}
