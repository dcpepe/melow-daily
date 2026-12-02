"use client";

import { useState, useTransition } from "react";
import { disconnectCalendar, refreshCalendar } from "@/lib/actions/calendar";
import { disconnectGranola, refreshProposals } from "@/lib/actions/proposals";
import { Icon } from "./ui";

type Google = { status: string; account: string; syncedAt: string | null; error: string | null } | null;
type Granola = { status: string; syncedAt: string | null; error: string | null; notes: number } | null;

function Dot({ tone }: { tone: "ok" | "warn" | "off" }) {
  const c = tone === "ok" ? "bg-ok" : tone === "warn" ? "bg-danger" : "bg-[#c3c9d3]";
  return <span aria-hidden className={"inline-block h-2 w-2 shrink-0 rounded-full " + c} />;
}

function Row({
  icon,
  name,
  detail,
  tone,
  status,
  children,
}: {
  icon: string;
  name: string;
  detail: string;
  tone: "ok" | "warn" | "off";
  status: string;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-4 py-3.5 first:border-t-0">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-chip text-muted">
        <Icon name={icon} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="font-bold">{name}</div>
        <div className="text-[13px] text-muted">{detail}</div>
      </div>
      <span className="flex items-center gap-1.5 text-[13px] text-muted">
        <Dot tone={tone} />
        {status}
      </span>
      <div className="flex w-full flex-wrap justify-end gap-2 sm:w-auto">{children}</div>
    </li>
  );
}

const btn = "rounded-full px-3.5 py-1.5 text-[13px] whitespace-nowrap";
const primary = btn + " bg-acc font-bold text-white";
const quiet = btn + " border border-line-2 hover:border-faint disabled:opacity-50";

export function Connections({ result, google, granola, claude }: { result: string | null; google: Google; granola: Granola; claude: boolean }) {
  const [pending, startTransition] = useTransition();
  const [confirm, setConfirm] = useState<"google" | "granola" | null>(null);
  const [msg, setMsg] = useState<string | null>(
    result === "connected" ? "Granola is connected. Suggestions from your calls appear on Today in a minute or two." : null,
  );

  const disconnect = (which: "google" | "granola") => (
    <span className="flex items-center gap-2 text-[13px]">
      Disconnect?
      <button
        type="button"
        className="font-bold text-danger"
        onClick={() =>
          startTransition(async () => {
            await (which === "google" ? disconnectCalendar() : disconnectGranola());
            setConfirm(null);
          })
        }
      >
        Yes
      </button>
      <button type="button" className="text-muted" onClick={() => setConfirm(null)}>
        Cancel
      </button>
    </span>
  );

  return (
    <div className="mx-auto max-w-[760px] px-6 py-8 max-[600px]:px-4">
      <h1 className="text-[22px] font-bold">Connections</h1>
      <p className="mt-1 mb-5 text-muted">What Melow Daily can read. Everything is read-only. Nothing is ever sent for you.</p>

      {result === "error" && (
        <p className="mb-4 rounded-[10px] bg-danger-bg px-3 py-2 text-[13.5px] text-danger">
          Could not connect Granola. Try again, and approve access when Granola asks.
        </p>
      )}
      {msg && <p className="mb-4 rounded-[10px] bg-acc-bg px-3 py-2 text-[13.5px] text-acc-ink">{msg}</p>}

      <ul className="rounded-2xl border border-line">
        <Row
          icon="calendar"
          name="Google Calendar"
          detail={
            google
              ? `${google.account}${google.syncedAt ? `, synced ${google.syncedAt}` : ""}`
              : "Shows your meetings on Today. Connected when you sign in with Google."
          }
          tone={!google ? "off" : google.status !== "active" || google.error ? "warn" : "ok"}
          status={!google ? "Not connected" : google.status !== "active" ? "Reconnect needed" : google.error ? "Sync problem" : "Connected"}
        >
          {!google || google.status !== "active" ? (
            <a href="/api/auth/google/start?consent=1" className={primary}>
              {google ? "Reconnect" : "Connect"}
            </a>
          ) : confirm === "google" ? (
            disconnect("google")
          ) : (
            <>
              <button
                type="button"
                disabled={pending}
                className={quiet}
                onClick={() =>
                  startTransition(async () => {
                    const r = await refreshCalendar();
                    setMsg(r.status === "error" ? "Calendar refresh failed. Try again in a minute." : "Calendar refreshed.");
                  })
                }
              >
                Refresh
              </button>
              <button type="button" className={quiet} onClick={() => setConfirm("google")}>
                Disconnect
              </button>
            </>
          )}
        </Row>

        <Row
          icon="meeting"
          name="Granola"
          detail={
            granola
              ? `${granola.notes} ${granola.notes === 1 ? "call" : "calls"} read${granola.syncedAt ? `, checked ${granola.syncedAt}` : ""}`
              : "Claude reads your new call notes and suggests tasks on Today."
          }
          tone={!granola || granola.status === "pending" ? "off" : granola.status !== "active" || granola.error ? "warn" : "ok"}
          status={
            !granola || granola.status === "pending"
              ? "Not connected"
              : granola.status !== "active"
                ? "Sign in again"
                : granola.error
                  ? "Sync problem"
                  : "Connected"
          }
        >
          {!granola || granola.status !== "active" ? (
            <a href="/api/granola/connect" className={primary}>
              {granola && granola.status === "needs_reconnect" ? "Reconnect" : "Connect"}
            </a>
          ) : confirm === "granola" ? (
            disconnect("granola")
          ) : (
            <>
              <button
                type="button"
                disabled={pending}
                className={quiet}
                onClick={() =>
                  startTransition(async () => {
                    await refreshProposals();
                    setMsg("Checking Granola. New suggestions appear on Today in a minute or two.");
                  })
                }
              >
                Check now
              </button>
              <button type="button" className={quiet} onClick={() => setConfirm("granola")}>
                Disconnect
              </button>
            </>
          )}
        </Row>

        <Row
          icon="check"
          name="Claude"
          detail="Reads each new call once and suggests tasks. Set up in Vercel."
          tone={claude ? "ok" : "warn"}
          status={claude ? "Ready" : "API key missing"}
        />
      </ul>

      <h2 className="mt-8 mb-2 text-[14px] font-bold text-muted">Coming next</h2>
      <ul className="rounded-2xl border border-line">
        <Row icon="email" name="Gmail" detail="Drafts follow-up emails for suggestions you accept. You send them." tone="off" status="Planned" />
        <Row icon="crm" name="Attio" detail="Updates deal stages and notes after your calls, with your approval." tone="off" status="Planned" />
        <Row icon="board" name="Slack" detail="A short morning summary of your day." tone="off" status="Planned" />
      </ul>
    </div>
  );
}
