"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { disconnectCalendar, refreshCalendar } from "@/lib/actions/calendar";

export function CalendarControls({ syncedAt }: { syncedAt: string | null }) {
  const [pending, startTransition] = useTransition();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex flex-wrap items-center gap-3 text-[13px] text-muted">
      <span>
        <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-ok" aria-hidden="true" />
        Google Calendar{syncedAt ? `, synced ${syncedAt}` : ""}
      </span>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const r = await refreshCalendar();
            setError(r.status === "error" ? "Refresh failed. Try again in a minute." : null);
          })
        }
        className="rounded-lg border border-line-2 px-2.5 py-1 text-ink disabled:opacity-50"
      >
        {pending ? "Refreshing…" : "Refresh"}
      </button>
      {!confirm ? (
        <button type="button" onClick={() => setConfirm(true)} className="underline">
          Disconnect
        </button>
      ) : (
        <span className="flex items-center gap-2">
          Remove calendar access?
          <button
            type="button"
            onClick={() => startTransition(() => disconnectCalendar())}
            className="font-bold text-danger underline"
          >
            Yes, disconnect
          </button>
          <button type="button" onClick={() => setConfirm(false)} className="underline">
            Cancel
          </button>
        </span>
      )}
      {error && <span className="text-danger">{error}</span>}
    </div>
  );
}

/** Re-renders the page every few minutes so the now-line and calls stay current. */
export function AutoRefresh({ minutes }: { minutes: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, minutes * 60_000);
    return () => clearInterval(t);
  }, [router, minutes]);
  return null;
}
