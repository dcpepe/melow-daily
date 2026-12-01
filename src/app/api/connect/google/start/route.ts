import { NextResponse, type NextRequest } from "next/server";
import { buildAuthUrl, CALENDAR_SCOPE, pkceChallenge, randomToken } from "@/lib/google";
import { allowedDomain, getCurrentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

// Starts "Connect Google Calendar": same Google client as sign-in, but asks
// for read-only calendar access and a refresh token.
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", req.nextUrl.origin));

  const state = randomToken();
  const verifier = randomToken(48);
  const url = buildAuthUrl({
    redirectUri: `${req.nextUrl.origin}/api/connect/google/callback`,
    state,
    codeChallenge: await pkceChallenge(verifier),
    hostedDomain: allowedDomain(),
    scopes: [CALENDAR_SCOPE],
    offline: true,
    loginHint: user.email,
  });
  const res = NextResponse.redirect(url);
  res.cookies.set("melow_daily_connect", JSON.stringify({ state, verifier }), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/connect/google",
    maxAge: 10 * 60,
  });
  return res;
}
