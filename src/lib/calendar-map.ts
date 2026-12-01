// Turns a Google Calendar API event into the row we store. Pure, so it is
// unit tested against real-shaped payloads.

export type GoogleApiEvent = {
  id?: string;
  status?: string;
  summary?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  attendees?: {
    email?: string;
    displayName?: string;
    self?: boolean;
    resource?: boolean;
    responseStatus?: string;
  }[];
  hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  htmlLink?: string;
};

export type Attendee = { email: string; name: string | null; self: boolean; responseStatus: string | null };

export type MappedEvent = {
  googleEventId: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  allDay: boolean;
  attendees: Attendee[];
  isExternal: boolean;
  declined: boolean;
  meetUrl: string | null;
  htmlLink: string | null;
};

const https = (u: string | undefined | null) => (u && u.startsWith("https://") ? u : null);

function isResource(a: { email?: string; resource?: boolean }) {
  return a.resource === true || /resource\.calendar\.google\.com$/i.test(a.email ?? "");
}

/** Returns null for cancelled events or ones without usable times. */
export function mapGoogleEvent(e: GoogleApiEvent, ownDomain: string): MappedEvent | null {
  if (!e.id || e.status === "cancelled") return null;
  const allDay = !e.start?.dateTime;
  const start = e.start?.dateTime ?? (e.start?.date ? `${e.start.date}T00:00:00Z` : null);
  const end = e.end?.dateTime ?? (e.end?.date ? `${e.end.date}T00:00:00Z` : null);
  if (!start || !end) return null;
  const startsAt = new Date(start);
  const endsAt = new Date(end);
  if (isNaN(startsAt.getTime()) || isNaN(endsAt.getTime())) return null;

  const people = (e.attendees ?? []).filter((a) => a.email && !isResource(a));
  const attendees: Attendee[] = people.map((a) => ({
    email: a.email!.toLowerCase(),
    name: a.displayName ?? null,
    self: a.self === true,
    responseStatus: a.responseStatus ?? null,
  }));
  const domain = "@" + ownDomain.toLowerCase();
  const isExternal = attendees.some((a) => !a.self && !a.email.endsWith(domain));
  const declined = attendees.some((a) => a.self && a.responseStatus === "declined");
  const video = e.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri;

  return {
    googleEventId: e.id,
    title: (e.summary ?? "").trim() || "(no title)",
    startsAt,
    endsAt,
    allDay,
    attendees,
    isExternal,
    declined,
    meetUrl: https(e.hangoutLink) ?? https(video),
    htmlLink: https(e.htmlLink),
  };
}
