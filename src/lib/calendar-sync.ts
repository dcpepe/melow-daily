import "server-only";
import { db } from "./db";
import { GoogleReconnectNeeded, refreshAccessToken, type GoogleTokens } from "./google";
import { mapGoogleEvent, type GoogleApiEvent } from "./calendar-map";
import { decryptToken, encryptToken } from "./token-crypto";
import { allowedDomain } from "./session";

// Keeps CalendarEvent in step with the user's primary Google Calendar.
// Runs when Today loads (if the copy is older than STALE_MS) and on Refresh.

const STALE_MS = 5 * 60 * 1000;
const PAST_DAYS = 2;
const FUTURE_DAYS = 14;
const API_BASE = process.env.GOOGLE_CALENDAR_API_BASE || "https://www.googleapis.com/calendar/v3";

export type SyncResult =
  | { status: "not_connected" }
  | { status: "fresh" }
  | { status: "synced"; count: number }
  | { status: "needs_reconnect" }
  | { status: "error"; message: string };

/**
 * Stores the calendar grant from a sign-in. Google only returns a refresh
 * token on first consent (or ?consent=1); later sign-ins just refresh the
 * access token. Returns true when the calendar is usable.
 */
export async function saveCalendarTokens(userId: string, email: string, tokens: GoogleTokens) {
  const access = tokens.accessToken
    ? { accessTokenEnc: encryptToken(tokens.accessToken), accessTokenExpiresAt: tokens.expiresAt }
    : {};
  if (tokens.refreshToken) {
    const data = {
      accountEmail: email,
      scopes: tokens.scopes,
      refreshTokenEnc: encryptToken(tokens.refreshToken),
      status: "active",
      lastSyncError: null,
      ...access,
    };
    await db.connection.upsert({
      where: { userId_provider: { userId, provider: "google" } },
      update: data,
      create: { userId, provider: "google", ...data },
    });
    return true;
  }
  const existing = await db.connection.findUnique({ where: { userId_provider: { userId, provider: "google" } } });
  if (!existing) return false;
  await db.connection.update({ where: { id: existing.id }, data: { scopes: tokens.scopes, ...access } });
  return existing.status === "active";
}

async function accessTokenFor(conn: {
  id: string;
  refreshTokenEnc: string;
  accessTokenEnc: string | null;
  accessTokenExpiresAt: Date | null;
}) {
  if (conn.accessTokenEnc && conn.accessTokenExpiresAt && conn.accessTokenExpiresAt.getTime() > Date.now() + 60_000) {
    return decryptToken(conn.accessTokenEnc);
  }
  const fresh = await refreshAccessToken(decryptToken(conn.refreshTokenEnc));
  await db.connection.update({
    where: { id: conn.id },
    data: { accessTokenEnc: encryptToken(fresh.accessToken), accessTokenExpiresAt: fresh.expiresAt },
  });
  return fresh.accessToken;
}

async function fetchEvents(accessToken: string, timeMin: Date, timeMax: Date) {
  const out: GoogleApiEvent[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 10; page++) {
    const url = new URL(`${API_BASE}/calendars/primary/events`);
    url.search = new URLSearchParams({
      timeMin: timeMin.toISOString(),
      timeMax: timeMax.toISOString(),
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "250",
      ...(pageToken ? { pageToken } : {}),
    }).toString();
    const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` }, cache: "no-store" });
    if (res.status === 401) throw new GoogleReconnectNeeded("Google rejected the access token");
    if (!res.ok) throw new Error(`Google Calendar returned ${res.status}`);
    const body = (await res.json()) as { items?: GoogleApiEvent[]; nextPageToken?: string };
    out.push(...(body.items ?? []));
    pageToken = body.nextPageToken;
    if (!pageToken) break;
  }
  return out;
}

export async function syncCalendar(userId: string, opts: { force?: boolean } = {}): Promise<SyncResult> {
  const conn = await db.connection.findUnique({ where: { userId_provider: { userId, provider: "google" } } });
  if (!conn) return { status: "not_connected" };
  if (conn.status === "needs_reconnect") return { status: "needs_reconnect" };
  if (!opts.force && conn.lastSyncedAt && Date.now() - conn.lastSyncedAt.getTime() < STALE_MS) {
    return { status: "fresh" };
  }

  const now = Date.now();
  const timeMin = new Date(now - PAST_DAYS * 86_400_000);
  const timeMax = new Date(now + FUTURE_DAYS * 86_400_000);

  try {
    const token = await accessTokenFor(conn);
    const raw = await fetchEvents(token, timeMin, timeMax);
    const events = raw.map((e) => mapGoogleEvent(e, allowedDomain())).filter((e) => e !== null);

    // Replace the whole window so moved or deleted events disappear too.
    await db.$transaction([
      db.calendarEvent.deleteMany({
        where: { userId, startsAt: { lt: timeMax }, endsAt: { gt: timeMin } },
      }),
      db.calendarEvent.createMany({
        data: events.map((e) => ({ ...e, userId, attendees: e.attendees })),
        skipDuplicates: true,
      }),
      db.connection.update({
        where: { id: conn.id },
        data: { lastSyncedAt: new Date(), lastSyncError: null },
      }),
    ]);
    return { status: "synced", count: events.length };
  } catch (e) {
    if (e instanceof GoogleReconnectNeeded) {
      await db.connection.update({
        where: { id: conn.id },
        data: { status: "needs_reconnect", lastSyncError: e.message },
      });
      return { status: "needs_reconnect" };
    }
    const message = e instanceof Error ? e.message : "Calendar sync failed";
    console.error("[calendar] sync failed:", message);
    await db.connection.update({ where: { id: conn.id }, data: { lastSyncError: message } });
    return { status: "error", message };
  }
}
