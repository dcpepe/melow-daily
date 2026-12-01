"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  acceptProposal,
  denyProposal,
  disconnectGranola,
  dismissProposals,
  refreshProposals,
  restoreProposals,
  undoAccept,
} from "@/lib/actions/proposals";
import { Chip, DuePill, firstName } from "./ui";
import { useUndo } from "./undo";

export type FeedProposal = {
  id: string;
  title: string;
  reason: string;
  recipient: string | null;
  company: string | null;
  dueDate: string | null;
  ownerId: string;
  action: "EMAIL" | "MEETING" | "ATTIO" | "NONE";
  confidence: number;
};

export type FeedCall = {
  noteId: string;
  title: string;
  when: string; // "today at 10:00", "Mon 30 Nov"
  webUrl: string | null;
  proposals: FeedProposal[];
};

type Person = { id: string; name: string | null; email: string };

const DENY_REASONS = ["Not a task", "Not ours", "Already done", "Duplicate", "Too vague"];
const ACTION_LABEL = { EMAIL: "Email", MEETING: "Meeting", ATTIO: "Attio", NONE: null } as const;
const CALLS_SHOWN = 3;
const PER_CALL_SHOWN = 2;

export function ReviewFeed({
  calls,
  people,
  todayYmd,
  state,
  connectFailed,
}: {
  calls: FeedCall[];
  people: Person[];
  todayYmd: string;
  state: "active" | "not_connected" | "needs_reconnect" | "no_claude";
  connectFailed?: boolean;
}) {
  const router = useRouter();
  const showUndo = useUndo();
  const [checking, setChecking] = useState(false);
  const [allCalls, setAllCalls] = useState(false);
  const [gone, setGone] = useState<string[]>([]); // decided here, waiting for the refresh
  const [, startTransition] = useTransition();

  // After "Check Granola", notes are read in the background: look again a few times.
  useEffect(() => {
    if (!checking) return;
    let n = 0;
    const t = setInterval(() => {
      router.refresh();
      if (++n >= 6) {
        clearInterval(t);
        setChecking(false);
      }
    }, 15_000);
    return () => clearInterval(t);
  }, [checking, router]);

  const live = calls
    .map((c) => ({ ...c, proposals: c.proposals.filter((p) => !gone.includes(p.id)) }))
    .filter((c) => c.proposals.length > 0);
  const total = live.reduce((s, c) => s + c.proposals.length, 0);
  const shownCalls = allCalls ? live : live.slice(0, CALLS_SHOWN);

  const hide = (ids: string[]) => setGone((g) => [...g, ...ids]);
  const unhide = (ids: string[]) => setGone((g) => g.filter((x) => !ids.includes(x)));

  return (
    <section aria-label="To review" className="rounded-[10px] border border-line bg-white">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 pt-3.5 pb-2">
        <h2 className="text-base font-bold">
          To review{total > 0 && <span className="ml-1.5 font-normal text-muted">{total}</span>}
        </h2>
        {state === "active" && (
          <div className="flex gap-3 text-[13px] text-muted">
            <button
              type="button"
              disabled={checking}
              onClick={() => {
                setChecking(true);
                startTransition(() => refreshProposals());
              }}
              className="underline disabled:no-underline"
            >
              {checking ? "Reading new calls..." : "Check Granola"}
            </button>
            <button
              type="button"
              onClick={() => {
                if (confirm("Disconnect Granola? Proposals already here stay.")) startTransition(() => disconnectGranola());
              }}
              className="underline"
            >
              Disconnect
            </button>
          </div>
        )}
      </div>

      <div className="px-4 pb-3 empty:hidden">
        {connectFailed && state !== "active" && (
          <p className="mb-2 rounded-lg bg-danger-bg px-3 py-2 text-[13.5px] text-danger">
            Could not connect Granola. Try again, and approve access when Granola asks.
          </p>
        )}
        {state === "not_connected" && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13.5px] text-muted">Connect Granola and Claude will suggest tasks from your calls here.</p>
            <a
              href="/api/granola/connect"
              className="inline-flex min-h-9 items-center rounded-lg bg-ink px-3.5 text-[13.5px] font-bold text-white"
            >
              Connect Granola
            </a>
          </div>
        )}
        {state === "needs_reconnect" && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-danger-bg px-3 py-2 text-[13.5px] text-danger">
            <span>Granola needs you to sign in again.</span>
            <a href="/api/granola/connect" className="font-bold underline">
              Reconnect Granola
            </a>
          </div>
        )}
        {state === "no_claude" && (
          <p className="text-[13.5px] text-muted">Suggested tasks need the Claude API key in Vercel (ANTHROPIC_API_KEY).</p>
        )}
        {state === "active" && total === 0 && (
          <p className="text-[13.5px] text-muted">Nothing to review. New calls are checked every few minutes.</p>
        )}
      </div>

      {shownCalls.map((call) => (
        <CallGroup
          key={call.noteId}
          call={call}
          people={people}
          todayYmd={todayYmd}
          onDecided={(ids, message, undo) => {
            hide(ids);
            showUndo(message, async () => {
              await undo();
              unhide(ids);
            });
          }}
          onDismissAll={() => {
            const ids = call.proposals.map((p) => p.id);
            hide(ids);
            startTransition(async () => {
              try {
                await dismissProposals(ids);
                showUndo(`Dismissed ${ids.length} from ${call.title}`, async () => {
                  await restoreProposals(ids);
                  unhide(ids);
                });
              } catch {
                unhide(ids);
              }
              router.refresh();
            });
          }}
        />
      ))}

      {live.length > CALLS_SHOWN && (
        <button
          type="button"
          onClick={() => setAllCalls(!allCalls)}
          className="w-full border-t border-line px-4 py-2.5 text-left text-[13.5px] text-muted hover:text-ink"
        >
          {allCalls ? "Show fewer calls" : `Show ${live.length - CALLS_SHOWN} more ${live.length - CALLS_SHOWN === 1 ? "call" : "calls"}`}
        </button>
      )}
    </section>
  );
}

