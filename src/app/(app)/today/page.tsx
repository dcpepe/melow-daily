import Link from "next/link";
import { after } from "next/server";
import { db } from "@/lib/db";
import { requireUserOrRedirect } from "@/lib/session";
import { syncCalendar, type SyncResult } from "@/lib/calendar-sync";
import { layoutDay, minutesInZone, ymdInZone, hhmm } from "@/lib/day-layout";
import { dateToYmd } from "@/lib/dates";
import type { Attendee } from "@/lib/calendar-map";
import { CalendarControls, AutoRefresh } from "@/components/calendar-controls";
import { DoingToday } from "@/components/doing-today";
import { ReviewFeed, type FeedCall } from "@/components/review-feed";
import { claudeConfigured, syncGranola } from "@/lib/granola-sync";
import { resolveOwnerId } from "@/lib/proposals";

export const dynamic = "force-dynamic";
// Granola notes are read by Claude in the background after the page is sent.
export const maxDuration = 60;

const PX_PER_HOUR = 64;

/** Sync, but never hold the page for more than 8 seconds. */
async function syncWithTimeout(userId: string): Promise<SyncResult | { status: "slow" }> {
  return Promise.race([
    syncCalendar(userId),
    new Promise<{ status: "slow" }>((r) => setTimeout(() => r({ status: "slow" }), 8000)),
  ]);
}

function people(attendees: Attendee[]) {
  const others = attendees.filter((a) => !a.self);
  if (!others.length) return "";
  const names = others.slice(0, 2).map((a) => a.name || a.email.split("@")[0]);
  return "With " + names.join(", ") + (others.length > 2 ? ` +${others.length - 2}` : "");
}

