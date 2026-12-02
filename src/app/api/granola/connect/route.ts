import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import { requireUserOrRedirect } from "@/lib/session";
import { db } from "@/lib/db";
import { GRANOLA_SCOPE, GranolaAuth, granolaMcpUrl } from "@/lib/granola-auth";

export const dynamic = "force-dynamic";

// "Connect Granola": registers this app with Granola if needed, then sends
// the user to Granola's sign-in. Granola returns to /api/granola/callback.
export async function GET(req: NextRequest) {
  const user = await requireUserOrRedirect();
  const origin = req.nextUrl.origin;
  try {
    const provider = await GranolaAuth.forUser(user.id, { origin, interactive: true });
    await provider.beginSignIn();
    // offline_access: a refresh token, so the connection lasts beyond the first hour
    const result = await auth(provider, { serverUrl: granolaMcpUrl(), scope: GRANOLA_SCOPE });
    if (result === "AUTHORIZED" || !provider.authUrl) {
      await db.granolaConnection.update({ where: { userId: user.id }, data: { status: "active" } });
      return NextResponse.redirect(new URL("/connections", origin));
    }
    return NextResponse.redirect(provider.authUrl);
  } catch (e) {
    console.error("[granola] connect failed:", e);
    return NextResponse.redirect(new URL("/connections?granola=error", origin));
  }
}
