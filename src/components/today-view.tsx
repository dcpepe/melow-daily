"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { BoardColumnData, Owner } from "@/lib/board";
import { archiveTask, completeTask, createTask, moveTask, reopenTask, restoreTasks } from "@/lib/actions/tasks";
import { acceptProposal, denyProposal, dismissProposals, restoreProposals, undoAccept } from "@/lib/actions/proposals";
import { refreshCalendar } from "@/lib/actions/calendar";
import { parseQuickAdd } from "@/lib/quick-add";
import { parseYmd } from "@/lib/dates";
import { TaskPanel } from "./task-panel";
import { DoIt } from "./do-it";
import { Chip, DuePill, Icon, StatusRing, firstName } from "./ui";
import { useUndo } from "./undo";

export type Suggestion = {
  id: string;
  title: string;
  reason: string;
  recipient: string | null;
  company: string | null;
  dueDate: string | null;
  ownerId: string;
  action: "EMAIL" | "MEETING" | "ATTIO" | "NONE";
};
export type Call = { noteId: string; title: string; when: string; webUrl: string | null; suggestions: Suggestion[] };
export type DayTask = {
  id: string;
  title: string;
  dueDate: string | null;
  columnId: string;
  columnKey: string;
  columnName: string;
  doIt: "EMAIL" | "MEETING" | null; // accepted from a call: Claude can draft the email or the invite
};
export type DayEvent = { id: string; title: string; startMin: number; endMin: number; external: boolean; declined: boolean };

export type TodayProps = {
  todayYmd: string;
  dateLabel: string;
  nowMin: number;
  next: { title: string; inMin: number; at: string } | null;
  current: string | null;
  events: DayEvent[];
  allDay: string[];
  calendar: { state: "ok" | "error" | "reconnect" | "none"; syncedAt: string | null };
  granola: "active" | "not_connected" | "needs_reconnect" | "no_claude";
  calls: Call[];
  today: DayTask[];
  overdue: DayTask[];
  comingUp: DayTask[];
  people: Owner[];
  columns: BoardColumnData[];
  meId: string;
};

const ACTION: Record<Suggestion["action"], { label: string; icon: string }> = {
  EMAIL: { label: "Email", icon: "email" },
  MEETING: { label: "Meeting", icon: "meeting" },
  ATTIO: { label: "CRM update", icon: "crm" },
  NONE: { label: "Task", icon: "check" },
};
const DENY = ["Not a task", "Not ours", "Already done", "Duplicate", "Too vague"];
const OPEN_CALLS = 3;
const TODAY_SHOWN = 8;

