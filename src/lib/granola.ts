// Granola public API (https://docs.granola.ai/introduction): personal API key
// as a Bearer token, 5 requests/second sustained. Only notes with a generated
// summary are returned. Field names below are the documented ones.

const API_BASE = () => process.env.GRANOLA_API_BASE || "https://public-api.granola.ai";

export type GranolaUser = { name: string | null; email: string };

export type GranolaNoteSummary = {
  id: string;
  title: string | null;
  owner: GranolaUser;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type GranolaNote = GranolaNoteSummary & {
  web_url?: string;
  calendar_event: {
    event_title: string | null;
    calendar_event_id: string | null;
    scheduled_start_time: string | null;
    scheduled_end_time: string | null;
  } | null;
  attendees: GranolaUser[];
  summary_markdown: string | null;
  summary_text?: string;
  private_notes_markdown: string | null;
};

export class GranolaError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const key = process.env.GRANOLA_API_KEY;
  if (!key) throw new GranolaError("GRANOLA_API_KEY is not set", 0);
  const url = new URL(path, API_BASE());
  url.search = new URLSearchParams(params).toString();
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${key}` }, cache: "no-store" });
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      continue;
    }
    if (!res.ok) throw new GranolaError(`Granola ${path} returned ${res.status}`, res.status);
    return (await res.json()) as T;
  }
  throw new GranolaError("Granola rate limit", 429);
}

/** Notes updated after `since`, newest first, up to `maxPages` pages of 30. */
export async function listNotesUpdatedSince(since: Date, maxPages = 3) {
  const out: GranolaNoteSummary[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const params: Record<string, string> = { updated_after: since.toISOString(), page_size: "30" };
    if (cursor) params.cursor = cursor;
    const body: { notes: GranolaNoteSummary[]; hasMore: boolean; cursor: string | null } = await call("/v1/notes", params);
    out.push(...body.notes);
    if (!body.hasMore || !body.cursor) break;
    cursor = body.cursor;
  }
  return out;
}

export async function getNote(id: string) {
  return call<GranolaNote>(`/v1/notes/${encodeURIComponent(id)}`);
}

const https = (u: string | undefined | null) => (u && u.startsWith("https://") ? u : null);

/** Granola note -> the columns we store. */
export function toNoteRow(n: GranolaNote) {
  return {
    title: (n.title ?? n.calendar_event?.event_title ?? "").trim() || "Untitled call",
    webUrl: https(n.web_url),
    noteCreatedAt: new Date(n.created_at),
    noteUpdatedAt: new Date(n.updated_at),
    calendarEventId: n.calendar_event?.calendar_event_id ?? null,
    scheduledStart: n.calendar_event?.scheduled_start_time ? new Date(n.calendar_event.scheduled_start_time) : null,
    attendees: (n.attendees ?? []).map((a) => ({ name: a.name, email: a.email.toLowerCase() })),
    summaryMarkdown: n.summary_markdown ?? n.summary_text ?? "",
    privateNotes: n.private_notes_markdown ?? "",
  };
}
