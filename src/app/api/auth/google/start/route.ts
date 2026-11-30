import { NextResponse, type NextRequest } from "next/server";
import { buildAuthUrl, pkceChallenge, randomToken } from "@/lib/google";
import { allowedDomain } from "@/lib/session";

export const dynamic = "force-dynamic";

// Starts Google sign-in: remembers state + PKCE verifier in a short-lived
// cookie, then sends the browser to Google.
export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  const state = randomToken();
  const verifier = randomToken(48);
  const url = buildAuthUrl({
    redirectUri: `${origin}/api/auth/google/callback`,
    state,
    codeChallenge: await pkceChallenge(verifier),
    hostedDomain: allowedDomain(),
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
