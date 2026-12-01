import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { CALENDAR_SCOPE, exchangeCode } from "@/lib/google";
import { createSession, isAllowedEmail } from "@/lib/session";
import { saveCalendarTokens, syncCalendar } from "@/lib/calendar-sync";

export const dynamic = "force-dynamic";

function fail(req: NextRequest, reason: string) {
  const res = NextResponse.redirect(new URL(`/login?error=${reason}`, req.nextUrl.origin));
  res.cookies.delete({ name: "melow_daily_oauth", path: "/api/auth/google" });
  return res;
}

export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  if (params.get("error")) return fail(req, "cancelled");

  let saved: { state?: string; verifier?: string } = {};
  try {
    saved = JSON.parse(req.cookies.get("melow_daily_oauth")?.value || "{}");
  } catch {
    saved = {};
  }
  const code = params.get("code");
  if (!code || !saved.state || !saved.verifier || params.get("state") !== saved.state) {
    return fail(req, "expired");
  }

  let identity;
  try {
    identity = await exchangeCode({
      code,
      codeVerifier: saved.verifier,
      redirectUri: `${req.nextUrl.origin}/api/auth/google/callback`,
    });
  } catch (e) {
    console.error("[auth] Google sign-in failed:", e);
    return fail(req, "google");
  }

  if (!isAllowedEmail(identity.email)) return fail(req, "not_allowed");

  const user = await db.user.upsert({
    where: { email: identity.email },
    update: { name: identity.name, image: identity.picture, lastLoginAt: new Date() },
    create: {
      email: identity.email,
      name: identity.name,
      image: identity.picture,
      lastLoginAt: new Date(),
    },
  });
  await createSession(user.id);

  // Same Google sign-in carries the calendar grant (unless the box was unticked).
  if (identity.tokens.scopes.includes(CALENDAR_SCOPE)) {
    try {
      if (await saveCalendarTokens(user.id, identity.email, identity.tokens)) {
        await syncCalendar(user.id, { force: true });
      }
    } catch (e) {
      console.error("[calendar] could not store calendar access at sign-in:", e);
    }
  }

  const res = NextResponse.redirect(new URL("/today", req.nextUrl.origin));
  res.cookies.delete({ name: "melow_daily_oauth", path: "/api/auth/google" });
  return res;
}
