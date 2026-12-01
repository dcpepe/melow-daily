import "server-only";
import { createRemoteJWKSet, jwtVerify } from "jose";

// Google sign-in (OpenID Connect, authorization code + PKCE). Phase 1 asks for
// identity only; phase 2 adds Calendar and Gmail scopes with offline access.

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

export function googleConfig() {
  const clientId = process.env.AUTH_GOOGLE_ID;
  const clientSecret = process.env.AUTH_GOOGLE_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET must be set");
  }
  return { clientId, clientSecret };
}

function base64url(bytes: Uint8Array) {
  return Buffer.from(bytes).toString("base64url");
}

export function randomToken(bytes = 32) {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function pkceChallenge(verifier: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

export const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";

export function buildAuthUrl(opts: {
  redirectUri: string;
  state: string;
  codeChallenge: string;
  hostedDomain: string;
  /** Extra scopes beyond identity, e.g. CALENDAR_SCOPE. */
  scopes?: string[];
  /** Ask for a refresh token so the calendar keeps syncing. */
  offline?: boolean;
  /** Show Google's consent screen even if already granted (gets a fresh refresh token). */
  forceConsent?: boolean;
  loginHint?: string;
}) {
  const { clientId } = googleConfig();
  const params: Record<string, string> = {
    client_id: clientId,
    redirect_uri: opts.redirectUri,
    response_type: "code",
    scope: ["openid", "email", "profile", ...(opts.scopes ?? [])].join(" "),
    state: opts.state,
    code_challenge: opts.codeChallenge,
    code_challenge_method: "S256",
    hd: opts.hostedDomain,
    prompt: opts.forceConsent ? "consent" : "select_account",
  };
  if (opts.offline) {
    params.access_type = "offline";
    params.include_granted_scopes = "true";
  }
  if (opts.loginHint) params.login_hint = opts.loginHint;
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams(params).toString();
  return url.toString();
}

export type GoogleIdentity = {
  email: string;
  name: string | null;
  picture: string | null;
};

export type GoogleTokens = {
  accessToken: string;
  expiresAt: Date;
  refreshToken: string | null;
  scopes: string[];
};

export async function exchangeCode(opts: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
}): Promise<GoogleIdentity & { tokens: GoogleTokens }> {
  const { clientId, clientSecret } = googleConfig();
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: opts.code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: opts.redirectUri,
      grant_type: "authorization_code",
      code_verifier: opts.codeVerifier,
    }),
  });
  if (!res.ok) {
    throw new Error(`Google token exchange failed (${res.status})`);
  }
  const body = (await res.json()) as {
    id_token?: string;
    access_token?: string;
    expires_in?: number;
    refresh_token?: string;
    scope?: string;
  };
  if (!body.id_token) throw new Error("Google returned no id_token");

  // Verify the ID token's signature, issuer and audience before trusting it.
  const { payload } = await jwtVerify(body.id_token, JWKS, {
    issuer: ["https://accounts.google.com", "accounts.google.com"],
    audience: clientId,
  });
  if (payload.email_verified !== true || typeof payload.email !== "string") {
    throw new Error("Google account email is not verified");
  }
  return {
    email: payload.email.toLowerCase(),
    name: typeof payload.name === "string" ? payload.name : null,
    picture: typeof payload.picture === "string" ? payload.picture : null,
    tokens: {
      accessToken: body.access_token ?? "",
      expiresAt: new Date(Date.now() + (body.expires_in ?? 0) * 1000),
      refreshToken: body.refresh_token ?? null,
      scopes: (body.scope ?? "").split(" ").filter(Boolean),
    },
  };
}

export class GoogleReconnectNeeded extends Error {}

/** New access token from a stored refresh token. */
export async function refreshAccessToken(refreshToken: string) {
  const { clientId, clientSecret } = googleConfig();
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
  };
  if (body.error === "invalid_grant") {
    throw new GoogleReconnectNeeded("Google access was revoked or expired");
  }
  if (!res.ok || !body.access_token) {
    throw new Error(`Google token refresh failed (${res.status})`);
  }
  return {
    accessToken: body.access_token,
    expiresAt: new Date(Date.now() + (body.expires_in ?? 3600) * 1000),
  };
}

/** Best effort: tells Google to forget a token when the user disconnects. */
export async function revokeToken(token: string) {
  await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
  }).catch(() => undefined);
}