function CallGroup({
  call,
  people,
  todayYmd,
  onDecided,
  onDismissAll,
}: {
  call: FeedCall;
  people: Person[];
  todayYmd: string;
  onDecided: (ids: string[], message: string, undo: () => Promise<unknown>) => void;
  onDismissAll: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const rows = expanded ? call.proposals : call.proposals.slice(0, PER_CALL_SHOWN);
  const more = call.proposals.length - rows.length;
  return (
    <div className="border-t border-line">
      <div className="flex items-baseline justify-between gap-3 bg-side px-4 py-2 text-[13px]">
        <span className="min-w-0 truncate">
          {call.webUrl ? (
            <a href={call.webUrl} target="_blank" rel="noopener noreferrer" className="font-bold text-ink hover:underline">
              {call.title}
            </a>
          ) : (
            <span className="font-bold text-ink">{call.title}</span>
          )}
          <span className="ml-2 text-muted">{call.when}</span>
        </span>
        <button type="button" onClick={onDismissAll} className="shrink-0 text-muted underline hover:text-ink">
          Dismiss all
        </button>
      </div>
      <ul>
        {rows.map((p) => (
          <ProposalRow key={p.id} p={p} call={call} people={people} todayYmd={todayYmd} onDecided={onDecided} />
        ))}
      </ul>
      {more > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="px-4 pb-2.5 text-[13px] text-muted underline hover:text-ink"
        >
          {more} more from this call
        </button>
      )}
    </div>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
  strong,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
  strong?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={
        "grid h-8 w-8 place-items-center rounded-lg border disabled:opacity-50 " +
        (strong
          ? "border-gold-line bg-gold-bg text-gold-dark hover:border-gold"
          : "border-line text-muted hover:border-line-2 hover:text-ink")
      }
    >
      {children}
    </button>
  );
}

