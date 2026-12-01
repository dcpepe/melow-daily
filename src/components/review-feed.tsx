"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  acceptProposal,
  denyProposal,
  disconnectGranola,
  refreshProposals,
  restoreProposal,
} from "@/lib/actions/proposals";
import { Chip, DuePill, firstName } from "./ui";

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
  when: string; // "Today 10:00", "Mon 1 Dec"
  webUrl: string | null;
  proposals: FeedProposal[];
};

type Person = { id: string; name: string | null; email: string };

const DENY_REASONS = [
  "Not a task",
  "Not ours",
  "Already done",
  "Duplicate",
  "Too vague",
];
const ACTION_LABEL = {
  EMAIL: "Email",
  MEETING: "Meeting",
  ATTIO: "Attio",
  NONE: null,
} as const;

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
  const configured = state === "active";
  const router = useRouter();
  const [checking, setChecking] = useState(false);
  const [, startTransition] = useTransition();

  // After Refresh, notes are read in the background: look again a few times.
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

  // Accept/Deny refresh the page, which drops the row; keep a short note of
  // what was decided here so the confirmation (and Undo) stays visible.
  const [decided, setDecided] = useState<
    { id: string; title: string; kind: "accepted" | "denied" }[]
  >([]);
  const live = new Set(calls.flatMap((c) => c.proposals.map((p) => p.id)));
  const notes = decided.filter((d) => d.kind === "accepted" || !live.has(d.id));
  const onDecided = (d: (typeof decided)[number]) =>
    setDecided((xs) => [d, ...xs.filter((x) => x.id !== d.id)].slice(0, 5));
  const count = live.size;

  return (
    <section
      aria-label="Waiting for your review"
      className="rounded-[10px] border border-line px-4 pt-3.5 pb-2"
    >
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-bold">Waiting for your review</h2>
        <div className="flex gap-3">
          {configured && (
            <button
              type="button"
              disabled={checking}
              onClick={() => {
                setChecking(true);
                startTransition(() => refreshProposals());
              }}
              className="text-[13px] text-muted underline disabled:no-underline"
            >
              {checking ? "Reading new calls..." : "Check Granola"}
            </button>
          )}
          {configured && (
            <button
              type="button"
              onClick={() => {
                if (confirm("Disconnect Granola? Proposals already here stay."))
                  startTransition(() => disconnectGranola());
              }}
              className="text-[13px] text-muted underline"
            >
              Disconnect
            </button>
          )}
        </div>
      </div>

      {connectFailed && state !== "active" && (
        <p className="my-1 rounded-lg bg-danger-bg px-3 py-2 text-[13.5px] text-danger">
          Could not connect Granola. Try again, and approve access when Granola
          asks.
        </p>
      )}
      {state === "not_connected" && (
        <div className="flex flex-wrap items-center justify-between gap-3 py-2">
          <p className="text-[13.5px] text-muted">
            Connect Granola and Claude will propose tasks from your calls here.
            Nothing is added without you.
          </p>
          <a
            href="/api/granola/connect"
            className="inline-flex min-h-9 items-center rounded-lg bg-ink px-3.5 text-[13.5px] font-bold text-white"
          >
            Connect Granola
          </a>
        </div>
      )}
      {state === "needs_reconnect" && (
        <div className="my-1 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-danger-bg px-3 py-2 text-[13.5px] text-danger">
          <span>Granola needs you to sign in again.</span>
          <a href="/api/granola/connect" className="font-bold underline">
            Reconnect Granola
          </a>
        </div>
      )}
      {state === "no_claude" && (
        <p className="py-2 text-[13.5px] text-muted">
          Proposed tasks need the Claude API key in Vercel (ANTHROPIC_API_KEY).
        </p>
      )}
      {configured && count === 0 && notes.length === 0 && (
        <p className="py-2 text-[14px] text-muted">
          Nothing to review. New calls are checked every few minutes.
        </p>
      )}

      {notes.length > 0 && (
        <ul className="mb-1">
          {notes.map((d) => (
            <DecidedNote
              key={d.id}
              d={d}
              onUndone={() =>
                setDecided((xs) => xs.filter((x) => x.id !== d.id))
              }
            />
          ))}
        </ul>
      )}

      {calls.map((call) => (
        <div
          key={call.noteId}
          className="border-t border-[#f0f0ed] pt-2.5 pb-1 first-of-type:border-t-0"
        >
          <div className="flex flex-wrap items-baseline gap-x-2 text-[13px] text-muted">
            <span>From</span>
            {call.webUrl ? (
              <a
                href={call.webUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-bold text-ink hover:underline"
              >
                {call.title}
              </a>
            ) : (
              <span className="font-bold text-ink">{call.title}</span>
            )}
            <span>{call.when}</span>
          </div>
          <ul>
            {call.proposals.map((p) => (
              <ProposalRow
                key={p.id}
                p={p}
                call={call}
                people={people}
                todayYmd={todayYmd}
                onDecided={onDecided}
              />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function DecidedNote({
  d,
  onUndone,
}: {
  d: { id: string; title: string; kind: "accepted" | "denied" };
  onUndone: () => void;
}) {
  const [pending, startTransition] = useTransition();
  if (d.kind === "accepted") {
    return (
      <li className="py-1.5 text-[13.5px] text-ok">
        Added to the board: {d.title}
      </li>
    );
  }
  return (
    <li className="flex items-baseline gap-2 py-1.5 text-[13.5px] text-muted">
      <span>
        Denied: <span className="line-through">{d.title}</span>
      </span>
      <button
        type="button"
        className="underline"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            await restoreProposal(d.id);
            onUndone();
          })
        }
      >
        Undo
      </button>
    </li>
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
  onDecided: (d: {
    id: string;
    title: string;
    kind: "accepted" | "denied";
  }) => void;
}) {
  const [mode, setMode] = useState<"view" | "details" | "edit" | "deny">(
    "view",
  );
  const [title, setTitle] = useState(p.title);
  const [due, setDue] = useState(p.dueDate ?? "");
  const [ownerIds, setOwnerIds] = useState([p.ownerId]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const owner = people.find((u) => u.id === p.ownerId);
  const action = ACTION_LABEL[p.action];
  const meta = [
    p.recipient ? `To ${p.recipient}` : p.company,
    owner ? `for ${firstName(owner)}` : null,
  ].filter(Boolean);

  function run(
    fn: () => Promise<unknown>,
    kind: "accepted" | "denied",
    finalTitle = p.title,
  ) {
    setError(null);
    startTransition(async () => {
      try {
        await fn();
        onDecided({ id: p.id, title: finalTitle, kind });
      } catch (e) {
        setError(
          e instanceof Error && e.message === "Already decided"
            ? "Already decided elsewhere."
            : "That did not work. Try again.",
        );
      }
    });
  }

  return (
    <li className="py-2">
      <div className="flex items-start gap-3">
        <button
          type="button"
          aria-expanded={mode === "details"}
          onClick={() => setMode(mode === "details" ? "view" : "details")}
          className="min-w-0 flex-1 text-left"
        >
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-bold">{p.title}</span>
            {p.confidence < 75 && (
              <span className="text-[12px] text-muted italic">Not sure</span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted">
            {action && (
              <span className="rounded border border-gold-line bg-gold-bg px-1.5 text-[12px] text-gold-dark">
                {action}
              </span>
            )}
            {p.dueDate && <DuePill due={p.dueDate} todayYmd={todayYmd} />}
            {meta.length > 0 && <span>{meta.join(", ")}</span>}
          </div>
        </button>
        {(mode === "view" || mode === "details") && (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => acceptProposal(p.id), "accepted")}
              className="min-h-8 rounded-lg bg-ink px-3 text-[13px] font-bold text-white disabled:opacity-50"
            >
              Accept
            </button>
            <button
              type="button"
              aria-label="Edit before accepting"
              title="Edit"
              onClick={() => setMode("edit")}
              className="grid h-8 w-8 place-items-center rounded-lg border border-line text-muted hover:border-line-2"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                aria-hidden
              >
                <path d="M11 2.5l2.5 2.5L6 12.5H3.5V10z" />
              </svg>
            </button>
            <button
              type="button"
              aria-label="Deny"
              title="Deny"
              onClick={() => setMode("deny")}
              className="grid h-8 w-8 place-items-center rounded-lg border border-line text-muted hover:border-line-2"
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 12 12"
                stroke="currentColor"
                strokeWidth="1.8"
                aria-hidden
              >
                <path d="M2 2l8 8M10 2l-8 8" />
              </svg>
            </button>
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
              <a
                href={call.webUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-gold-dark underline"
              >
                Open the notes in Granola
              </a>
            )}
          </p>
          {p.company && p.recipient && (
            <p className="mt-1 text-muted">Company: {p.company}</p>
          )}
        </div>
      )}

      {mode === "edit" && (
        <div className="mt-2 flex flex-col gap-2.5 rounded-lg bg-panel px-3 py-3 text-[13.5px]">
          <label className="flex flex-col gap-1">
            <span className="text-muted">Task</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="rounded-md border border-line-2 bg-white px-2 py-1.5"
            />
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
            <div className="flex flex-col gap-1">
              <span className="text-muted">Owner</span>
              <div className="flex flex-wrap gap-1.5">
                {people.map((u) => (
                  <Chip
                    key={u.id}
                    on={ownerIds.includes(u.id)}
                    onClick={() =>
                      setOwnerIds((ids) =>
                        ids.includes(u.id)
                          ? ids.length > 1
                            ? ids.filter((x) => x !== u.id)
                            : ids
                          : [...ids, u.id],
                      )
                    }
                  >
                    {firstName(u)}
                  </Chip>
                ))}
              </div>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={pending || !title.trim()}
              onClick={() =>
                run(
                  () =>
                    acceptProposal(p.id, {
                      title,
                      dueDate: due || null,
                      ownerIds,
                    }),
                  "accepted",
                  title.trim(),
                )
              }
              className="min-h-8 rounded-lg bg-ink px-3 font-bold text-white disabled:opacity-50"
            >
              Save and accept
            </button>
            <button
              type="button"
              onClick={() => setMode("view")}
              className="px-2 text-muted underline"
            >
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
              onClick={() => run(() => denyProposal(p.id, r), "denied")}
            >
              {r}
            </Chip>
          ))}
          <button
            type="button"
            onClick={() => setMode("view")}
            className="ml-1 text-muted underline"
          >
            Cancel
          </button>
        </div>
      )}

      {error && <p className="mt-1 text-[13px] text-danger">{error}</p>}
    </li>
  );
}
