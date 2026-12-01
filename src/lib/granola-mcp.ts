import "server-only";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { GranolaAuth, GranolaReconnectNeeded, granolaMcpUrl } from "./granola-auth";
import { parseMeetingDetails, parseMeetingList, type ListedMeeting } from "./granola-parse";

// Reads a user's Granola notes through Granola's MCP server, signed in as them.

export async function withGranola<T>(userId: string, fn: (g: GranolaSession) => Promise<T>): Promise<T> {
  const authProvider = await GranolaAuth.forUser(userId);
  const transport = new StreamableHTTPClientTransport(new URL(granolaMcpUrl()), { authProvider });
  const client = new Client({ name: "melow-daily", version: "1.0.0" });
  try {
    await client.connect(transport);
    return await fn(new GranolaSession(client));
  } catch (e) {
    if (e instanceof UnauthorizedError || e instanceof GranolaReconnectNeeded) throw new GranolaReconnectNeeded();
    throw e;
  } finally {
    await client.close().catch(() => {});
  }
}

const INTENT = "Turning the user's recent meeting notes into proposed follow-up tasks for their to-do board.";

export class GranolaSession {
  constructor(private client: Client) {}

  private async text(name: string, args: Record<string, unknown>) {
    const r = await this.client.callTool({ name, arguments: { ...args, intent: INTENT } });
    const parts = (r.content as { type: string; text?: string }[]).filter((c) => c.type === "text").map((c) => c.text ?? "");
    if (r.isError) throw new Error(`Granola ${name} failed: ${parts.join(" ").slice(0, 300)}`);
    return parts.join("\n");
  }

  /** Past meetings the user attended since `from`, up to `maxPages` pages of 30. */
  async recentMeetings(from: Date, maxPages = 2) {
    const out: ListedMeeting[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < maxPages; page++) {
      const args: Record<string, unknown> = { from_date: from.toISOString(), attended_only: true, limit: 30, max_participants: 0 };
      if (cursor) args.cursor = cursor;
      const { meetings, nextCursor } = parseMeetingList(await this.text("search_meetings", args));
      out.push(...meetings);
      if (!nextCursor) break;
      cursor = nextCursor;
    }
    return out;
  }

  /** Full notes for up to 10 meetings. */
  async meetings(ids: string[]) {
    if (!ids.length) return [];
    return parseMeetingDetails(await this.text("get_meetings", { meeting_ids: ids.slice(0, 10), attachments: "none", max_participants: 15 }));
  }
}