function ProposalRow({
  p,
  call,
  people,
  todayYmd,
  onDecided,
}: {
  p: FeedProposal;
  call: FeedCall;
  people: Person[];
  todayYmd: string;
  onDecided: (ids: string[], message: string, undo: () => Promise<unknown>) => void;
}) {
  const [mode, setMode] = useState<"view" | "details" | "edit" | "deny">("view");
  const [title, setTitle] = useState(p.title);
  const [due, setDue] = useState(p.dueDate ?? "");
  const [ownerIds, setOwnerIds] = useState([p.ownerId]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const owner = people.find((u) => u.id === p.ownerId);
  const action = ACTION_LABEL[p.action];
  const meta = [p.recipient ? `to ${p.recipient}` : p.company, owner && people.length > 1 ? `for ${firstName(owner)}` : null]
    .filter(Boolean)
    .join(", ");

  function run(fn: () => Promise<unknown>, message: string, undo: () => Promise<unknown>) {
    setError(null);
    startTransition(async () => {
      try {
        await fn();
        onDecided([p.id], message, undo);
      } catch (e) {
        setError(e instanceof Error && e.message === "Already decided" ? "Already decided elsewhere." : "That did not work. Try again.");
      }
    });
  }

  const accept = (edits?: Parameters<typeof acceptProposal>[1]) =>
    run(() => acceptProposal(p.id, edits), `Added to the board: ${edits?.title ?? p.title}`, () => undoAccept(p.id));

  return (
    <li className="border-t border-[#f3f3f0] px-4 py-2.5 first:border-t-0">
      <div className="flex items-start gap-3">
        <button
          type="button"
          aria-expanded={mode === "details"}
          onClick={() => setMode(mode === "details" ? "view" : "details")}
          className="min-w-0 flex-1 text-left"
        >
          <span className="block text-[14.5px] leading-snug">{p.title}</span>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-muted">
            {action && <span className="font-bold text-gold-ink">{action}</span>}
            {p.dueDate && <DuePill due={p.dueDate} todayYmd={todayYmd} />}
            {meta && <span>{meta}</span>}
          </span>
        </button>
        {(mode === "view" || mode === "details") && (
          <div className="flex shrink-0 items-center gap-1.5">
            <IconButton label="Add to the board" strong disabled={pending} onClick={() => accept()}>
              <svg width="14" height="14" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <path d="M2.5 6.2l2.3 2.3 4.7-5" />
              </svg>
            </IconButton>
            <IconButton label="Edit, then add" onClick={() => setMode("edit")}>
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
                <path d="M11 2.5l2.5 2.5L6 12.5H3.5V10z" />
              </svg>
            </IconButton>
            <IconButton label="Not a task" onClick={() => setMode("deny")}>
              <svg width="11" height="11" viewBox="0 0 12 12" stroke="currentColor" strokeWidth="1.8" aria-hidden>
                <path d="M2 2l8 8M10 2l-8 8" />
              </svg>
            </IconButton>
          </div>
        )}
      </div>

      {mode === "details" && (
        <div className="mt-2 rounded-lg bg-panel px-3 py-2.5 text-[13.5px]">
          <p>
            <span className="text-muted">Why: </span>
            {p.reason}
          </p>
          <p className="mt-1 text-muted">
            From {call.title}, {call.when}.{" "}
            {call.webUrl && (
              <a href={call.webUrl} target="_blank" rel="noopener noreferrer" className="text-gold-dark underline">
                Open the notes in Granola
              </a>
            )}
          </p>
        </div>
      )}

      {mode === "edit" && (
        <div className="mt-2 flex flex-col gap-2.5 rounded-lg bg-panel px-3 py-3 text-[13.5px]">
          <label className="flex flex-col gap-1">
            <span className="text-muted">Task</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} className="rounded-md border border-line-2 bg-white px-2 py-1.5" />
          </label>
          <div className="flex flex-wrap items-end gap-4">
            <label className="flex flex-col gap-1">
              <span className="text-muted">Due</span>
              <input
                type="date"
                value={due}
                onChange={(e) => setDue(e.target.value)}
                className="rounded-md border border-line-2 bg-white px-2 py-1"
              />
            </label>
            {people.length > 1 && (
              <div className="flex flex-col gap-1">
                <span className="text-muted">Owner</span>
                <div className="flex flex-wrap gap-1.5">
                  {people.map((u) => (
                    <Chip
                      key={u.id}
                      on={ownerIds.includes(u.id)}
                      onClick={() =>
                        setOwnerIds((ids) =>
                          ids.includes(u.id) ? (ids.length > 1 ? ids.filter((x) => x !== u.id) : ids) : [...ids, u.id],
                        )
                      }
                    >
                      {firstName(u)}
                    </Chip>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={pending || !title.trim()}
              onClick={() => accept({ title: title.trim(), dueDate: due || null, ownerIds })}
              className="min-h-8 rounded-lg bg-ink px-3 font-bold text-white disabled:opacity-50"
            >
              Add to the board
            </button>
            <button type="button" onClick={() => setMode("view")} className="px-2 text-muted underline">
              Cancel
            </button>
          </div>
        </div>
      )}

      {mode === "deny" && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-lg bg-panel px-3 py-2.5 text-[13.5px]">
          <span className="mr-1 text-muted">Why not?</span>
          {DENY_REASONS.map((r) => (
            <Chip
              key={r}
              on={false}
              disabled={pending}
              onClick={() => run(() => denyProposal(p.id, r), `Dismissed: ${p.title}`, () => restoreProposals([p.id]))}
            >
              {r}
            </Chip>
          ))}
          <button type="button" onClick={() => setMode("view")} className="ml-1 text-muted underline">
            Cancel
          </button>
        </div>
      )}

      {error && <p className="mt-1 text-[13px] text-danger">{error}</p>}
    </li>
  );
}
