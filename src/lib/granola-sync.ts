import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { GranolaReconnectNeeded } from "./granola-auth";
import { withGranola } from "./granola-mcp";
import { extractProposals, type NoteInput } from "./proposal-extract";
import { ymdInZone } from "./day-layout";
import { ymdToDate } from "./dates";

// For one user: pull their recent Granola notes over MCP and have Claude
// propose tasks from each new one, once. Runs in the background after Today
// renders (next/server `after`) and when they press "Check Granola".

const STALE_MS = 5 * 60 * 1000;
const LOOKBACK_DAYS = 3; // a call is proposed from within 3 days of happening
const NOTES_PER_RUN = 2; // each is one Claude call; keeps a run well under a minute
const MAX_ATTEMPTS = 3;
const CLAIM_MS = 3 * 60 * 1000; // longer than any run (maxDuration 60s)

export const claudeConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY);

const running = new Set<string>();

export async function syncGranola(userId: string, opts: { force?: boolean } = {}) {
  if (!claudeConfigured() || running.has(userId)) return;
  running.add(userId);
  try {
    const conn = await db.granolaConnection.findUnique({ where: { userId } });
    if (!conn || conn.status !== "active") return;
    if (opts.force || !conn.lastSyncedAt || Date.now() - conn.lastSyncedAt.getTime() > STALE_MS) {
      await fetchNotes(userId);
    }
    await extractPending(userId);
  } finally {
    running.delete(userId);
  }
}

async function fetchNotes(userId: string) {
  const startedAt = new Date();
  try {
    await withGranola(userId, async (g) => {
      const listed = await g.recentMeetings(new Date(Date.now() - LOOKBACK_DAYS * 86_400_000));
      const known = new Set(
        (
          await db.granolaNote.findMany({
            where: { userId, granolaId: { in: listed.map((m) => m.id) } },
            select: { granolaId: true },
          })
        ).map((n) => n.granolaId),
      );
      // Notes without headers have no summary yet; they are picked up on a later run.
      const fresh = listed.filter((m) => m.hasNotes && !known.has(m.id)).slice(0, 10);
      for (const m of await g.meetings(fresh.map((f) => f.id))) {
        if (!m.hasSummary) continue;
        await db.granolaNote.upsert({
          where: { userId_granolaId: { userId, granolaId: m.id } },
          update: {},
          create: {
            userId,
            granolaId: m.id,
            title: m.title,
            webUrl: m.url,
            meetingAt: new Date(m.meetingAt),
            noteUpdatedAt: new Date(m.updatedAt),
            attendees: m.attendees as Prisma.InputJsonValue,
            content: m.content,
          },
        });
      }
    });
    await db.granolaConnection.update({ where: { userId }, data: { lastSyncedAt: startedAt, lastSyncError: null } });
  } catch (e) {
    if (e instanceof GranolaReconnectNeeded) {
      await db.granolaConnection.update({ where: { userId }, data: { status: "needs_reconnect" } });
      return;
    }
    const message = e instanceof Error ? e.message : String(e);
    console.error("[granola] fetch failed:", message);
    await db.granolaConnection.update({ where: { userId }, data: { lastSyncError: message.slice(0, 500) } });
  }
}

async function extractPending(userId: string) {
  const pending = await db.granolaNote.findMany({
    where: { userId, processedAt: null, extractAttempts: { lt: MAX_ATTEMPTS } },
    orderBy: { meetingAt: "asc" },
    take: NOTES_PER_RUN,
    include: { user: true },
  });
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
    const [teammates, denials, openTasks, pendingProposals] = await Promise.all([
      db.user.findMany({ where: { id: { not: userId } }, select: { name: true, email: true } }),
      db.proposal.findMany({
        where: { userId, status: "DENIED", NOT: { denyReason: "Dismissed with the call" } },
        orderBy: { decidedAt: "desc" },
        take: 15,
        select: { title: true, denyReason: true },
      }),
      db.task.findMany({
        where: { archivedAt: null, column: { isDone: false }, OR: [{ owners: { some: { id: userId } } }, { owners: { none: {} } }] },
        orderBy: { updatedAt: "desc" },
        take: 60,
        select: { title: true },
      }),
      db.proposal.findMany({ where: { userId, status: "PROPOSED" }, orderBy: { createdAt: "desc" }, take: 30, select: { title: true } }),
    ]);
    const input: NoteInput = {
      title: note.title,
      date: ymdInZone(note.meetingAt, tz),
      attendees: note.attendees as NoteInput["attendees"],
      content: note.content,
    };
    try {
      const result = await extractProposals(input, {
        userName: note.user.name || note.user.email.split("@")[0],
        teammates: teammates.map((t) => t.name?.split(/\s+/)[0] || t.email.split("@")[0]),
        today: ymdInZone(new Date(), tz),
        recentDenials: denials.map((d) => ({ title: d.title, reason: d.denyReason || "no reason given" })),
        openTasks: [...pendingProposals, ...openTasks].map((t) => t.title),
      });
      if (result.status === "unparsed") throw new Error("Claude returned no parseable proposals");
      const tasks = result.status === "ok" ? result.tasks : [];
      await db.$transaction([
        db.proposal.createMany({
          data: tasks.map((t) => ({
            userId,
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
    } catch (e) {
      const message =
        e instanceof Anthropic.APIError ? `Claude API ${e.status}: ${e.message}` : e instanceof Error ? e.message : "failed";
      console.error(`[granola] extraction failed for ${note.granolaId}:`, message);
      await db.granolaNote.update({
        where: { id: note.id },
        data: { claimedAt: null, lastError: message.slice(0, 500) }, // the claim already counted this attempt
      });
    }
  }
}
