"use client";

import { useEffect, useState, useTransition } from "react";
import { draftEmail, getDoIt, saveDraft, type DoIt as DoItData } from "@/lib/actions/drafts";
import { calendarInviteUrl, gmailComposeUrl } from "@/lib/do-it";
import { Icon } from "./ui";

/** "Do it" for a task accepted from a call: an email draft for Gmail, or a prefilled invite. */
export function DoIt({ taskId }: { taskId: string }) {
  const [data, setData] = useState<DoItData | null>(null);
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [writing, startWriting] = useTransition();

  useEffect(() => {
    let alive = true;
    getDoIt(taskId)
      .then((d) => {
        if (!alive) return;
        setData(d);
        if (d.kind === "email" && d.draft) {
          setTo(d.draft.to.join(", "));
          setSubject(d.draft.subject);
          setBody(d.draft.body);
        }
      })
      .catch(() => alive && setData({ kind: "none" }));
    return () => {
      alive = false;
    };
  }, [taskId]);

  if (!data || data.kind === "none") return null;

  const box = "mt-4 rounded-xl border border-line bg-white p-3";
  const pill = "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] whitespace-nowrap";

  if (data.kind === "meeting") {
    return (
      <div className={box}>
        <div className="mb-2 flex items-center gap-2 text-[13px] font-bold">
          <Icon name="meeting" className="text-acc" /> Do it
        </div>
        <p className="mb-3 text-[13px] text-muted">
          {data.guests.length ? `Invite ${data.guests.join(", ")}.` : "No outside guests found on the call. Add them in Calendar."}
        </p>
        <a
          href={calendarInviteUrl({ title: data.title, guests: data.guests, details: data.details }, data.account)}
          target="_blank"
          rel="noopener noreferrer"
          className={pill + " bg-acc font-bold text-white"}
        >
          Create invite in Google Calendar
        </a>
      </div>
    );
  }

  const current = () => ({ to: to.split(/[,\s;]+/).filter(Boolean), subject, body });
  const save = () => saveDraft(taskId, current()).catch(() => setError("Could not save your edits."));
  const write = () =>
    startWriting(async () => {
      setError(null);
      try {
        const d = await draftEmail(taskId);
        setTo(d.to.join(", "));
        setSubject(d.subject);
        setBody(d.body);
        setData({ ...data, draft: d });
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not draft the email.");
      }
    });

  return (
    <div className={box}>
      <div className="mb-2 flex items-center gap-2 text-[13px] font-bold">
        <Icon name="email" className="text-acc" /> Do it
        {data.draft && (
          <button type="button" onClick={write} disabled={writing} className="ml-auto text-[12.5px] font-normal text-muted hover:text-ink">
            {writing ? "Writing…" : "Rewrite"}
          </button>
        )}
      </div>

      {!data.draft ? (
        <>
          <p className="mb-3 text-[13px] text-muted">Claude writes the email from the call notes. You edit it and send it from Gmail.</p>
          <button type="button" onClick={write} disabled={writing} className={pill + " bg-acc font-bold text-white disabled:opacity-60"}>
            {writing ? "Writing the draft…" : "Draft the email"}
          </button>
        </>
      ) : (
        <div className="flex flex-col gap-2 text-[13px]">
          <label className="flex items-center gap-2">
            <span className="w-12 shrink-0 text-muted">To</span>
            <input
              value={to}
              onChange={(e) => setTo(e.target.value)}
              onBlur={save}
              placeholder="name@company.com"
              className="min-w-0 flex-1 rounded-lg bg-chip px-2.5 py-1.5 outline-none focus:bg-white focus:outline-1 focus:outline-acc"
            />
          </label>
          <label className="flex items-center gap-2">
            <span className="w-12 shrink-0 text-muted">Subject</span>
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              onBlur={save}
              className="min-w-0 flex-1 rounded-lg bg-chip px-2.5 py-1.5 outline-none focus:bg-white focus:outline-1 focus:outline-acc"
            />
          </label>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onBlur={save}
            rows={9}
            aria-label="Email text"
            className="w-full resize-y rounded-lg bg-chip px-2.5 py-2 leading-relaxed outline-none focus:bg-white focus:outline-1 focus:outline-acc"
          />
          <div className="flex flex-wrap gap-2">
            <a
              href={gmailComposeUrl(current(), data.account)}
              onClick={save}
              target="_blank"
              rel="noopener noreferrer"
              className={pill + " bg-acc font-bold text-white"}
            >
              Open in Gmail
            </a>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(`${subject}\n\n${body}`);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                } catch {
                  setError("Could not copy. Select the text and copy it.");
                }
              }}
              className={pill + " border border-line-2 hover:border-faint"}
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <p className="text-[12px] text-muted">Gmail opens with this draft. Nothing is sent until you press Send there.</p>
        </div>
      )}
      {error && <p className="mt-2 text-[13px] text-danger">{error}</p>}
    </div>
  );
}