export default async function TodayPage({ searchParams }: { searchParams: Promise<{ granola?: string }> }) {
  const { granola: granolaResult } = await searchParams;
  const user = await requireUserOrRedirect();
  const tz = user.timezone;
  const sync = await syncWithTimeout(user.id);

  const now = new Date();
  const todayYmd = ymdInZone(now, tz);
  const [conn, rawEvents, doingTasks, columns, proposals, team, granola] = await Promise.all([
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
      where: {
        archivedAt: null,
        column: { key: "doing" },
        OR: [{ owners: { some: { id: user.id } } }, { owners: { none: {} } }],
      },
      orderBy: { sortOrder: "asc" },
      select: { id: true, title: true, dueDate: true, priority: true },
    }),
    db.boardColumn.findMany({ select: { id: true, key: true } }),
    db.proposal.findMany({
      where: { userId: user.id, status: "PROPOSED" },
      orderBy: [{ note: { meetingAt: "desc" } }, { createdAt: "asc" }],
      include: { note: { select: { id: true, title: true, webUrl: true, userId: true, meetingAt: true } } },
      take: 60,
    }),
    db.user.findMany({ select: { id: true, name: true, email: true }, orderBy: { createdAt: "asc" } }),
    db.granolaConnection.findUnique({ where: { userId: user.id }, select: { status: true } }),
  ]);
  if (granola?.status === "active") after(() => syncGranola(user.id));
  const feedState = !claudeConfigured()
    ? "no_claude"
    : granola?.status === "active"
      ? "active"
      : granola?.status === "needs_reconnect"
        ? "needs_reconnect"
        : "not_connected";

  const callsById = new Map<string, FeedCall>();
  for (const p of proposals) {
    const at = p.note.meetingAt;
    const ymdAt = ymdInZone(at, tz);
    const when =
      (ymdAt === todayYmd
        ? "today"
        : new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short" }).format(at)) +
      " at " +
      hhmm(minutesInZone(at, tz));
    let call = callsById.get(p.noteId);
    if (!call) {
      call = { noteId: p.noteId, title: p.note.title, when, webUrl: p.note.webUrl, proposals: [] };
      callsById.set(p.noteId, call);
    }
    call.proposals.push({
      id: p.id,
      title: p.title,
      reason: p.reason,
      recipient: p.recipient,
      company: p.company,
      dueDate: dateToYmd(p.dueDate),
      ownerId: resolveOwnerId(p.ownerHint, p.note.userId, team),
      action: p.action,
      confidence: p.confidence,
    });
  }
  // Granola notes carry the calendar start time, so a call matches the event starting then.
  const proposedByEvent = new Map<string, number>();
  for (const p of proposals) {
    const ev = rawEvents.find((e) => !e.allDay && Math.abs(e.startsAt.getTime() - p.note.meetingAt.getTime()) < 60_000);
    if (ev) proposedByEvent.set(ev.id, (proposedByEvent.get(ev.id) ?? 0) + 1);
  }

  const allDay = rawEvents.filter((e) => {
    if (!e.allDay) return false;
    const s = e.startsAt.toISOString().slice(0, 10);
    const en = e.endsAt.toISOString().slice(0, 10);
    return s <= todayYmd && todayYmd < en;
  });
  const timed = rawEvents.filter((e) => !e.allDay && ymdInZone(e.startsAt, tz) === todayYmd);
  const nowMin = minutesInZone(now, tz);
  const day = layoutDay(
    timed.map((e) => ({
      id: e.id,
      startMin: minutesInZone(e.startsAt, tz),
      endMin: ymdInZone(e.endsAt, tz) === todayYmd ? minutesInZone(e.endsAt, tz) : 24 * 60,
      e,
    })),
    { pxPerHour: PX_PER_HOUR, minHour: 8, maxHour: 19 },
  );

  const hour = Math.floor(nowMin / 60);
  const greeting = hour < 12 ? "Good morning" : hour < 19 ? "Good afternoon" : "Good evening";
  const firstName = user.name?.split(/\s+/)[0] || user.email.split("@")[0];
  const dateLabel = new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "long", day: "numeric", month: "long" }).format(now);
  const syncedAt = conn?.lastSyncedAt
    ? new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(conn.lastSyncedAt)
    : null;
  const doneColumnId = columns.find((c) => c.key === "done")?.id ?? "";
  const nextUp = timed.find((e) => !e.declined && e.endsAt > now);

  return (
    <div className="flex flex-col gap-5 px-8 pt-7 max-[600px]:px-4">
      <AutoRefresh minutes={5} />
      <div>
        <h1 className="text-[28px] font-bold tracking-[-0.01em]">{dateLabel}</h1>
        <p className="mt-1 text-muted">
          {greeting}, {firstName}.
          {nextUp ? ` Next: ${nextUp.title} at ${hhmm(minutesInZone(nextUp.startsAt, tz))}.` : ""}
        </p>
      </div>

      <div className="flex flex-wrap items-start gap-4">
        <section aria-label="Your calendar" className="min-w-0 flex-[3_1_440px] rounded-[10px] border border-line px-4 pt-3.5 pb-4">
          <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-bold">Your calendar</h2>
            {conn && <CalendarControls syncedAt={syncedAt} />}
          </div>

          {!conn && (
            <div className="rounded-lg border border-dashed border-line-2 bg-side p-5">
              <p className="font-bold">Your calendar is not showing yet</p>
              <p className="mt-1 text-[13.5px] text-muted">
                Sign in with Google once more and allow calendar access (read-only).
              </p>
              <a
                href="/api/auth/google/start?consent=1"
                className="mt-3 inline-flex min-h-10 items-center rounded-lg bg-ink px-4 font-bold text-white"
              >
                Show my calendar
              </a>
            </div>
          )}

          {conn && (sync.status === "needs_reconnect" || conn.status === "needs_reconnect") && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-danger-bg px-3 py-2 text-[13.5px] text-danger">
              <span>Google needs you to reconnect your calendar.</span>
              <a href="/api/auth/google/start?consent=1" className="font-bold underline">
                Reconnect
              </a>
            </div>
          )}
          {conn && conn.status === "active" && (sync.status === "error" || conn.lastSyncError) && (
            <p className="mb-3 rounded-lg bg-danger-bg px-3 py-2 text-[13.5px] text-danger">
              Could not refresh your calendar just now, so this may be out of date. Try Refresh.
            </p>
          )}

          {conn && allDay.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {allDay.map((e) => (
                <span key={e.id} className="rounded-full border border-line px-2.5 py-0.5 text-[13px] text-[#333]">
                  {e.title}
                </span>
              ))}
            </div>
          )}

          {conn && (
            <div className="relative mt-2.5" style={{ height: day.height + 12 }}>
              {day.hours.map((h) => (
                <div
                  key={h}
                  className="absolute right-0 left-0 border-t border-[#efefec]"
                  style={{ top: (h - day.startHour) * PX_PER_HOUR }}
                >
                  <span className="absolute -top-2 left-0 w-[46px] bg-white pr-1.5 text-right text-[12px] text-muted">
                    {hhmm(h * 60)}
                  </span>
                </div>
              ))}

              {day.items.map((it) => {
                const e = it.e;
                const past = e.endsAt <= now;
                const short = it.height < 44;
                const widthPct = 100 / it.lanes;
                const cls = e.declined
                  ? "border border-dashed border-line-2 bg-white text-muted"
                  : e.isExternal
                    ? "border-l-[3px] border-gold bg-[#f3ebda] text-[#3f3218]"
                    : "border-l-[3px] border-[#c9c9c4] bg-[#f4f4f2] text-[#333]";
                const who = people(e.attendees as Attendee[]);
                return (
                  <div
                    key={it.id}
                    className={"absolute overflow-hidden rounded-md text-[13px] leading-[1.3] " + cls + (past ? " opacity-60" : "")}
                    style={{
                      top: it.top + 1,
                      height: it.height,
                      left: `calc(56px + (100% - 60px) * ${(it.lane * widthPct) / 100})`,
                      width: `calc((100% - 60px) * ${widthPct / 100} - 3px)`,
                      padding: short ? "3px 8px" : "6px 10px",
                    }}
                  >
                    <div className="flex flex-wrap items-baseline gap-x-2.5">
                      {e.htmlLink ? (
                        <a href={e.htmlLink} target="_blank" rel="noopener noreferrer" className="font-bold hover:underline">
                          {e.title}
                        </a>
                      ) : (
                        <span className="font-bold">{e.title}</span>
                      )}
                      <span className="text-[12.5px] opacity-80">
                        {hhmm(it.startMin)} to {hhmm(it.endMin)}
                      </span>
                      {e.declined && <span className="text-[12px]">Declined</span>}
                      {proposedByEvent.get(e.id) && (
                        <a href="#review" className="rounded-full bg-white px-1.5 text-[12px] font-bold text-gold-dark">
                          {proposedByEvent.get(e.id)} to review
                        </a>
                      )}
                      {short && !past && !e.declined && e.meetUrl && (
                        <a href={e.meetUrl} target="_blank" rel="noopener noreferrer" className="text-[12.5px] font-bold text-gold-dark underline">
                          Join
                        </a>
                      )}
                    </div>
                    {!short && who && <div className="truncate text-[12.5px] opacity-80">{who}</div>}
                    {!short && !past && !e.declined && e.meetUrl && (
                      <a
                        href={e.meetUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 inline-block rounded-full border border-gold-line bg-white px-2 text-[12.5px] text-gold-dark"
                      >
                        Join
                      </a>
                    )}
                  </div>
                );
              })}

              {nowMin >= day.startHour * 60 && nowMin <= day.endHour * 60 && (
                <div className="absolute right-0 left-[50px] z-10 border-t-2 border-gold" style={{ top: day.y(nowMin) }}>
                  <span className="absolute -top-[9px] -left-[50px] w-[46px] bg-white pr-1.5 text-right text-[12px] font-bold text-gold-ink">
                    {hhmm(nowMin)}
                  </span>
                </div>
              )}

              {timed.length === 0 && (
                <p className="absolute top-10 left-14 text-muted">Nothing on your calendar today.</p>
              )}
            </div>
          )}
        </section>

        <section aria-label="Doing today" className="min-w-0 flex-[2_1_300px] rounded-[10px] border border-line px-4 py-3.5">
          <div className="mb-1.5 flex items-baseline justify-between">
            <h2 className="text-base font-bold">Doing today</h2>
            <Link href="/board" className="text-[13px] text-muted underline">
              Open the board
            </Link>
          </div>
          <DoingToday
            doneColumnId={doneColumnId}
            todayYmd={todayYmd}
            tasks={doingTasks.map((t) => ({ id: t.id, title: t.title, dueDate: dateToYmd(t.dueDate), priority: t.priority }))}
          />
        </section>
      </div>

      <div id="review" className="pb-8">
        <ReviewFeed calls={[...callsById.values()]} people={team} todayYmd={todayYmd} state={feedState} connectFailed={granolaResult === "error"} />
      </div>
    </div>
  );
}
