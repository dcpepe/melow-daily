// Granola MCP tools answer in an XML-like text format. These pure parsers pull
// out the few fields we store; the note body itself goes to Claude as is.

const unescape = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");

function attrs(tag: string) {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w-]+)="([^"]*)"/g)) out[m[1]] = unescape(m[2]);
  return out;
}

/** `<meeting id="not_..." ...>body</meeting>` blocks; skips <upcoming_meeting>. */
function meetingBlocks(text: string) {
  return [...text.matchAll(/<meeting\s([^>]*?)(\/?)>([\s\S]*?)(?:<\/meeting>|(?=<meeting\s)|$)/g)]
    .map((m) => ({ a: attrs(m[1]), body: m[2] ? "" : m[3] }))
    .filter((b) => b.a.id?.startsWith("not_"));
}

export type ListedMeeting = { id: string; title: string; meetingAt: string; updatedAt: string; hasNotes: boolean };

/** search_meetings result: past meetings with notes, plus the next page cursor. */
export function parseMeetingList(text: string): { meetings: ListedMeeting[]; nextCursor: string | null } {
  const data = text.match(/<meetings_data[\s\S]*?<\/meetings_data>/)?.[0] ?? "";
  const meetings = meetingBlocks(data).map(({ a, body }) => {
    const headers = body.match(/<note_headers>([\s\S]*?)<\/note_headers>/)?.[1].trim() ?? "";
    return {
      id: a.id,
      title: a.title || "Untitled call",
      meetingAt: a.meeting_at || a.created_at,
      updatedAt: a.updated_at || a.created_at,
      hasNotes: headers.length > 0,
    };
  });
  const cursor = text.match(/<pagination\b[^>]*\bnext_cursor="([^"]+)"/)?.[1] ?? null;
  return { meetings, nextCursor: cursor };
}

export type Person = { name: string | null; email: string };

/** "Laura Ortiz from Halcyon (laura@x.com), it@x.com" -> people. */
export function parseParticipants(list: string): Person[] {
  const out: Person[] = [];
  for (const raw of list.split(/,\s*(?![^()]*\))/)) {
    const item = raw.trim();
    const email = item.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/)?.[0];
    if (!email) continue;
    const name = item.startsWith(email) ? null : item.split(/\s+\(|\s+from\s+/)[0].trim() || null;
    out.push({ name, email: email.toLowerCase() });
  }
  return out;
}

export type MeetingDetail = {
  id: string;
  title: string;
  meetingAt: string;
  updatedAt: string;
  url: string | null;
  attendees: Person[];
  hasSummary: boolean;
  content: string; // private notes + summary, as Granola wrote them
};

/** get_meetings result -> one entry per meeting. */
export function parseMeetingDetails(text: string): MeetingDetail[] {
  return meetingBlocks(text).map(({ a, body }) => {
    const participants = body.match(/<known_participants[^>]*>([\s\S]*?)<\/known_participants>/)?.[1] ?? "";
    const summary = body.match(/<summary>([\s\S]*?)<\/summary>/)?.[1].trim() ?? "";
    const privateNotes = body.match(/<private_notes>([\s\S]*?)<\/private_notes>/)?.[1].trim() ?? "";
    const content = [
      privateNotes && `<owner_private_notes>\n${privateNotes}\n</owner_private_notes>`,
      summary && `<summary>\n${summary}\n</summary>`,
    ]
      .filter(Boolean)
      .join("\n")
      .slice(0, 40_000);
    const url = a.url?.startsWith("https://") ? a.url.replace(/\?utm_source=mcp$/, "") : null;
    return {
      id: a.id,
      title: a.title || "Untitled call",
      meetingAt: a.meeting_at || a.created_at,
      updatedAt: a.updated_at || a.created_at,
      url,
      attendees: parseParticipants(participants),
      hasSummary: summary.length > 0,
      content,
    };
  });
}
