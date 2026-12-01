import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { mapGoogleEvent } from "./calendar-map";
import { layoutDay, minutesInZone, ymdInZone } from "./day-layout";
import { decryptWith, encryptWith } from "./token-crypto";

describe("mapGoogleEvent", () => {
  const base = {
    id: "evt1",
    status: "confirmed",
    summary: "Halcyon Bank: platform demo",
    start: { dateTime: "2026-11-30T10:00:00-05:00" },
    end: { dateTime: "2026-11-30T11:00:00-05:00" },
    htmlLink: "https://www.google.com/calendar/event?eid=abc",
    hangoutLink: "https://meet.google.com/abc-defg-hij",
    attendees: [
      { email: "pepe@melow.ai", self: true, responseStatus: "accepted" },
      { email: "alex@melow.ai", responseStatus: "accepted" },
      { email: "Laura.Ortiz@halcyon.example", displayName: "Laura Ortiz", responseStatus: "needsAction" },
      { email: "room-3@resource.calendar.google.com", resource: true },
    ],
  };

  it("maps times, attendees, links and marks outside attendees as external", () => {
    const m = mapGoogleEvent(base, "melow.ai")!;
    expect(m.startsAt.toISOString()).toBe("2026-11-30T15:00:00.000Z");
    expect(m.endsAt.toISOString()).toBe("2026-11-30T16:00:00.000Z");
    expect(m.allDay).toBe(false);
    expect(m.isExternal).toBe(true);
    expect(m.declined).toBe(false);
    expect(m.meetUrl).toBe("https://meet.google.com/abc-defg-hij");
    expect(m.attendees.map((a) => a.email)).toEqual([
      "pepe@melow.ai",
      "alex@melow.ai",
      "laura.ortiz@halcyon.example",
    ]);
  });

  it("treats melow-only meetings as internal and spots a declined invite", () => {
    const m = mapGoogleEvent(
      {
        ...base,
        attendees: [
          { email: "pepe@melow.ai", self: true, responseStatus: "declined" },
          { email: "alex@melow.ai" },
        ],
      },
      "melow.ai",
    )!;
    expect(m.isExternal).toBe(false);
    expect(m.declined).toBe(true);
  });

  it("handles all-day events, cancellations, untitled events and unsafe links", () => {
    const allDay = mapGoogleEvent(
      { id: "d", start: { date: "2026-12-01" }, end: { date: "2026-12-02" }, htmlLink: "javascript:alert(1)" },
      "melow.ai",
    )!;
    expect(allDay.allDay).toBe(true);
    expect(allDay.title).toBe("(no title)");
    expect(allDay.htmlLink).toBeNull();
    expect(mapGoogleEvent({ ...base, status: "cancelled" }, "melow.ai")).toBeNull();
  });

  it("falls back to the conference video link when there is no hangout link", () => {
    const m = mapGoogleEvent(
      {
        ...base,
        hangoutLink: undefined,
        conferenceData: { entryPoints: [{ entryPointType: "phone", uri: "tel:+1" }, { entryPointType: "video", uri: "https://zoom.us/j/1" }] },
      },
      "melow.ai",
    )!;
    expect(m.meetUrl).toBe("https://zoom.us/j/1");
  });
});

describe("time zone helpers", () => {
  it("reads local minutes and dates in the user's zone", () => {
    const d = new Date("2026-11-30T15:30:00Z");
    expect(minutesInZone(d, "Europe/Madrid")).toBe(16 * 60 + 30);
    expect(minutesInZone(d, "America/New_York")).toBe(10 * 60 + 30);
    expect(ymdInZone(new Date("2026-11-30T23:30:00Z"), "Europe/Madrid")).toBe("2026-12-01");
  });
});

describe("layoutDay", () => {
  it("puts overlapping events side by side and keeps others full width", () => {
    const out = layoutDay(
      [
        { id: "a", startMin: 600, endMin: 660 },
        { id: "b", startMin: 630, endMin: 690 },
        { id: "c", startMin: 720, endMin: 750 },
      ],
      { pxPerHour: 60 },
    );
    const by = Object.fromEntries(out.items.map((i) => [i.id, i]));
    expect([by.a.lane, by.a.lanes, by.b.lane, by.b.lanes]).toEqual([0, 2, 1, 2]);
    expect([by.c.lane, by.c.lanes]).toEqual([0, 1]);
    expect(by.a.top).toBe(120); // 10:00 with the day starting at 08:00
  });

  it("widens the hour range to fit early and late events", () => {
    const out = layoutDay([{ id: "x", startMin: 6 * 60 + 30, endMin: 21 * 60 + 15 }], { pxPerHour: 48 });
    expect(out.startHour).toBe(6);
    expect(out.endHour).toBe(22);
    expect(out.height).toBe(16 * 48);
  });

  it("gives very short events a readable minimum height", () => {
    const out = layoutDay([{ id: "s", startMin: 600, endMin: 605 }], { pxPerHour: 60, minHeight: 22 });
    expect(out.items[0].height).toBe(22);
  });
});

describe("token encryption", () => {
  it("round-trips and rejects tampering", () => {
    const key = randomBytes(32);
    const sealed = encryptWith(key, "1//refresh-token");
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(decryptWith(key, sealed)).toBe("1//refresh-token");
    const parts = sealed.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptWith(key, parts.join("."))).toThrow();
    expect(() => decryptWith(randomBytes(32), sealed)).toThrow();
  });
});
