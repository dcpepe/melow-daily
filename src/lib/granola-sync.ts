import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { getNote, GranolaError, listNotesUpdatedSince, toNoteRow } from "./granola";
import { extractProposals, type NoteInput } from "./proposal-extract";
import { ymdInZone } from "./day-layout";
import { ymdToDate } from "./dates";

// Pulls new Granola notes and turns each into proposals, once. Runs in the
// background after Today renders (next/server `after`) and on Refresh.

const STALE_MS = 5 * 60 * 1000;
const FIRST_RUN_DAYS = 3;
const NOTES_PER_RUN = 2; // each extraction is one Claude call; keeps a run well under a minute
const MAX_ATTEMPTS = 3;
const CLAIM_MS = 3 * 60 * 1000; // longer than any run (maxDuration 60s)

export function granolaConfigured() {
  return Boolean(process.env.GRANOLA_API_KEY && process.env.ANTHROPIC_API_KEY);
}

let running: Promise<unknown> | null = null;

export async function syncGranola(opts: { force?: boolean } = {}) {
  if (!granolaConfigured()) return { status: "not_configured" as const };
  if (running) return { status: "busy" as const }; // one run per server instance at a time
  running = run(opts).finally(() => {
    running = null;
  });
  return running;
}

async function run(opts: { force?: boolean }) {
  const state = await db.syncState.findUnique({ where: { id: "granola" } });
  if (!opts.force && state && Date.now() - state.at.getTime() < STALE_MS) {
    return extractPending(); // fetch is fresh, but there may still be notes to read
  }
  const startedAt = new Date();
  const since = state ? new Date(state.at.getTime() - 10 * 60 * 1000) : new Date(Date.now() - FIRST_RUN_DAYS * 86_400_000);

  try {
    const users = await db.user.findMany({ select: { id: true, email: true } });
    const byEmail = new Map(users.map((u) => [u.email.toLowerCase(), u.id]));
    const listed = await listNotesUpdatedSince(since);
    for (const summary of listed) {
      const userId = byEmail.get(summary.owner.email.toLowerCase());
      if (!userId || summary.deleted_at) continue; // only notes owned by a Melow Daily user
      const existing = await db.granolaNote.findUnique({ where: { id: summary.id }, select: { noteUpdatedAt: true } });
      if (existing && existing.noteUpdatedAt.getTime() >= new Date(summary.updated_at).getTime()) continue;
      const row = toNoteRow(await getNote(summary.id));
      await db.granolaNote.upsert({
        where: { id: summary.id },
        // a note already read keeps processedAt, so it is never proposed twice
        update: { ...row, attendees: row.attendees as Prisma.InputJsonValue },
        create: { id: summary.id, userId, ...row, attendees: row.attendees as Prisma.InputJsonValue },
      });
    }
    await db.syncState.upsert({ where: { id: "granola" }, update: { at: startedAt }, create: { id: "granola", at: startedAt } });
  } catch (e) {
    console.error("[granola] fetch failed:", e instanceof GranolaError ? `${e.status} ${e.message}` : e);
    return { status: "error" as const };
  }
  return extractPending();
}

async function extractPending() {
  const pending = await db.granolaNote.findMany({
    where: { processedAt: null, extractAttempts: { lt: MAX_ATTEMPTS } },
    orderBy: { noteCreatedAt: "asc" },
    take: NOTES_PER_RUN,
    include: { user: true },
  });
  let created = 0;
  for (const note of pending) {
    // Claim the note so two server instances never read it at the same time.
    const claim = await db.granolaNote.updateMany({
      where: {
        id: note.id,
        processedAt: null,
        OR: [{ claimedAt: null }, { claimedAt: { lt: new Date(Date.now() - CLAIM_MS) } }],
      },
      data: { claimedAt: new Date(), extractAttempts: { increment: 1 } },
    });
    if (claim.count !== 1) continue;
    const tz = note.user.timezone;
    const [teammates, denials] = await Promise.all([
      db.user.findMany({ where: { id: { not: note.userId } }, select: { name: true, email: true } }),
      db.proposal.findMany({
        where: { userId: note.userId, status: "DENIED" },
        orderBy: { decidedAt: "desc" },
        take: 15,
        select: { title: true, denyReason: true },
      }),
    ]);
    const input: NoteInput = {
      title: note.title,
      date: ymdInZone(note.scheduledStart ?? note.noteCreatedAt, tz),
      attendees: note.attendees as NoteInput["attendees"],
      summaryMarkdown: note.summaryMarkdown,
      privateNotes: note.privateNotes,
    };
    try {
      const result = await extractProposals(input, {
        ownerName: note.user.name || note.user.email.split("@")[0],
        teammates: teammates.map((t) => t.name?.split(/\s+/)[0] || t.email.split("@")[0]),
        today: ymdInZone(new Date(), tz),
        recentDenials: denials.map((d) => ({ title: d.title, reason: d.denyReason || "no reason given" })),
      });
      if (result.status === "unparsed") throw new Error("Claude returned no parseable proposals");
      const tasks = result.status === "ok" ? result.tasks : [];
      await db.$transaction([
        db.proposal.createMany({
          data: tasks.map((t) => ({
            userId: note.userId,
            noteId: note.id,
            title: t.title,
            reason: t.reason,
            recipient: t.recipient,
            company: t.company,
            dueDate: ymdToDate(t.due_date),
            ownerHint: t.owner,
            tag: t.tag,
            action: t.action.toUpperCase() as "EMAIL" | "MEETING" | "ATTIO" | "NONE",
            confidence: t.confidence,
          })),
        }),
        db.granolaNote.update({
          where: { id: note.id },
          data: {
            processedAt: new Date(),
            claimedAt: null,
            lastError: result.status === "refused" ? "Claude declined this note" : null,
          },
        }),
      ]);
      created += tasks.length;
    } catch (e) {
      const message =
        e instanceof Anthropic.APIError ? `Claude API ${e.status}: ${e.message}` : e instanceof Error ? e.message : "failed";
      console.error(`[granola] extraction failed for ${note.id}:`, message);
      await db.granolaNote.update({
        where: { id: note.id },
        data: { claimedAt: null, lastError: message.slice(0, 500) }, // the claim already counted this attempt
      });
    }
  }
  return { status: "ok" as const, proposalsCreated: created };
}
