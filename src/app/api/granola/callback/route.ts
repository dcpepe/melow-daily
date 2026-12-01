import { NextResponse, after, type NextRequest } from "next/server";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import { requireUserOrRedirect } from "@/lib/session";
import { db } from "@/lib/db";
import { GRANOLA_SCOPE, GranolaAuth, granolaMcpUrl } from "@/lib/granola-auth";
import { syncGranola } from "@/lib/granola-sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Granola sends the user back here after sign-in with a one-time code.
export async function GET(req: NextRequest) {
  const user = await requireUserOrRedirect();
  const origin = req.nextUrl.origin;
  const fail = () => NextResponse.redirect(new URL("/connections?granola=error", origin));
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  if (!code || !state) return fail();
  try {
    const provider = await GranolaAuth.forUser(user.id, { origin, interactive: true });
    const expected = provider.expectedState();
    if (!expected || expected !== state) return fail();
    await auth(provider, { serverUrl: granolaMcpUrl(), authorizationCode: code, scope: GRANOLA_SCOPE });
    await provider.finishSignIn();
    await db.granolaConnection.update({
      where: { userId: user.id },
      data: { status: "active", lastSyncError: null, lastSyncedAt: null },
    });
  } catch (e) {
    console.error("[granola] callback failed:", e);
    return fail();
  }
  after(() => syncGranola(user.id, { force: true }));
  return NextResponse.redirect(new URL("/connections?granola=connected", origin));
}
