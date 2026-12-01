import "server-only";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { randomBytes } from "node:crypto";
import { db } from "./db";
import { decryptToken, encryptToken } from "./token-crypto";

// Granola MCP sign-in (OAuth 2.1 with dynamic client registration and PKCE),
// stored per user in GranolaConnection.authEnc. The MCP SDK drives the flow;
// this class only persists what it hands us.

export const granolaMcpUrl = () => process.env.GRANOLA_MCP_URL || "https://mcp.granola.ai/mcp";
export const GRANOLA_SCOPE = "mcp offline_access";

type Blob = {
  origin?: string; // the app origin the client was registered with (its redirect URI)
  client?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  verifier?: string;
  state?: string;
  discovery?: unknown;
};

/** Thrown in the background when Granola wants the user to sign in again. */
export class GranolaReconnectNeeded extends Error {
  constructor() {
    super("Granola needs you to sign in again");
  }
}

export class GranolaAuth implements OAuthClientProvider {
  /** Set by redirectToAuthorization during an interactive connect. */
  authUrl: URL | null = null;

  private constructor(
    readonly userId: string,
    private origin: string,
    private blob: Blob,
    private interactive: boolean,
  ) {}

  /** Interactive (connect/callback routes) uses the request origin; background uses the stored one. */
  static async forUser(userId: string, opts: { origin?: string; interactive?: boolean } = {}) {
    const row = await db.granolaConnection.findUnique({ where: { userId } });
    const blob: Blob = row ? JSON.parse(decryptToken(row.authEnc)) : {};
    const origin = opts.origin ?? blob.origin;
    if (!origin) throw new GranolaReconnectNeeded();
    return new GranolaAuth(userId, origin, blob, Boolean(opts.interactive));
  }

  private async save() {
    const authEnc = encryptToken(JSON.stringify(this.blob));
    await db.granolaConnection.upsert({
      where: { userId: this.userId },
      update: { authEnc },
      create: { userId: this.userId, authEnc },
    });
  }

  /** New random state for a fresh sign-in; also drops old tokens so Granola asks again. */
  async beginSignIn() {
    this.blob.state = randomBytes(24).toString("base64url");
    this.blob.tokens = undefined;
    this.blob.verifier = undefined;
    await this.save();
    return this.blob.state;
  }

  async finishSignIn() {
    this.blob.state = undefined;
    this.blob.verifier = undefined;
    await this.save();
  }

  expectedState() {
    return this.blob.state;
  }

  get redirectUrl() {
    return `${this.origin}/api/granola/callback`;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "Melow Daily",
      redirect_uris: [this.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  state() {
    return this.blob.state ?? "";
  }

  clientInformation() {
    // A client registered for another origin (preview vs production) has the wrong redirect URI.
    return this.blob.origin === this.origin ? this.blob.client : undefined;
  }

  async saveClientInformation(client: OAuthClientInformationMixed) {
    this.blob.client = client;
    this.blob.origin = this.origin;
    await this.save();
  }

  tokens() {
    return this.blob.tokens;
  }

  async saveTokens(tokens: OAuthTokens) {
    this.blob.tokens = tokens;
    await this.save();
  }

  redirectToAuthorization(url: URL) {
    if (!this.interactive) throw new GranolaReconnectNeeded();
    this.authUrl = url;
  }

  async saveCodeVerifier(verifier: string) {
    this.blob.verifier = verifier;
    await this.save();
  }

  codeVerifier() {
    if (!this.blob.verifier) throw new Error("No sign-in in progress");
    return this.blob.verifier;
  }

  async invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery") {
    if (scope === "all" || scope === "client") this.blob.client = undefined;
    if (scope === "all" || scope === "tokens") this.blob.tokens = undefined;
    if (scope === "all" || scope === "verifier") this.blob.verifier = undefined;
    if (scope === "all" || scope === "discovery") this.blob.discovery = undefined;
    await this.save();
  }
}
