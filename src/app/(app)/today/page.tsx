import { after } from "next/server";
import { db } from "@/lib/db";
import { requireUserOrRedirect } from "@/lib/session";
import { syncCalendar, type SyncResult } from "@/lib/calendar-sync";
import { minutesInZone, ymdInZone, hhmm } from "@/lib/day-layout";
import { addDays, dateToYmd, parseYmd, ymd } from "@/lib/dates";
import { claudeConfigured, syncGranola } from "@/lib/granola-sync";
import { MIN_CONFIDENCE } from "@/lib/proposal-extract";
import { resolveOwnerId } from "@/lib/proposals";
import { AutoRefresh } from "@/components/calendar-controls";
import { TodayView, type Call, type DayTask } from "@/components/today-view";

export const dynamic = "force-dynamic";
// Granola notes are read by Claude in the background after the page is sent.
export const maxDuration = 60;

const REVIEW_DAYS = 3; // suggestions from older calls drop out of the review list

/** Sync, but never hold the page for more than 8 seconds. */
async function syncWithTimeout(userId: string): Promise<SyncResult | { status: "slow" }> {
  return Promise.race([
    syncCalendar(userId),
    new Promise<{ status: "slow" }>((r) => setTimeout(() => r({ status: "slow" }), 8000)),
  ]);
}

