import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { CALENDAR_SCOPE, exchangeCode } from "@/lib/google";
import { getCurrentUser } from "@/lib/session";
import { encryptToken } from "@/lib/token-crypto";
import { syncCalendar } from "@/lib/calendar-sync";

export const dynamic = "force-dynamic";

function back(req: NextRequest, query: string) {
  const res = NextResponse.redirect(new URL(`/today?${query}`, req.nextUrl.origin));
  res.cookies.delete({ name: "melow_daily_connect", path: "/api/connect/google" });
  return res;
}

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", req.nextUrl.origin));

  const params = req.nextUrl.searchParams;
  if (params.get("error")) return back(req, "calendar=cancelled");
  let saved: { state?: string; verifier?: string } = {};
  try {
    saved = JSON.parse(req.cookies.get("melow_daily_connect")?.value || "{}");
  } catch {
    saved = {};
  }
  const code = params.get("code");
  if (!code || !saved.state || !saved.verifier || params.get("state") !== saved.state) {
    return back(req, "calendar=expired");
  }

  let result;
  try {
    result = await exchangeCode({
      code,
      codeVerifier: saved.verifier,
      redirectUri: `${req.nextUrl.origin}/api/connect/google/callback`,
    });
  } catch (e) {
    console.error("[calendar] connect failed:", e);
    return back(req, "calendar=failed");
  }

  // Only your own calendar, with calendar access actually granted.
  if (result.email !== user.email) return back(req, "calendar=wrong_account");
  if (!result.tokens.scopes.includes(CALENDAR_SCOPE)) return back(req, "calendar=no_access");
  if (!result.tokens.refreshToken) return back(req, "calendar=failed");

  await db.connection.upsert({
    where: { userId_provider: { userId: user.id, provider: "google" } },
    update: {
      accountEmail: result.email,
      scopes: result.tokens.scopes,
      refreshTokenEnc: encryptToken(result.tokens.refreshToken),
      accessTokenEnc: encryptToken(result.tokens.accessToken),
      accessTokenExpiresAt: result.tokens.expiresAt,
      status: "active",
      lastSyncError: null,
    },
    create: {
      userId: user.id,
      provider: "google",
      accountEmail: result.email,
      scopes: result.tokens.scopes,
      refreshTokenEnc: encryptToken(result.tokens.refreshToken),
      accessTokenEnc: encryptToken(result.tokens.accessToken),
      accessTokenExpiresAt: result.tokens.expiresAt,
    },
  });
  await syncCalendar(user.id, { force: true });
  return back(req, "calendar=connected");
}
