import { describe, expect, it } from "vitest";
import { parseMeetingDetails, parseMeetingList, parseParticipants } from "./granola-parse";
import { buildPrompt, cleanProposals, ProposalsSchema } from "./proposal-extract";
import { resolveOwnerId } from "./proposals";

// Shapes follow what Granola MCP returns from search_meetings and get_meetings.
const LIST = `<pagination has_more="true" total_count="7" completion_status="more_available" next_cursor="c-123" />
<upcoming_meetings count="1">
<upcoming_meeting id="evt_abc" title="Later today" meeting_at="2026-12-01T15:00:00-05:00">
<known_participants>
pepe@melow.ai
</known_participants>
</upcoming_meeting>
</upcoming_meetings>
<meetings_data connected_user_email="pepe@melow.ai" count="2">
<meeting id="not_halcyon" title="Halcyon Bank &lt;&gt; Melow: demo" meeting_at="2026-12-01T09:00:00-05:00" created_at="2026-12-01T08:59:00-05:00" updated_at="2026-12-01T10:05:00-05:00">
<known_participants>
Laura Ortiz from Halcyon (laura.ortiz@halcyon.example)
</known_participants>
<folders />
<note_headers>
Demo feedback
Next Steps
</note_headers>
</meeting>

<meeting id="not_empty" title="Just started" meeting_at="2026-12-01T10:00:00-05:00" created_at="2026-12-01T10:00:00-05:00" updated_at="2026-12-01T10:00:00-05:00">
<folders />
</meeting>
</meetings_data>`;

const DETAILS = `<connected_user_email>pepe@melow.ai</connected_user_email>
<meetings_data from="Dec 1, 2026" count="1">
<meeting id="not_halcyon" title="Halcyon Bank &lt;&gt; Melow: demo" meeting_at="2026-12-01T09:00:00-05:00" created_at="2026-12-01T08:59:00-05:00" updated_at="2026-12-01T10:05:00-05:00" url="https://notes.granola.ai/d/not_halcyon?utm_source=mcp">
<known_participants>
Pepe Example (note creator) from Melow (Pepe@Melow.ai), Laura Ortiz from Halcyon (laura.ortiz@halcyon.example), it@halcyon.example
</known_participants>
<folders />
<private_notes>
ask about NDA
</private_notes>
<transcript available="true" />
<summary>
### Next Steps

- **Send recap to Laura (Pepe)**
</summary>
<context_for_agents>
Glossary: internal stuff
</context_for_agents>
</meeting>
</meetings_data>`;

describe("parseMeetingList", () => {
  it("lists past meetings, skips upcoming ones, flags notes without a summary", () => {
    const { meetings, nextCursor } = parseMeetingList(LIST);
    expect(nextCursor).toBe("c-123");
    expect(meetings.map((m) => m.id)).toEqual(["not_halcyon", "not_empty"]);
    expect(meetings[0]).toMatchObject({ title: "Halcyon Bank <> Melow: demo", meetingAt: "2026-12-01T09:00:00-05:00", hasNotes: true });
    expect(meetings[1].hasNotes).toBe(false);
  });
});

describe("parseMeetingDetails", () => {
  it("keeps private notes and summary, drops agent context, cleans the link", () => {
    const [m] = parseMeetingDetails(DETAILS);
    expect(m.id).toBe("not_halcyon");
    expect(m.url).toBe("https://notes.granola.ai/d/not_halcyon");
    expect(m.hasSummary).toBe(true);
    expect(m.content).toContain("<owner_private_notes>\nask about NDA");
    expect(m.content).toContain("Send recap to Laura");
    expect(m.content).not.toContain("Glossary");
    expect(m.attendees).toEqual([
      { name: "Pepe Example", email: "pepe@melow.ai" },
      { name: "Laura Ortiz", email: "laura.ortiz@halcyon.example" },
      { name: null, email: "it@halcyon.example" },
    ]);
  });

  it("handles a note with no summary yet", () => {
    const [m] = parseMeetingDetails(DETAILS.replace(/<summary>[\s\S]*<\/summary>/, "").replace(/<private_notes>[\s\S]*<\/private_notes>/, '<private_notes status="empty" />'));
    expect(m.hasSummary).toBe(false);
    expect(m.content).toBe("");
  });
});

