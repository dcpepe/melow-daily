import { describe, expect, it } from "vitest";
import { parseQuickAdd, type Person } from "./quick-add";

const people: Person[] = [
  { id: "u-pepe", email: "pepe@melow.ai", name: "Pepe Del Castaño" },
  { id: "u-alex", email: "alex@melow.ai", name: "Alex Gabriel" },
];
// Monday 30 November 2026
const monday = new Date(2026, 10, 30);

describe("parseQuickAdd", () => {
  it("reads weekday, priority, tag and owner and keeps the rest as the title", () => {
    const r = parseQuickAdd("Call Nordvolt CFO fri p1 #sales @alex", monday, people);
    expect(r).toEqual({
      title: "Call Nordvolt CFO",
      due: "2026-12-04",
      priority: "P1",
      tags: ["Sales"],
      ownerIds: ["u-alex"],
    });
  });

  it("treats today, tomorrow and next week as dates", () => {
    expect(parseQuickAdd("a today", monday, people).due).toBe("2026-11-30");
    expect(parseQuickAdd("a tomorrow", monday, people).due).toBe("2026-12-01");
    expect(parseQuickAdd("a next week", monday, people).due).toBe("2026-12-07");
    expect(parseQuickAdd("a next week", monday, people).title).toBe("a");
  });

  it("sends the same weekday as today to next week, not today", () => {
    expect(parseQuickAdd("a mon", monday, people).due).toBe("2026-12-07");
  });

  it("does not treat words that only start like a weekday as dates", () => {
    const r = parseQuickAdd("Send money to Fridays team", monday, people);
    expect(r.due).toBeNull();
    expect(r.title).toBe("Send money to Fridays team");
  });

  it("keeps unknown @handles and short tags readable", () => {
    const r = parseQuickAdd("Email @maria about #b2g", monday, people);
    expect(r.title).toBe("Email @maria about");
    expect(r.ownerIds).toEqual([]);
    expect(r.tags).toEqual(["B2G"]);
  });

  it("matches owners by first name or email name, without duplicates", () => {
    const r = parseQuickAdd("x @Pepe @pepe @alex", monday, people);
    expect(r.ownerIds).toEqual(["u-pepe", "u-alex"]);
  });

  it("reuses existing tags whatever the case", () => {
    expect(parseQuickAdd("x #ops #SALES", monday, people).tags).toEqual(["Ops", "Sales"]);
    expect(parseQuickAdd("x #legal", monday, people, ["Legal"]).tags).toEqual(["Legal"]);
    expect(parseQuickAdd("x #hiring", monday, people).tags).toEqual(["Hiring"]);
  });

  it("supports 'in 3d'", () => {
    expect(parseQuickAdd("ping legal in 3d", monday, people).due).toBe("2026-12-03");
  });
});