export default async function TodayPage() {
  const user = await requireUserOrRedirect();
  const tz = user.timezone;
  const sync = await syncWithTimeout(user.id);

  const now = new Date();
  const todayYmd = ymdInZone(now, tz);
  const weekEndYmd = ymd(addDays(parseYmd(todayYmd), 7));
  const mine = { OR: [{ owners: { some: { id: user.id } } }, { owners: { none: {} } }] };

  const [conn, rawEvents, openTasks, proposals, team, granola, columns] = await Promise.all([
    db.connection.findUnique({ where: { userId_provider: { userId: user.id, provider: "google" } } }),
    db.calendarEvent.findMany({
      where: {
        userId: user.id,
        startsAt: { lt: new Date(now.getTime() + 36 * 3_600_000) },
        endsAt: { gt: new Date(now.getTime() - 36 * 3_600_000) },
      },
      orderBy: { startsAt: "asc" },
    }),
    db.task.findMany({
      where: { archivedAt: null, column: { isDone: false }, ...mine },
      orderBy: { sortOrder: "asc" },
      select: { id: true, title: true, dueDate: true, columnId: true, column: { select: { key: true, name: true } } },
    }),
    db.proposal.findMany({
      where: {
        userId: user.id,
        status: "PROPOSED",
        confidence: { gte: MIN_CONFIDENCE },
        note: { meetingAt: { gte: new Date(now.getTime() - REVIEW_DAYS * 86_400_000) } },
      },
      orderBy: [{ note: { meetingAt: "desc" } }, { confidence: "desc" }],
      include: { note: { select: { id: true, title: true, webUrl: true, userId: true, meetingAt: true } } },
      take: 60,
    }),
    db.user.findMany({ select: { id: true, name: true, email: true }, orderBy: { createdAt: "asc" } }),
    db.granolaConnection.findUnique({ where: { userId: user.id }, select: { status: true } }),
    db.boardColumn.findMany({ orderBy: { sortOrder: "asc" } }),
  ]);
  if (granola?.status === "active") after(() => syncGranola(user.id));
  const accepted = await db.proposal.findMany({
    where: { status: "ACCEPTED", taskId: { in: openTasks.map((t) => t.id) }, action: { in: ["EMAIL", "MEETING"] } },
    select: { taskId: true, action: true },
  });
  const doItByTask = new Map(accepted.map((a) => [a.taskId!, a.action as "EMAIL" | "MEETING"]));

  const toDay = (t: (typeof openTasks)[number]): DayTask => ({
    id: t.id,
    title: t.title,
    dueDate: dateToYmd(t.dueDate),
    columnId: t.columnId,
    columnKey: t.column.key,
    columnName: t.column.name,
    doIt: doItByTask.get(t.id) ?? null,
  });
  const today = openTasks
    .filter((t) => t.column.key === "doing" || dateToYmd(t.dueDate) === todayYmd)
    .sort((a, b) => Number(b.column.key === "doing") - Number(a.column.key === "doing"))
    .map(toDay);
  const todayIds = new Set(today.map((t) => t.id));
  const overdue = openTasks
    .filter((t) => !todayIds.has(t.id) && t.dueDate && dateToYmd(t.dueDate)! < todayYmd)
    .sort((a, b) => a.dueDate!.getTime() - b.dueDate!.getTime())
    .map(toDay);
  const comingUp = openTasks
    .filter((t) => {
      const d = dateToYmd(t.dueDate);
      return !todayIds.has(t.id) && d !== null && d > todayYmd && d <= weekEndYmd;
    })
    .sort((a, b) => a.dueDate!.getTime() - b.dueDate!.getTime())
    .map(toDay);

  // Calendar
  const allDay = rawEvents
    .filter((e) => e.allDay && e.startsAt.toISOString().slice(0, 10) <= todayYmd && todayYmd < e.endsAt.toISOString().slice(0, 10))
    .map((e) => e.title);
  const timed = rawEvents.filter((e) => !e.allDay && ymdInZone(e.startsAt, tz) === todayYmd);
  const nowMin = minutesInZone(now, tz);
  const current = timed.find((e) => !e.declined && e.startsAt <= now && e.endsAt > now);
  const next = timed.find((e) => !e.declined && e.startsAt > now);

  // Suggestions, grouped by the call they came from
  const calls = new Map<string, Call>();
  for (const p of proposals) {
    const at = p.note.meetingAt;
    const when =
      ymdInZone(at, tz) === todayYmd
        ? hhmm(minutesInZone(at, tz))
        : new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short" }).format(at);
    let c = calls.get(p.noteId);
    if (!c) {
      c = { noteId: p.noteId, title: p.note.title, when, webUrl: p.note.webUrl, suggestions: [] };
      calls.set(p.noteId, c);
    }
    c.suggestions.push({
      id: p.id,
      title: p.title,
      reason: p.reason,
      recipient: p.recipient,
      company: p.company,
      dueDate: dateToYmd(p.dueDate),
      ownerId: resolveOwnerId(p.ownerHint, p.note.userId, team),
      action: p.action,
    });
  }

  const tzLabel = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" })
    .formatToParts(now)
    .find((x) => x.type === "timeZoneName")?.value;
  const syncedAt = conn?.lastSyncedAt
    ? new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(conn.lastSyncedAt) +
      (tzLabel ? ` ${tzLabel}` : "")
    : null;
  const calendarState = !conn
    ? "none"
    : sync.status === "needs_reconnect" || conn.status === "needs_reconnect"
      ? "reconnect"
      : sync.status === "error" || conn.lastSyncError
        ? "error"
        : "ok";

  return (
    <>
      <AutoRefresh minutes={5} />
      <TodayView
        todayYmd={todayYmd}
        dateLabel={new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short" }).format(now)}
        nowMin={nowMin}
        next={
          next
            ? {
                title: next.title,
                inMin: Math.max(1, Math.round((next.startsAt.getTime() - now.getTime()) / 60_000)),
                at: hhmm(minutesInZone(next.startsAt, tz)),
              }
            : null
        }
        current={current?.title ?? null}
        events={timed.map((e) => ({
          id: e.id,
          title: e.title,
          startMin: minutesInZone(e.startsAt, tz),
          endMin: ymdInZone(e.endsAt, tz) === todayYmd ? minutesInZone(e.endsAt, tz) : 24 * 60,
          external: e.isExternal,
          declined: e.declined,
        }))}
        allDay={allDay}
        calendar={{ state: calendarState, syncedAt }}
        granola={
          !claudeConfigured()
            ? "no_claude"
            : granola?.status === "active"
              ? "active"
              : granola?.status === "needs_reconnect"
                ? "needs_reconnect"
                : "not_connected"
        }
        calls={[...calls.values()]}
        today={today}
        overdue={overdue}
        comingUp={comingUp}
        people={team}
        columns={columns.map((c) => ({ id: c.id, key: c.key, name: c.name, isDone: c.isDone }))}
        meId={user.id}
      />
    </>
  );
}
