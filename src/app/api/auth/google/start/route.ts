import { NextResponse, type NextRequest } from "next/server";
import { buildAuthUrl, CALENDAR_SCOPE, pkceChallenge, randomToken } from "@/lib/google";
import { allowedDomain } from "@/lib/session";

export const dynamic = "force-dynamic";

// Starts Google sign-in, which also grants read-only calendar access: one
// step. Google shows the calendar consent the first time; ?consent=1 shows it
// again to recover a lost or revoked calendar token.
export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  const state = randomToken();
  const verifier = randomToken(48);
  const url = buildAuthUrl({
    redirectUri: `${origin}/api/auth/google/callback`,
    state,
    codeChallenge: await pkceChallenge(verifier),
    hostedDomain: allowedDomain(),
    scopes: [CALENDAR_SCOPE],
    offline: true,
    forceConsent: req.nextUrl.searchParams.get("consent") === "1",
  });

  const res = NextResponse.redirect(url);
  res.cookies.set("melow_daily_oauth", JSON.stringify({ state, verifier }), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/auth/google",
    maxAge: 10 * 60,
  });
  return res;
}