type Sel = { kind: "sug"; id: string } | { kind: "task"; id: string } | null;

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export function TodayView(p: TodayProps) {
  const router = useRouter();
  const showUndo = useUndo();
  const [, startTransition] = useTransition();
  const [gone, setGone] = useState<string[]>([]);
  const [sel, setSel] = useState<Sel>(null);
  const [openCalls, setOpenCalls] = useState<string[]>(() => p.calls.slice(0, OPEN_CALLS).map((c) => c.noteId));
  const [allToday, setAllToday] = useState(false);
  const [showComing, setShowComing] = useState(false);
  const [panelTask, setPanelTask] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const hide = (ids: string[]) => setGone((g) => [...g, ...ids]);
  const unhide = (ids: string[]) => setGone((g) => g.filter((x) => !ids.includes(x)));

  const calls = useMemo(
    () =>
      p.calls
        .map((c) => ({ ...c, suggestions: c.suggestions.filter((s) => !gone.includes(s.id)) }))
        .filter((c) => c.suggestions.length > 0),
    [p.calls, gone],
  );
  const today = p.today.filter((t) => !gone.includes(t.id));
  const overdue = p.overdue.filter((t) => !gone.includes(t.id));
  const comingUp = p.comingUp.filter((t) => !gone.includes(t.id));
  const reviewCount = calls.reduce((n, c) => n + c.suggestions.length, 0);
  const todayShown = allToday ? today : today.slice(0, TODAY_SHOWN);

  // Keyboard order: the rows on screen, top to bottom.
  const order: Sel[] = [
    ...calls.filter((c) => openCalls.includes(c.noteId)).flatMap((c) => c.suggestions.map((s) => ({ kind: "sug" as const, id: s.id }))),
    ...todayShown.map((t) => ({ kind: "task" as const, id: t.id })),
    ...overdue.map((t) => ({ kind: "task" as const, id: t.id })),
    ...(showComing ? comingUp.map((t) => ({ kind: "task" as const, id: t.id })) : []),
  ];
  const selIndex = sel ? order.findIndex((o) => o?.id === sel.id) : -1;
  const selectedSug = sel?.kind === "sug" ? calls.flatMap((c) => c.suggestions.map((s) => ({ s, c }))).find((x) => x.s.id === sel.id) : undefined;
  const selectedTask = sel?.kind === "task" ? [...today, ...overdue, ...comingUp].find((t) => t.id === sel.id) : undefined;

  const selectNextAfter = (id: string) => {
    const i = order.findIndex((o) => o?.id === id);
    setSel(order[i + 1] ?? order[i - 1] ?? null);
  };

  function run(fn: () => Promise<unknown>, onFail?: () => void) {
    startTransition(async () => {
      try {
        await fn();
        setError(null);
      } catch {
        onFail?.();
        setError("That did not save. Try again.");
      }
      router.refresh();
    });
  }

  // ---- actions ---------------------------------------------------------------
  const addSug = (s: Suggestion, edits?: Parameters<typeof acceptProposal>[1]) => {
    selectNextAfter(s.id);
    hide([s.id]);
    run(async () => {
      await acceptProposal(s.id, edits);
      showUndo(`Added to the board: ${edits?.title ?? s.title}`, async () => {
        await undoAccept(s.id);
        unhide([s.id]);
      });
    }, () => unhide([s.id]));
  };
  const dismissSug = (s: Suggestion, reason: string) => {
    selectNextAfter(s.id);
    hide([s.id]);
    run(async () => {
      await denyProposal(s.id, reason);
      showUndo(`Dismissed: ${s.title}`, async () => {
        await restoreProposals([s.id]);
        unhide([s.id]);
      });
    }, () => unhide([s.id]));
  };
  const dismissCall = (c: Call) => {
    const ids = c.suggestions.map((s) => s.id);
    hide(ids);
    if (sel && ids.includes(sel.id)) setSel(null);
    run(async () => {
      await dismissProposals(ids);
      showUndo(`Dismissed ${ids.length} from ${c.title}`, async () => {
        await restoreProposals(ids);
        unhide(ids);
      });
    }, () => unhide(ids));
  };
  const done = (t: DayTask) => {
    selectNextAfter(t.id);
    hide([t.id]);
    run(async () => {
      const before = await completeTask(t.id);
      showUndo(`Done: ${t.title}`, async () => {
        await reopenTask(t.id, before);
        unhide([t.id]);
      });
    }, () => unhide([t.id]));
  };
  const archive = (t: DayTask) => {
    selectNextAfter(t.id);
    hide([t.id]);
    run(async () => {
      await archiveTask(t.id);
      showUndo(`Archived: ${t.title}`, async () => {
        await restoreTasks([t.id]);
        unhide([t.id]);
      });
    }, () => unhide([t.id]));
  };
  const moveAllOverdue = () => {
    const doing = p.columns.find((c) => c.key === "doing");
    if (!doing || !overdue.length) return;
    const moved = overdue.map((t) => ({ id: t.id, columnId: t.columnId }));
    run(async () => {
      for (const t of moved) await moveTask(t.id, doing.id, 0);
      showUndo(`Moved ${moved.length} to Doing today`, async () => {
        for (const t of moved) await moveTask(t.id, t.columnId, 0);
      });
    });
  };

  // ---- keys (not shown on screen) -------------------------------------------
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  const onKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || panelTask) return;
    if ((e.target as HTMLElement).closest("input,textarea,select,[contenteditable]")) return;
    const k = e.key;
    if (k === "j" || k === "ArrowDown") setSel(order[Math.min(order.length - 1, selIndex + 1)] ?? null);
    else if (k === "k" || k === "ArrowUp") setSel(order[Math.max(0, selIndex - 1)] ?? null);
    else if (k === "Escape") setSel(null);
    else if (k === "a" && selectedSug) addSug(selectedSug.s);
    else if (k === "d" && selectedSug) dismissSug(selectedSug.s, "Not a task");
    else if (k === "x" && selectedTask) done(selectedTask);
    else if (k === "Enter" && selectedTask) setPanelTask(selectedTask.id);
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    keyRef.current = onKey;
  });
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
  useEffect(() => {
    document.querySelector('[data-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  // ---- rows -----------------------------------------------------------------
  const rowCls = (on: boolean) =>
    "mx-2 flex h-9 cursor-default items-center gap-2.5 rounded-[10px] px-2.5 " + (on ? "bg-acc-bg" : "hover:bg-hover");

  const taskRow = (t: DayTask, late = false) => (
    <div key={t.id} data-selected={sel?.id === t.id} onClick={() => setSel(sel?.id === t.id ? null : { kind: "task", id: t.id })} className={rowCls(sel?.id === t.id)}>
      <button
        type="button"
        aria-label={`Mark "${t.title}" done`}
        onClick={(e) => {
          e.stopPropagation();
          done(t);
        }}
        className="group grid place-items-center"
      >
        <StatusRing status={late ? "late" : t.columnKey} className="group-hover:bg-acc-bg" />
      </button>
      {t.doIt && <Icon name={t.doIt === "EMAIL" ? "email" : "meeting"} className="text-acc" />}
      <span className="min-w-0 flex-1 truncate">{t.title}</span>
      {t.dueDate && t.columnKey !== "doing" && <DuePill due={t.dueDate} todayYmd={p.todayYmd} />}
      {(late || t.columnKey !== "doing") && (
        <span className="rounded-full bg-chip px-2 text-[12px] whitespace-nowrap text-muted max-[700px]:hidden">{t.columnName}</span>
      )}
    </div>
  );

  const sugRow = (s: Suggestion) => (
    <div key={s.id} data-selected={sel?.id === s.id} onClick={() => setSel(sel?.id === s.id ? null : { kind: "sug", id: s.id })} className={rowCls(sel?.id === s.id)}>
      <StatusRing status="suggestion" />
      <Icon name={ACTION[s.action].icon} className="text-acc" />
      <span className="min-w-0 flex-1 truncate">{s.title}</span>
      {s.dueDate && <DuePill due={s.dueDate} todayYmd={p.todayYmd} />}
      {s.recipient && (
        <span className="max-w-[140px] truncate rounded-full bg-chip px-2 text-[12px] text-muted max-[700px]:hidden">{s.recipient}</span>
      )}
    </div>
  );

  const section = (title: string, count: number, right?: React.ReactNode) => (
    <div className="flex items-center gap-2 px-4 pt-4 pb-1.5 text-[13px] text-muted">
      <b className="text-ink">{title}</b>
      {count > 0 && count}
      <span className="ml-auto flex gap-3">{right}</span>
    </div>
  );

  // ---- inspector ------------------------------------------------------------
  let inspector: React.ReactNode;
  if (selectedSug) {
    inspector = (
      <SuggestionDetails
        key={selectedSug.s.id}
        s={selectedSug.s}
        call={selectedSug.c}
        people={p.people}
        todayYmd={p.todayYmd}
        onClose={() => setSel(null)}
        onAdd={(edits) => addSug(selectedSug.s, edits)}
        onDismiss={(reason) => dismissSug(selectedSug.s, reason)}
      />
    );
  } else if (selectedTask) {
    const t = selectedTask;
    inspector = (
      <>
        <PanelHead onClose={() => setSel(null)}>
          <StatusRing status={t.columnKey} /> Task
        </PanelHead>
        <div className="flex-1 overflow-y-auto p-4">
          <h2 className="mb-3 text-[16px] leading-snug font-bold">{t.title}</h2>
          <div className="mb-4 grid grid-cols-[72px_minmax(0,1fr)] items-center gap-x-2.5 gap-y-2 text-[13px]">
            <span className="text-muted">Status</span>
            <div className="flex flex-wrap gap-1.5">
              {p.columns.map((c) => (
                <Chip
                  key={c.id}
                  on={t.columnId === c.id}
                  onClick={() => {
                    if (c.id === t.columnId) return;
                    if (c.isDone) return done(t);
                    const prev = t.columnId;
                    run(async () => {
                      await moveTask(t.id, c.id, 0);
                      showUndo(`Moved to ${c.name}: ${t.title}`, () => moveTask(t.id, prev, 0));
                    });
                  }}
                >
                  {c.name}
                </Chip>
              ))}
            </div>
            <span className="text-muted">Due</span>
            <span>{t.dueDate ? <DuePill due={t.dueDate} todayYmd={p.todayYmd} /> : <span className="text-muted">No date</span>}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => done(t)} className="rounded-full bg-acc px-3.5 py-1.5 text-[13px] font-bold text-white">
              Mark done
            </button>
            <button type="button" onClick={() => setPanelTask(t.id)} className="rounded-full border border-line-2 px-3.5 py-1.5 text-[13px] hover:border-faint">
              Open task
            </button>
            <button type="button" onClick={() => archive(t)} className="rounded-full border border-line-2 px-3.5 py-1.5 text-[13px] hover:border-faint">
              Archive
            </button>
          </div>
          {t.doIt && <DoIt key={t.id} taskId={t.id} />}
        </div>
      </>
    );
  } else {
    inspector = <Schedule {...p} reviewCount={reviewCount} />;
  }

  // ---- quick add --------------------------------------------------------------
  const [text, setText] = useState("");
  const addTask = () => {
    const parsed = parseQuickAdd(text, parseYmd(p.todayYmd), p.people, []);
    if (!parsed.title) return;
    const doing = p.columns.find((c) => c.key === "doing");
    const todo = p.columns.find((c) => c.key === "todo");
    const col = !parsed.due || parsed.due <= p.todayYmd ? doing : todo;
    setText("");
    run(async () => {
      await createTask({
        title: parsed.title,
        columnId: col?.id,
        dueDate: parsed.due,
        priority: parsed.priority,
        tags: parsed.tags,
        ownerIds: parsed.ownerIds.length ? parsed.ownerIds : [p.meId],
      });
      showUndo(`Added to ${col?.name ?? "the board"}: ${parsed.title}`);
    });
  };

  return (
    <div className="grid h-screen grid-cols-[minmax(0,1fr)_340px] max-[1000px]:grid-cols-[minmax(0,1fr)] max-[700px]:h-auto">
      <section aria-label="Today" className="flex min-w-0 flex-col overflow-hidden max-[700px]:overflow-visible">
        <header className="flex flex-wrap items-center gap-2.5 border-b border-line px-4 py-2.5">
          <h1 className="text-[15px] font-bold">Today</h1>
          <span className="text-muted">{p.dateLabel}</span>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              addTask();
            }}
            className="ml-auto flex w-[min(320px,100%)] items-center gap-2 rounded-full bg-chip px-3 py-1.5 text-muted max-[700px]:ml-0 max-[700px]:w-full"
          >
            <Icon name="check" />
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Add a task for today"
              aria-label="Add a task for today"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-muted"
            />
          </form>
        </header>

        {(p.next || p.current) && (
          <div className="flex items-center gap-2.5 border-b border-line px-4 py-2.5 text-[13.5px]">
            <span className="h-[7px] w-[7px] shrink-0 rounded-full bg-acc shadow-[0_0_0_3px_rgba(47,111,228,0.18)]" />
            {p.next ? (
              <>
                <b className="truncate">{p.next.title}</b>
                <span className="whitespace-nowrap text-muted">
                  in {p.next.inMin < 60 ? `${p.next.inMin} min` : `${Math.floor(p.next.inMin / 60)} h ${p.next.inMin % 60} min`} · {p.next.at}
                </span>
              </>
            ) : null}
            {p.current && <span className="truncate text-muted">now: {p.current}</span>}
          </div>
        )}

        {error && <p className="mx-4 mt-2 rounded-lg bg-danger-bg px-3 py-1.5 text-[13px] text-danger">{error}</p>}

        <div className="flex-1 overflow-y-auto pb-24 max-[700px]:overflow-visible">
          {/* To review */}
          {section(
            "To review",
            reviewCount,
            p.granola === "active" ? null : undefined,
          )}
          {p.granola === "not_connected" && (
            <a href="/connections" className="mx-4 block rounded-[10px] bg-panel px-3 py-2.5 text-[13px] text-muted hover:text-ink">
              Connect Granola and Claude will suggest tasks from your calls. <span className="text-acc">Connections</span>
            </a>
          )}
          {p.granola === "needs_reconnect" && (
            <a href="/connections" className="mx-4 block rounded-[10px] bg-danger-bg px-3 py-2.5 text-[13px] text-danger">
              Granola needs you to sign in again. Open Connections.
            </a>
          )}
          {p.granola === "no_claude" && <p className="px-4 text-[13px] text-muted">Suggestions need the Claude API key in Vercel.</p>}
          {p.granola === "active" && reviewCount === 0 && <p className="px-4 py-1 pl-10 text-[13px] text-muted">All reviewed.</p>}
          {calls.map((c) => {
            const isOpen = openCalls.includes(c.noteId);
            return (
              <div key={c.noteId}>
                <div className="group flex items-center gap-2 py-1 pr-4 pl-9 text-[12px] text-muted">
                  <button
                    type="button"
                    onClick={() => setOpenCalls((o) => (isOpen ? o.filter((x) => x !== c.noteId) : [...o, c.noteId]))}
                    className="min-w-0 truncate text-left hover:text-ink"
                  >
                    {isOpen ? "▾" : "▸"} {c.title} · {c.when} · {c.suggestions.length}
                  </button>
                  <button type="button" onClick={() => dismissCall(c)} className="ml-auto shrink-0 opacity-0 group-hover:opacity-100 hover:text-ink max-[700px]:opacity-100">
                    Dismiss all
                  </button>
                </div>
                {isOpen && c.suggestions.map(sugRow)}
              </div>
            );
          })}

          {/* Doing today */}
          {section("Doing today", today.length)}
          {today.length === 0 && <p className="px-4 py-1 pl-10 text-[13px] text-muted">Nothing planned. Add a task above or move one to Doing today.</p>}
          {todayShown.map((t) => taskRow(t))}
          {today.length > TODAY_SHOWN && (
            <button type="button" onClick={() => setAllToday(!allToday)} className="py-1 pl-10 text-[12.5px] text-muted hover:text-ink">
              {allToday ? "Show less" : `${today.length - TODAY_SHOWN} more`}
            </button>
          )}

          {/* Overdue */}
          {overdue.length > 0 && (
            <>
              {section(
                "Overdue",
                overdue.length,
                <button type="button" onClick={moveAllOverdue} className="hover:text-ink">
                  Move all to today
                </button>,
              )}
              {overdue.map((t) => taskRow(t, true))}
            </>
          )}

          {/* Coming up */}
          {comingUp.length > 0 && (
            <>
              {section(
                "Coming up",
                comingUp.length,
                <button type="button" onClick={() => setShowComing(!showComing)} className="hover:text-ink">
                  {showComing ? "Hide" : "Show"}
                </button>,
              )}
              {showComing && comingUp.map((t) => taskRow(t))}
            </>
          )}
        </div>
      </section>

      <aside
        aria-label="Details"
        className={
          "flex flex-col overflow-hidden border-l border-line bg-[#fcfcfd] max-[1000px]:fixed max-[1000px]:inset-x-0 max-[1000px]:bottom-0 max-[1000px]:z-20 max-[1000px]:max-h-[70vh] max-[1000px]:rounded-t-2xl max-[1000px]:border-t max-[1000px]:border-l-0 max-[1000px]:shadow-[0_-8px_30px_rgba(0,0,0,0.08)] " +
          (sel ? "" : "max-[1000px]:hidden")
        }
      >
        {inspector}
      </aside>

      {panelTask && (
        <TaskPanel
          key={panelTask}
          taskId={panelTask}
          columns={p.columns}
          people={p.people}
          todayYmd={p.todayYmd}
          knownTags={[]}
          onClose={() => {
            setPanelTask(null);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function PanelHead({ children, onClose }: { children: React.ReactNode; onClose?: () => void }) {
  return (
    <div className="flex items-center gap-2 border-b border-line px-4 py-2.5 text-[12.5px] text-muted">
      {children}
      {onClose && (
        <button type="button" onClick={onClose} className="ml-auto hover:text-ink">
          Close
        </button>
      )}
    </div>
  );
}

function SuggestionDetails({
  s,
  call,
  people,
  todayYmd,
  onClose,
  onAdd,
  onDismiss,
}: {
  s: Suggestion;
  call: Call;
  people: Owner[];
  todayYmd: string;
  onClose: () => void;
  onAdd: (edits?: Parameters<typeof acceptProposal>[1]) => void;
  onDismiss: (reason: string) => void;
}) {
  const [mode, setMode] = useState<"view" | "edit" | "dismiss">("view");
  const [title, setTitle] = useState(s.title);
  const [due, setDue] = useState(s.dueDate ?? "");
  const [owners, setOwners] = useState([s.ownerId]);
  const owner = people.find((u) => u.id === s.ownerId);
  const pill = "rounded-full px-3.5 py-1.5 text-[13px]";
  return (
    <>
      <PanelHead onClose={onClose}>
        <StatusRing status="suggestion" /> Suggestion from a call
      </PanelHead>
      <div className="flex-1 overflow-y-auto p-4">
        {mode === "edit" ? (
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            aria-label="Task title"
            className="mb-3 w-full rounded-[10px] border border-line-2 px-2.5 py-1.5 text-[15px] font-bold"
          />
        ) : (
          <h2 className="mb-3 text-[16px] leading-snug font-bold">{s.title}</h2>
        )}
        <p className="mb-4 rounded-xl bg-[#f3f6fc] px-3 py-2.5 text-[13.5px]">{s.reason}</p>
        <div className="mb-4 grid grid-cols-[72px_minmax(0,1fr)] items-center gap-x-2.5 gap-y-2 text-[13px]">
          <span className="text-muted">Type</span>
          <span>{ACTION[s.action].label}</span>
          <span className="text-muted">For</span>
          <span>{s.recipient ?? s.company ?? "Internal"}</span>
          <span className="text-muted">Due</span>
          {mode === "edit" ? (
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className="w-max rounded-md border border-line-2 px-2 py-0.5" />
          ) : (
            <span>{s.dueDate ? <DuePill due={s.dueDate} todayYmd={todayYmd} /> : <span className="text-muted">No date</span>}</span>
          )}
          {people.length > 1 && (
            <>
              <span className="text-muted">Owner</span>
              {mode === "edit" ? (
                <div className="flex flex-wrap gap-1.5">
                  {people.map((u) => (
                    <Chip
                      key={u.id}
                      on={owners.includes(u.id)}
                      onClick={() =>
                        setOwners((ids) => (ids.includes(u.id) ? (ids.length > 1 ? ids.filter((x) => x !== u.id) : ids) : [...ids, u.id]))
                      }
                    >
                      {firstName(u)}
                    </Chip>
                  ))}
                </div>
              ) : (
                <span>{owner ? firstName(owner) : "You"}</span>
              )}
            </>
          )}
          <span className="text-muted">From</span>
          <span>
            {call.title}, {call.when}
            {call.webUrl && (
              <>
                {" "}
                <a href={call.webUrl} target="_blank" rel="noopener noreferrer" className="text-acc hover:underline">
                  Open in Granola
                </a>
              </>
            )}
          </span>
        </div>

        {mode === "view" && (
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => onAdd()} className={pill + " bg-acc font-bold text-white"}>
              Add to board
            </button>
            <button type="button" onClick={() => setMode("edit")} className={pill + " border border-line-2 hover:border-faint"}>
              Edit
            </button>
            <button type="button" onClick={() => setMode("dismiss")} className={pill + " border border-line-2 hover:border-faint"}>
              Dismiss
            </button>
          </div>
        )}
        {mode === "edit" && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!title.trim()}
              onClick={() => onAdd({ title: title.trim(), dueDate: due || null, ownerIds: owners })}
              className={pill + " bg-acc font-bold text-white disabled:opacity-50"}
            >
              Add to board
            </button>
            <button type="button" onClick={() => setMode("view")} className={pill + " text-muted hover:text-ink"}>
              Cancel
            </button>
          </div>
        )}
        {mode === "dismiss" && (
          <div>
            <p className="mb-2 text-[13px] text-muted">Why not? Claude learns from this.</p>
            <div className="flex flex-wrap gap-1.5">
              {DENY.map((r) => (
                <Chip key={r} on={false} onClick={() => onDismiss(r)}>
                  {r}
                </Chip>
              ))}
              <button type="button" onClick={() => setMode("view")} className="ml-1 text-[13px] text-muted hover:text-ink">
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

function Schedule(p: TodayProps & { reviewCount: number }) {
  const [refreshing, startTransition] = useTransition();
  const timed = p.events;
  const left = timed.filter((e) => !e.declined && e.endMin > p.nowMin).length;
  const first = Math.min(7 * 60, ...timed.map((e) => Math.floor(e.startMin / 60) * 60));
  const last = Math.max(18 * 60, ...timed.map((e) => Math.ceil(e.endMin / 60) * 60));
  const H = 480;
  const k = H / (last - first);
  // Free time from now (or the end of the current meeting) until the end of the shown day.
  const busy = timed.filter((e) => !e.declined && e.endMin > p.nowMin).reduce((n, e) => n + (e.endMin - Math.max(e.startMin, p.nowMin)), 0);
  const free = Math.max(0, Math.min(last, 19 * 60) - p.nowMin - busy);
  return (
    <>
      <PanelHead>
        <Icon name="calendar" /> Schedule
        <span className="ml-auto flex items-center gap-2">
          {p.calendar.state === "none" ? (
            <a href="/connections" className="text-acc">
              Connect calendar
            </a>
          ) : (
            <>
              {p.calendar.syncedAt && <span>Synced {p.calendar.syncedAt}</span>}
              <button type="button" disabled={refreshing} onClick={() => startTransition(async () => { await refreshCalendar(); })} className="hover:text-ink">
                {refreshing ? "Refreshing…" : "Refresh"}
              </button>
            </>
          )}
        </span>
      </PanelHead>
      <div className="flex-1 overflow-y-auto p-4">
        {p.calendar.state === "reconnect" && (
          <a href="/connections" className="mb-3 block rounded-[10px] bg-danger-bg px-3 py-2 text-[13px] text-danger">
            Google needs you to reconnect your calendar.
          </a>
        )}
        {p.calendar.state === "error" && (
          <p className="mb-3 rounded-[10px] bg-danger-bg px-3 py-2 text-[13px] text-danger">Could not refresh just now. This may be out of date.</p>
        )}
        <div className="mb-4 flex gap-5 text-[12.5px] text-muted">
          <span>
            <b className="block text-[16px] text-ink">{left}</b>meetings left
          </span>
          <span>
            <b className="block text-[16px] text-ink">{free >= 60 ? `${Math.floor(free / 60)} h${free % 60 ? ` ${free % 60}` : ""}` : `${free} min`}</b>free today
          </span>
          <span>
            <b className="block text-[16px] text-ink">{p.reviewCount}</b>to review
          </span>
        </div>
        {p.allDay.length > 0 && (
          <div className="mb-3 flex flex-wrap gap-1.5">
            {p.allDay.map((t) => (
              <span key={t} className="rounded-full bg-chip px-2.5 py-0.5 text-[12px] text-muted">
                {t}
              </span>
            ))}
          </div>
        )}
        {p.calendar.state !== "none" && (
          <div className="relative" style={{ height: H + 10 }}>
            {Array.from({ length: (last - first) / 60 + 1 }, (_, i) => first / 60 + i).map((h) => (
              <div key={h} className="absolute inset-x-0 border-t border-line text-[11px] text-faint" style={{ top: (h * 60 - first) * k }}>
                <span className="absolute -top-[7px] bg-[#fcfcfd] pr-1.5">{String(h).padStart(2, "0")}</span>
              </div>
            ))}
            {timed.map((e) => (
              <div
                key={e.id}
                title={`${hhmm(e.startMin)} to ${hhmm(e.endMin)}`}
                className={
                  "absolute right-0 left-[38px] overflow-hidden rounded-[5px] border-l-2 px-1.5 text-[11.5px] leading-[1.45] text-ellipsis whitespace-nowrap " +
                  (e.external ? "border-acc bg-[#e4ecfd]" : "border-[#c3c9d3] bg-chip") +
                  (e.endMin <= p.nowMin || e.declined ? " opacity-45" : "") +
                  (e.declined ? " line-through" : "")
                }
                style={{ top: (e.startMin - first) * k + 1, height: Math.max(14, (e.endMin - e.startMin) * k - 2) }}
              >
                {e.title}
              </div>
            ))}
            {p.nowMin >= first && p.nowMin <= last && (
              <div className="absolute right-0 left-8 z-[2] border-t-[1.5px] border-acc" style={{ top: (p.nowMin - first) * k }}>
                <span className="absolute -top-1 -left-1 h-[7px] w-[7px] rounded-full bg-acc" />
              </div>
            )}
            {timed.length === 0 && <p className="absolute top-8 left-10 text-[13px] text-muted">No meetings today.</p>}
          </div>
        )}
      </div>
    </>
  );
}
