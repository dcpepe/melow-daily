import { after } from "next/server";
import { db } from "@/lib/db";
import { requireUserOrRedirect } from "@/lib/session";
import { syncCalendar, type SyncResult } from "@/lib/calendar-sync";
import { minutesInZone, ymdInZone, hhmm } from "@/lib/day-layout";
import { addDays, dateToYmd, parseYmd, ymd } from "@/lib/dates";
import type { Attendee } from "@/lib/calendar-map";
import { CalendarControls, AutoRefresh } from "@/components/calendar-controls";
import { TaskList, type ListTask } from "@/components/task-list";
import { ReviewFeed, type FeedCall } from "@/components/review-feed";
import { claudeConfigured, syncGranola } from "@/lib/granola-sync";
import { MIN_CONFIDENCE } from "@/lib/proposal-extract";
import { resolveOwnerId } from "@/lib/proposals";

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

function withWhom(attendees: Attendee[]) {
  const others = attendees.filter((a) => !a.self);
  if (!others.length) return "";
  const names = others.slice(0, 2).map((a) => a.name || a.email.split("@")[0]);
  return names.join(", ") + (others.length > 2 ? ` +${others.length - 2}` : "");
}

function duration(min: number) {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m}` : `${h} h`;
}

function Card({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="rounded-[10px] border border-line bg-white px-4 pt-3.5 pb-3">
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-bold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export default async function TodayPage({ searchParams }: { searchParams: Promise<{ granola?: string }> }) {
  const { granola: granolaResult } = await searchParams;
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
      select: { id: true, title: true, dueDate: true, priority: true, column: { select: { key: true, name: true } } },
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
  const feedState = !claudeConfigured()
    ? "no_claude"
    : granola?.status === "active"
      ? "active"
      : granola?.status === "needs_reconnect"
        ? "needs_reconnect"
        : "not_connected";

  // ---- Tasks: today, left behind, coming up --------------------------------
  const toList = (t: (typeof openTasks)[number], showColumn: boolean): ListTask => ({
    id: t.id,
    title: t.title,
    dueDate: dateToYmd(t.dueDate),
    priority: t.priority,
    columnName: t.column.name,
    showColumn,
  });
  const todayTasks = openTasks
    .filter((t) => t.column.key === "doing" || dateToYmd(t.dueDate) === todayYmd)
    .sort((a, b) => Number(b.column.key === "doing") - Number(a.column.key === "doing"))
    .map((t) => toList(t, t.column.key !== "doing"));
  const todayIds = new Set(todayTasks.map((t) => t.id));
  const leftBehind = openTasks
    .filter((t) => !todayIds.has(t.id) && t.dueDate && dateToYmd(t.dueDate)! < todayYmd)
    .sort((a, b) => a.dueDate!.getTime() - b.dueDate!.getTime())
    .map((t) => toList(t, true));
  const comingUp = openTasks
    .filter((t) => {
      const d = dateToYmd(t.dueDate);
      return !todayIds.has(t.id) && d !== null && d > todayYmd && d <= weekEndYmd;
    })
    .sort((a, b) => a.dueDate!.getTime() - b.dueDate!.getTime())
    .map((t) => toList(t, true));

  // ---- Calendar ------------------------------------------------------------
  const allDay = rawEvents.filter((e) => {
    if (!e.allDay) return false;
    const s = e.startsAt.toISOString().slice(0, 10);
    const en = e.endsAt.toISOString().slice(0, 10);
    return s <= todayYmd && todayYmd < en;
  });
  const timed = rawEvents.filter((e) => !e.allDay && ymdInZone(e.startsAt, tz) === todayYmd);
  const current = timed.find((e) => !e.declined && e.startsAt <= now && e.endsAt > now);
  const next = timed.find((e) => !e.declined && e.startsAt > now);
  const left = timed.filter((e) => !e.declined && e.endsAt > now).length;
  const nowIndex = timed.findIndex((e) => e.endsAt > now); // first event not yet over

  // ---- Review --------------------------------------------------------------
  const callsById = new Map<string, FeedCall>();
  for (const p of proposals) {
    const at = p.note.meetingAt;
    const when =
      (ymdInZone(at, tz) === todayYmd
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
  const toReviewByEvent = new Map<string, number>();
  for (const p of proposals) {
    const ev = timed.find((e) => Math.abs(e.startsAt.getTime() - p.note.meetingAt.getTime()) < 60_000);
    if (ev) toReviewByEvent.set(ev.id, (toReviewByEvent.get(ev.id) ?? 0) + 1);
  }

  // ---- Header --------------------------------------------------------------
  const nowMin = minutesInZone(now, tz);
  const hour = Math.floor(nowMin / 60);
  const greeting = hour < 12 ? "Good morning" : hour < 19 ? "Good afternoon" : "Good evening";
  const firstName = user.name?.split(/\s+/)[0] || user.email.split("@")[0];
  const dateLabel = new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "long", day: "numeric", month: "long" }).format(now);
  const tzLabel = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" })
    .formatToParts(now)
    .find((p) => p.type === "timeZoneName")?.value;
  const syncedAt = conn?.lastSyncedAt
    ? new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(conn.lastSyncedAt)
    : null;
  const toReview = proposals.length;
  const summary = [
    conn ? `${left} ${left === 1 ? "meeting" : "meetings"} left` : null,
    `${todayTasks.length} ${todayTasks.length === 1 ? "task" : "tasks"} for today`,
    leftBehind.length ? `${leftBehind.length} left behind` : null,
    toReview ? `${toReview} to review` : null,
  ].filter(Boolean);

  const people = team.map((t) => ({ id: t.id, name: t.name, email: t.email }));
  const cols = columns.map((c) => ({ id: c.id, key: c.key, name: c.name, isDone: c.isDone }));
  const focus = current ?? next;

  const nowLine = (
    <div className="my-1 flex items-center gap-2 text-[12px] font-bold text-gold-ink">
      <span className="w-[42px] text-right tabular-nums">{hhmm(nowMin)}</span>
      <span className="h-0.5 flex-1 bg-gold" />
    </div>
  );

  return (
    <div className="flex flex-col gap-5 px-8 pt-7 pb-10 max-[600px]:px-4">
      <AutoRefresh minutes={5} />
      <header>
        <h1 className="text-[28px] font-bold tracking-[-0.01em]">{dateLabel}</h1>
        <p className="mt-1 text-muted">
          {greeting}, {firstName}. {summary.join(" · ")}.
        </p>
      </header>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(300px,1fr)]">
        {/* Left: what to do */}
        <div className="flex min-w-0 flex-col gap-5">
          {focus && (
            <section
              aria-label={current ? "Now" : "Next"}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-gold-line bg-gold-bg px-4 py-3.5"
            >
              <div className="min-w-0">
                <p className="text-[12px] font-bold tracking-wide text-gold-ink uppercase">
                  {current
                    ? `Now, until ${hhmm(minutesInZone(current.endsAt, tz))}`
                    : `Next, in ${duration(Math.max(1, Math.round((focus.startsAt.getTime() - now.getTime()) / 60_000)))}`}
                </p>
                <p className="mt-0.5 truncate text-[17px] font-bold">{focus.title}</p>
                <p className="text-[13.5px] text-gold-dark">
                  {hhmm(minutesInZone(focus.startsAt, tz))} to {hhmm(minutesInZone(focus.endsAt, tz))}
                  {withWhom(focus.attendees as Attendee[]) && `, with ${withWhom(focus.attendees as Attendee[])}`}
                </p>
              </div>
              {focus.meetUrl && (
                <a
                  href={focus.meetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-9 items-center rounded-lg bg-ink px-4 text-[14px] font-bold text-white"
                >
                  Join
                </a>
              )}
            </section>
          )}

          <Card
            title="Today"
            aside={
              <a href="/board" className="text-[13px] text-muted underline">
                Open the board
              </a>
            }
          >
            <TaskList
              tasks={todayTasks}
              todayYmd={todayYmd}
              empty="Nothing planned for today. Move tasks to Doing today, or give them today's date."
              limit={8}
              columns={cols}
              people={people}
            />
          </Card>

          {leftBehind.length > 0 && (
            <Card title="Left behind" aside={<span className="text-[13px] text-muted">Past their due date</span>}>
              <TaskList tasks={leftBehind} todayYmd={todayYmd} empty="" limit={5} columns={cols} people={people} />
            </Card>
          )}

          <div id="review">
            <ReviewFeed
              calls={[...callsById.values()]}
              people={people}
              todayYmd={todayYmd}
              state={feedState}
              connectFailed={granolaResult === "error"}
            />
          </div>
        </div>

        {/* Right: the shape of the day */}
        <div className="flex min-w-0 flex-col gap-5">
          <Card
            title="Schedule"
            aside={conn ? <CalendarControls syncedAt={syncedAt ? `${syncedAt}${tzLabel ? ` ${tzLabel}` : ""}` : null} /> : undefined}
          >
            {!conn && (
              <div className="rounded-lg border border-dashed border-line-2 bg-side p-4">
                <p className="font-bold">Your calendar is not showing yet</p>
                <p className="mt-1 text-[13.5px] text-muted">Sign in with Google once more and allow calendar access (read-only).</p>
                <a
                  href="/api/auth/google/start?consent=1"
                  className="mt-3 inline-flex min-h-9 items-center rounded-lg bg-ink px-3.5 text-[13.5px] font-bold text-white"
                >
                  Show my calendar
                </a>
              </div>
            )}
            {conn && (sync.status === "needs_reconnect" || conn.status === "needs_reconnect") && (
              <p className="mb-2 rounded-lg bg-danger-bg px-3 py-2 text-[13.5px] text-danger">
                Google needs you to reconnect your calendar.{" "}
                <a href="/api/auth/google/start?consent=1" className="font-bold underline">
                  Reconnect
                </a>
              </p>
            )}
            {conn && conn.status === "active" && (sync.status === "error" || conn.lastSyncError) && (
              <p className="mb-2 rounded-lg bg-danger-bg px-3 py-2 text-[13.5px] text-danger">
                Could not refresh your calendar just now, so this may be out of date.
              </p>
            )}
            {conn && allDay.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {allDay.map((e) => (
                  <span key={e.id} className="rounded-full border border-line px-2.5 py-0.5 text-[12.5px] text-[#333]">
                    {e.title}
                  </span>
                ))}
              </div>
            )}
            {conn && timed.length === 0 && <p className="py-1.5 text-[13.5px] text-muted">No meetings today.</p>}
            {conn && timed.length > 0 && (
              <ol>
                {timed.map((e, i) => {
                  const past = e.endsAt <= now;
                  const isNow = e.startsAt <= now && !past && !e.declined;
                  const reviewCount = toReviewByEvent.get(e.id);
                  const mins = Math.round((e.endsAt.getTime() - e.startsAt.getTime()) / 60_000);
                  const who = withWhom(e.attendees as Attendee[]);
                  return (
                    <li key={e.id}>
                      {i === nowIndex && e.startsAt > now && nowLine}
                      <div
                        className={
                          "grid grid-cols-[42px_minmax(0,1fr)] gap-2.5 rounded-md py-1.5 pr-1.5 " +
                          (isNow ? "bg-gold-bg " : "") +
                          (past || e.declined ? "opacity-55" : "")
                        }
                      >
                        <span className="pt-px text-right text-[13px] text-muted tabular-nums">{hhmm(minutesInZone(e.startsAt, tz))}</span>
                        <div className={"min-w-0 border-l-[3px] pl-2.5 " + (e.isExternal ? "border-gold" : "border-[#d6d6d1]")}>
                          <div className="flex items-baseline justify-between gap-2">
                            {e.htmlLink ? (
                              <a
                                href={e.htmlLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={"truncate text-[14px] font-bold hover:underline" + (e.declined ? " line-through" : "")}
                              >
                                {e.title}
                              </a>
                            ) : (
                              <span className="truncate text-[14px] font-bold">{e.title}</span>
                            )}
                            {!past && !e.declined && e.meetUrl && (
                              <a
                                href={e.meetUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="shrink-0 text-[12.5px] font-bold text-gold-dark underline"
                              >
                                Join
                              </a>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-x-2 text-[12.5px] text-muted">
                            <span>{duration(mins)}</span>
                            {who && <span className="truncate">{who}</span>}
                            {e.declined && <span>Declined</span>}
                            {reviewCount && (
                              <a href="#review" className="font-bold text-gold-dark">
                                {reviewCount} to review
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
                {nowIndex === -1 && <li>{nowLine}</li>}
              </ol>
            )}
          </Card>

          <Card title="Coming up" aside={<span className="text-[13px] text-muted">Due in the next 7 days</span>}>
            <TaskList tasks={comingUp} todayYmd={todayYmd} empty="Nothing due this week." limit={6} columns={cols} people={people} />
          </Card>
        </div>
      </div>
    </div>
  );
}