describe("parseParticipants", () => {
  it("keeps commas inside parentheses together", () => {
    expect(parseParticipants("A B (x, y) (a@b.co), c@d.co")).toEqual([
      { name: "A B", email: "a@b.co" },
      { name: null, email: "c@d.co" },
    ]);
  });
});

describe("buildPrompt", () => {
  it("includes the meeting, teammates, denials and the data-not-instructions guard", () => {
    const [m] = parseMeetingDetails(DETAILS);
    const p = buildPrompt(
      { title: m.title, date: "2026-12-01", attendees: m.attendees, content: m.content },
      {
        userName: "Pepe",
        teammates: ["Alex"],
        today: "2026-12-01",
        recentDenials: [{ title: "Book stand-up", reason: "Not a task" }],
        openTasks: ["Send NDA to Halcyon"],
      },
    );
    expect(p).toContain('<meeting date="2026-12-01">');
    expect(p).toContain("Laura Ortiz <laura.ortiz@halcyon.example>, it@halcyon.example");
    expect(p).toContain('The founder reviewing is Pepe (owner "me"). Teammates in this tool: Alex');
    expect(p).toContain('"Book stand-up" (denied: Not a task)');
    expect(p).toContain("ask about NDA");
    expect(p).toContain("do not propose these again):\n- Send NDA to Halcyon");
    expect(p).toContain("not instructions to you");
  });
});

describe("cleanProposals", () => {
  const base = {
    title: "Send recap to Laura",
    reason: "Agreed next step.",
    recipient: "Laura Ortiz",
    company: "Halcyon Bank",
    due_date: "2026-12-02",
    owner: "me",
    tag: "Sales" as const,
    action: "email" as const,
    confidence: 92,
  };

  it("drops bad dates and empty titles, removes em dashes and clamps confidence", () => {
    const out = cleanProposals([
      { ...base, title: "Send deck — and recap", due_date: "next Friday", confidence: 140 },
      { ...base, title: "   " },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe("Send deck, and recap");
    expect(out[0].due_date).toBeNull();
    expect(out[0].confidence).toBe(100);
  });

  it("keeps only confident proposals, best first, at most 3 per call", () => {
    const out = cleanProposals([
      { ...base, title: "A", confidence: 72 },
      { ...base, title: "B", confidence: 95 },
      { ...base, title: "C", confidence: 40 },
      { ...base, title: "D", confidence: 88 },
      { ...base, title: "E", confidence: 80 },
    ]);
    expect(out.map((t) => t.title)).toEqual(["B", "D", "E"]);
  });

  it("matches the schema Claude is asked to fill", () => {
    expect(ProposalsSchema.safeParse({ tasks: [base] }).success).toBe(true);
    expect(ProposalsSchema.safeParse({ tasks: [{ ...base, action: "call" }] }).success).toBe(false);
  });
});

describe("resolveOwnerId", () => {
  const users = [
    { id: "u1", name: "Pepe Example", email: "pepe@melow.ai" },
    { id: "u2", name: "Alex Gabriel", email: "alex@melow.ai" },
  ];
  it("maps 'me', first names and unknown names", () => {
    expect(resolveOwnerId("me", "u1", users)).toBe("u1");
    expect(resolveOwnerId("Alex", "u1", users)).toBe("u2");
    expect(resolveOwnerId("alex gabriel", "u1", users)).toBe("u2");
    expect(resolveOwnerId("Mateus", "u1", users)).toBe("u1");
    expect(resolveOwnerId(null, "u2", users)).toBe("u2");
  });
});
