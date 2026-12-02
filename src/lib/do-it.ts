// "Do it" helpers that need no API: links that open Gmail or Google Calendar
// with everything filled in. The user sends or saves; the app never does.

const EMAIL = /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/;

export const isEmail = (s: string) => EMAIL.test(s.trim());

/** Gmail compose window, signed in as `account` (the founder may have several Google accounts). */
export function gmailComposeUrl(d: { to: string[]; subject: string; body: string }, account?: string) {
  const q = new URLSearchParams({ view: "cm", fs: "1", to: d.to.filter(isEmail).join(","), su: d.subject, body: d.body });
  if (account) q.set("authuser", account);
  return `https://mail.google.com/mail/?${q.toString()}`;
}

/** Google Calendar "new event" page with the title, guests and notes filled in. */
export function calendarInviteUrl(e: { title: string; guests: string[]; details?: string }, account?: string) {
  const q = new URLSearchParams({ action: "TEMPLATE", text: e.title });
  const guests = e.guests.filter(isEmail);
  if (guests.length) q.set("add", guests.join(","));
  if (e.details) q.set("details", e.details);
  if (account) q.set("authuser", account);
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

/** Attendees outside the founder's own domain: the people a follow-up usually goes to. */
export function externalPeople(attendees: { name: string | null; email: string }[], ownDomain: string) {
  return attendees.filter((a) => isEmail(a.email) && !a.email.toLowerCase().endsWith("@" + ownDomain.toLowerCase()));
}
